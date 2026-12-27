import {mkdir,readFile,writeFile,rename,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
export interface JobContext {signal:AbortSignal;progress:(value:Record<string,unknown>)=>Promise<void>}
export interface JobRecord {id:string;kind:string;ownerPid:number;status:'running'|'cancelling'|'succeeded'|'failed'|'cancelled'|'interrupted';startedAt:string;updatedAt:string;progress?:Record<string,unknown>;result?:any;error?:string}
interface Active {record:JobRecord;controller:AbortController;done:Promise<void>;writes:Promise<void>}
export class Jobs {
  private active=new Map<string,Active>();
  private closing=false;
  constructor(private directory:string) {}
  private file(id:string):string {
    if(!/^[a-f0-9]{8}-[a-f0-9-]{27}$/.test(id))throw new Error('Invalid job ID');
    return path.join(this.directory,`${id}.json`);
  }
  private async save(record:JobRecord):Promise<void> {
    await mkdir(this.directory,{recursive:true});
    const temporary=path.join(this.directory,`${record.id}.${randomUUID()}.tmp`);
    await writeFile(temporary,JSON.stringify(record,null,2),{mode:0o600});
    await rename(temporary,this.file(record.id));
  }
  private update(active:Active,change:Partial<JobRecord>):Promise<void> {
    // A transient storage error must not prevent a later terminal record from being saved.
    active.writes=active.writes.catch(()=>{}).then(async()=>{
      if(!['running','cancelling'].includes(active.record.status))return;
      const next={...active.record,...change,updatedAt:new Date().toISOString()};
      await this.save(next);
      Object.assign(active.record,next);
    });
    return active.writes;
  }
  async start(kind:string,action:(context:JobContext)=>Promise<unknown>):Promise<JobRecord> {
    if(this.closing)throw new Error('Job manager is closing');
    if(this.active.size>=8)throw new Error('At most 8 jobs may run in this MCP process');
    const record:JobRecord={id:randomUUID(),kind,ownerPid:process.pid,status:'running',startedAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
    const active:Active={record,controller:new AbortController(),done:Promise.resolve(),writes:Promise.resolve()};
    this.active.set(record.id,active);
    try {await this.save(record);}catch(e){this.active.delete(record.id);throw e;}
    const initial=structuredClone(record);
    active.done=(async()=>{
      try {
        const result:any=await action({signal:active.controller.signal,progress:value=>this.update(active,{progress:value})});
        const status=active.controller.signal.aborted?'cancelled':result?.success===false || result?.passed===false || typeof result?.exitCode==='number' && result.exitCode!==0?'failed':'succeeded';
        await this.update(active,{status,result});
      } catch(e) {await this.update(active,{status:active.controller.signal.aborted?'cancelled':'failed',error:e instanceof Error?e.message:String(e)});}
      finally {this.active.delete(record.id);}
    })();
    // Keep failures observed even when a client never polls this job.
    void active.done.catch(()=>console.error('[android-dev-mcp] Could not persist job result. Check artifact storage.'));
    return initial;
  }
  async get(id:string):Promise<JobRecord> {
    const file=this.file(id),active=this.active.get(id);
    if(active){await active.writes;return structuredClone(active.record);}
    const record:JobRecord=JSON.parse(await readFile(file,'utf8'));
    if(['running','cancelling'].includes(record.status)) {
      let alive=true;
      try {process.kill(record.ownerPid,0);}catch(e:any){alive=e.code==='EPERM';}
      if(!alive)return {...record,status:'interrupted',error:'Owning MCP process exited. Operations are never replayed automatically.'};
    }
    return record;
  }
  async wait(id:string):Promise<JobRecord> {this.file(id);await this.active.get(id)?.done;return this.get(id);}
  async cancel(id:string):Promise<JobRecord> {
    const active=this.active.get(id);
    if(!active) {
      const record=await this.get(id);
      if(['running','cancelling'].includes(record.status))throw new Error('Only the owning MCP process can cancel this job');
      return record;
    }
    active.controller.abort();
    await this.update(active,{status:'cancelling'});
    await active.done;
    return this.get(id);
  }
  async list():Promise<JobRecord[]> {
    await mkdir(this.directory,{recursive:true});
    const files=(await readdir(this.directory)).filter(name=>/^[a-f0-9-]{36}\.json$/.test(name));
    const records=await Promise.all(files.map(file=>this.get(file.slice(0,-5))));
    return records.sort((a,b)=>b.startedAt.localeCompare(a.startedAt)).slice(0,100);
  }
  async close():Promise<void> {this.closing=true;await Promise.all([...this.active.keys()].map(id=>this.cancel(id)));}
}
