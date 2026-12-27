import {mkdir,readFile,writeFile,rename,rm,stat} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
interface Lease {owner:string;pid:number;expires:number}
function alive(pid:number):boolean {try {process.kill(pid,0);return true;}catch(e:any){return e.code === 'EPERM';}}
export class DeviceLocks {
  constructor(private dir:string, private owner:string=randomUUID(), private timeoutMs=15000) {}
  private key(serial:string):string {return createHash('sha256').update(serial).digest('hex').slice(0,24);}
  private async current(serial:string):Promise<Lease|null> {
    try {
      const lease:Lease=JSON.parse(await readFile(path.join(this.dir,`${this.key(serial)}.lease.json`),'utf8'));
      return lease.expires > Date.now() && alive(lease.pid) ? lease : null;
    } catch(e:any) {if(e.code === 'ENOENT')return null;throw e;}
  }
  private async mutex<T>(serial:string,action:()=>Promise<T>):Promise<T> {
    await mkdir(this.dir,{recursive:true});
    const lock=path.join(this.dir,`${this.key(serial)}.lock`), start=Date.now();
    for (;;) {
      try {await mkdir(lock);break;} catch(e:any) {
        if(e.code!=='EEXIST')throw e;
        try {
          const meta=JSON.parse(await readFile(path.join(lock,'owner.json'),'utf8'));
          if (!alive(meta.pid)) {await rm(lock,{recursive:true,force:true});continue;}
        } catch(error:any) {
          if(error.code==='ENOENT' || error instanceof SyntaxError) {
            try {if(Date.now()-(await stat(lock)).mtimeMs>10000) {await rm(lock,{recursive:true,force:true});continue;}}catch{}
          } else throw error;
        }
        if(Date.now()-start > this.timeoutMs)throw new Error(`Device ${serial} is busy. Lock wait timed out.`);
        await delay(50);
      }
    }
    try {
      await writeFile(path.join(lock,'owner.tmp'),JSON.stringify({pid:process.pid,owner:this.owner}));
      await rename(path.join(lock,'owner.tmp'),path.join(lock,'owner.json'));
      return await action();
    }
    finally {await rm(lock,{recursive:true,force:true});}
  }
  async withLock<T>(serial:string,action:()=>Promise<T>):Promise<T> {
    return this.mutex(serial,async()=>{
      const lease=await this.current(serial);
      if(lease && lease.owner !== this.owner)throw new Error(`Device ${serial} is leased by another MCP session until ${new Date(lease.expires).toISOString()}`);
      return action();
    });
  }
  async lease(serial:string,action:'acquire'|'release'|'status',seconds=300):Promise<Lease|null> {
    return this.mutex(serial,async()=>{
      const lease=await this.current(serial);
      if(action==='status')return lease;
      if(lease && lease.owner !== this.owner)throw new Error(`Device ${serial} is leased by another MCP session`);
      const file=path.join(this.dir,`${this.key(serial)}.lease.json`);
      if(action==='release') {await rm(file,{force:true});return null;}
      const value={owner:this.owner,pid:process.pid,expires:Date.now()+Math.min(Math.max(seconds,10),3600)*1000};
      await writeFile(file,JSON.stringify(value));return value;
    });
  }
}
