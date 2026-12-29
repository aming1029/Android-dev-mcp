import {createConnection} from 'node:net';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash,randomBytes} from 'node:crypto';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {config} from './config.js';
import {Adb} from './adb.js';
export interface HelperStatus {version:number;paused:boolean;rootAuthorized:boolean;shizukuAvailable:boolean;shizukuGranted:boolean;shizukuUid:number;events:string[];lastRequestAt:number}
class HelperProtocolError extends Error {}
export function validateStatus(value:any):HelperStatus {
  if(!value || value.version!==config.helperVersion)throw new HelperProtocolError('Helper protocol version mismatch. Rebuild or update the companion and MCP together.');
  if(!['paused','rootAuthorized','shizukuAvailable','shizukuGranted'].every(key=>typeof value[key]==='boolean') ||
     !Number.isInteger(value.shizukuUid) || !Number.isFinite(value.lastRequestAt) ||
     !Array.isArray(value.events) || !value.events.every((event:unknown)=>typeof event==='string')) {
    throw new HelperProtocolError('Invalid helper status protocol response');
  }
  return value;
}
export async function rpc(port:number,token:string,request:Record<string,unknown>,timeoutMs=35000):Promise<any> {
  return rpcAt('127.0.0.1',port,token,request,timeoutMs,3*1024*1024);
}
export async function rpcLan(host:string,port:number,token:string,request:Record<string,unknown>,timeoutMs=35000):Promise<any> {
  return rpcAt(host,port,token,request,timeoutMs,12*1024*1024);
}
async function rpcAt(host:string,port:number,token:string,request:Record<string,unknown>,timeoutMs:number,maxBytes:number):Promise<any> {
  return new Promise((resolve,reject)=>{
    const socket=createConnection({host,port});
    let buffer='',bytes=0;
    const timer=setTimeout(()=>{socket.destroy(new Error('Helper request timed out'));},timeoutMs);
    socket.setEncoding('utf8');
    socket.on('connect',()=>socket.write(JSON.stringify({...request,token})+'\n'));
    socket.on('data',chunk=>{
      bytes+=Buffer.byteLength(chunk,'utf8');
      buffer+=chunk;
      if(bytes>maxBytes){socket.destroy(new Error('Helper response too large'));return;}
      const end=buffer.indexOf('\n');
      if(end<0)return;
      try {
        const response=JSON.parse(buffer.slice(0,end));
        if(!response || typeof response!=='object' || typeof response.ok!=='boolean' ||
           (response.ok && !Object.hasOwn(response,'result')) || (!response.ok && typeof response.error!=='string')) {
          throw new HelperProtocolError('Invalid helper protocol response');
        }
        if(!response.ok)reject(new Error(response.error));else resolve(response.result);
      }
      catch(e){reject(e);}
      socket.destroy();
    });
    socket.on('error',reject);
    socket.on('close',()=>{clearTimeout(timer);if(!buffer.includes('\n'))reject(new Error('Helper connection closed without a response'));});
  });
}
interface Connection {port:number;token:string}
export class Helper {
  private connections=new Map<string,Connection>();
  constructor(private adb:Adb) {}
  async restart(serial:string):Promise<HelperStatus> {
    const connection=this.connections.get(serial);
    if(connection)await this.removeForward(serial,connection);
    await this.adb.args(serial,['am','force-stop',config.helperPackage]);
    return this.ensure(serial);
  }
  private async removeForward(serial:string,connection:Connection):Promise<void> {
    this.connections.delete(serial);
    await this.adb.on(serial,['forward','--remove',`tcp:${connection.port}`],{timeoutMs:3000,allowFailure:true}).catch(()=>{});
  }
  async ensure(serial:string):Promise<HelperStatus> {
    const current=this.connections.get(serial);
    if(current) {
      try {return validateStatus(await rpc(current.port,current.token,{action:'status'},2000));}
      catch(e) {await this.removeForward(serial,current);if(e instanceof HelperProtocolError)throw e;}
    }
    await mkdir(config.stateDir,{recursive:true});
    const key=createHash('sha256').update(serial).digest('hex').slice(0,24), file=path.join(config.stateDir,`${key}.token`);
    let token:string;
    try {token=(await readFile(file,'utf8')).trim();if(!/^[a-f0-9]{64}$/.test(token))throw new Error('Invalid saved helper token');}
    catch(e:any){if(e.code!=='ENOENT')throw e;token=randomBytes(32).toString('hex');await writeFile(file,token,{mode:0o600});}
    const installed=await this.adb.args(serial,['dumpsys','package',config.helperPackage]);
    const version=Number(installed.stdout.toString('utf8').match(/versionCode=(\d+)/)?.[1] || 0);
    if(version>config.helperVersionCode)throw new Error('Installed helper is newer than this MCP. Update the MCP before connecting.');
    const hash=existsSync(config.helperApk)?createHash('sha256').update(await readFile(config.helperApk)).digest('hex'):null;
    const installedHashFile=path.join(config.stateDir,`${key}.installed`);
    let previousHash:string|undefined;
    try {previousHash=await readFile(installedHashFile,'utf8');}catch(e:any){if(e.code!=='ENOENT')throw e;}
    if(version < config.helperVersionCode || (hash!==null && hash!==previousHash)) {
      if(!existsSync(config.helperApk))throw new Error(`Build the helper APK first with npm run build:helper. Missing ${config.helperApk}`);
      console.error(`[android-dev-mcp] Installing helper on ${serial}`);
      await this.adb.on(serial,['install','-r','-g',config.helperApk],{timeoutMs:120000});
      if(hash)await writeFile(installedHashFile,hash);
      await this.adb.args(serial,['am','start','-n',`${config.helperPackage}/.MainActivity`]);
    }
    const start=await this.adb.args(serial,['am','start-foreground-service','-n',`${config.helperPackage}/.BridgeService`,'--es','token',token],{allowFailure:true});
    if(start.exitCode!==0 || /Error:|Exception/.test(start.stdout.toString()+start.stderr))throw new Error(`Cannot start helper service: ${start.stdout.toString()} ${start.stderr}`);
    const port=Number((await this.adb.on(serial,['forward','tcp:0',`localabstract:${config.helperSocket}`])).stdout.toString().trim());
    if(!Number.isInteger(port) || port<1 || port>65535)throw new Error('ADB did not allocate a helper forwarding port');
    try {
      for(let attempt=0;attempt<15;attempt++) {
        try {
          const status=validateStatus(await rpc(port,token,{action:'status'},2000));
          this.connections.set(serial,{port,token});
          return status;
        } catch(e) {
          if(e instanceof HelperProtocolError)throw e;
          if(attempt===14)throw new Error('Helper handshake failed. Use android_setup with restartHelper=true to restart the companion while preserving its data and authorization.',{cause:e});
          await delay(200);
        }
      }
      throw new Error('Helper did not become ready');
    } catch(e) {
      await this.removeForward(serial,{port,token});
      throw e;
    }
  }
  async call(serial:string,request:Record<string,unknown>,timeoutMs=35000):Promise<any> {
    if(!this.connections.has(serial))await this.ensure(serial);
    const connection=this.connections.get(serial)!;
    return rpc(connection.port,connection.token,request,timeoutMs);
  }
  async guard(serial:string):Promise<HelperStatus> {
    const status=await this.ensure(serial);
    if(status.paused)throw new Error('Agent operations are paused on the phone. Resume in Android Dev MCP.');
    return status;
  }
  async close():Promise<void> {
    await Promise.allSettled([...this.connections].map(([serial,c])=>this.adb.on(serial,['forward','--remove',`tcp:${c.port}`],{timeoutMs:3000,allowFailure:true})));
    this.connections.clear();
  }
}
