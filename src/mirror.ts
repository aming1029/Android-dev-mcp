import {spawn,type ChildProcess} from 'node:child_process';
import {open,mkdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {config} from './config.js';
import {run} from './process.js';
interface Mirror {process:ChildProcess;pid:number;logPath:string;recordPath?:string;exited:boolean;exitCode?:number|null;forcedStop?:boolean}
export class Mirrors {
  private active=new Map<string,Mirror>();
  constructor(private spawnProcess:typeof spawn=spawn) {}
  resolveSerial(serial?:string):string {
    if(serial)return serial;
    const running=[...this.active].filter(([,item])=>!item.exited).map(([target])=>target);
    const candidates=running.length?running:[...this.active.keys()];
    if(candidates.length===1)return candidates[0]!;
    throw new Error(candidates.length?'Multiple mirrors are owned by this MCP. Specify serial.':'No mirror is owned by this MCP. Specify serial.');
  }
  status(serial:string):unknown {
    const item=this.active.get(serial);
    return item ? {serial,pid:item.pid,running:!item.exited,exitCode:item.exitCode,forcedStop:item.forcedStop,logPath:item.logPath,recordPath:item.recordPath} : {serial,running:false};
  }
  async start(serial:string,options:{maxSize?:number;bitRate?:string;audio?:boolean;record?:boolean;control?:boolean}):Promise<unknown> {
    const previous=this.active.get(serial);
    if(previous && !previous.exited)return this.status(serial);
    await mkdir(config.artifactsDir,{recursive:true});
    const id=randomUUID(),logPath=path.join(config.artifactsDir,`scrcpy-${id}.log`);
    const args=['--serial',serial,'--max-size',String(options.maxSize ?? 1280),'--video-bit-rate',options.bitRate ?? '8M','--window-title',`Android Dev MCP · ${serial}`];
    if(!options.audio)args.push('--no-audio');
    if(options.control===false)args.push('--no-control');
    const recordPath=options.record?path.join(config.artifactsDir,`recording-${id}.mkv`):undefined;
    if(recordPath)args.push('--record',recordPath);
    const file=await open(logPath,'wx');
    let error:Error|undefined;
    let item:Mirror;
    try {
      const child=this.spawnProcess(config.scrcpy,args,{env:{...process.env,ADB:config.adb},windowsHide:true,stdio:['ignore',file.fd,file.fd]});
      item={process:child,pid:child.pid ?? -1,logPath,recordPath,exited:false};
      // Error events can run before an awaited file close completes.
      child.on('error',e=>{error=e;item.exited=true;});
      child.on('exit',code=>{item.exited=true;item.exitCode=code;});
      this.active.set(serial,item);
    } finally {await file.close();}
    await delay(1200);
    if(error)throw new Error(`Cannot start scrcpy. Run npm run setup:scrcpy or set ANDROID_MCP_SCRCPY. ${error.message}`);
    if(item.exited)throw new Error(`scrcpy exited ${item.exitCode}. See ${logPath}`);
    return this.status(serial);
  }
  async stop(serial:string):Promise<unknown> {
    const item=this.active.get(serial);
    if(!item || item.exited)return this.status(serial);
    item.forcedStop=false;
    let requested=true;
    if(process.platform==='win32') {
      // Closing the owned SDL window lets scrcpy flush and finalize the recording.
      const result=await run('powershell.exe',['-NoProfile','-Command',`$Target = Get-Process -Id ${item.pid} -ErrorAction Stop; if (-not $Target.CloseMainWindow()) { exit 2 }`],{allowFailure:true,timeoutMs:5000});
      requested=result.exitCode===0;
    } else item.process.kill('SIGINT');
    for(let attempt=0;requested && attempt<50 && !item.exited;attempt++)await delay(100);
    if(!item.exited) {
      item.forcedStop=true;
      if(process.platform==='win32')await run('taskkill.exe',['/PID',String(item.pid),'/T','/F'],{allowFailure:true,timeoutMs:5000});
      else item.process.kill('SIGKILL');
      await delay(200);
    }
    if(!item.exited)throw new Error(`scrcpy process ${item.pid} did not stop. See ${item.logPath}`);
    return this.status(serial);
  }
  async close():Promise<void> {await Promise.allSettled([...this.active.keys()].map(serial=>this.stop(serial)));}
}
