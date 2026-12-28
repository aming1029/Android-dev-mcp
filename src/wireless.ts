import {z} from 'zod';
import {rpcLan,validateStatus} from './helper.js';
import {DeviceLocks} from './locks.js';
import {WirelessViewers} from './wireless-viewer.js';

export const wirelessSchema={
  host:z.string().min(1).max(253).regex(/^[a-zA-Z0-9.:%_-]+$/),
  port:z.number().int().min(1).max(65535).default(37891),
  token:z.string().regex(/^[a-f0-9]{64}$/),
  action:z.enum(['status','screenshot','tree','shell','tap','long_press','swipe','key','text','viewer_start','viewer_stop']),
  mode:z.enum(['auto','accessibility','shizuku','root']).default('auto'),
  command:z.string().min(1).max(100000).optional(),
  x:z.number().int().min(0).max(32767).optional(),y:z.number().int().min(0).max(32767).optional(),
  endX:z.number().int().min(0).max(32767).optional(),endY:z.number().int().min(0).max(32767).optional(),
  durationMs:z.number().int().min(1).max(5000).optional(),
  key:z.string().regex(/^[A-Z0-9_]+$/).max(50).optional(),text:z.string().max(100000).optional(),
  maxNodes:z.number().int().min(1).max(1000).default(300),
  timeoutMs:z.number().int().min(100).max(60000).default(30000),
};
const schema=z.object(wirelessSchema);
export type WirelessArgs=z.infer<typeof schema>;
export type WirelessTarget=Pick<WirelessArgs,'host'|'port'|'token'>;

export class Wireless {
  private viewers=new WirelessViewers((target,input)=>this.run(schema.parse({...target,...input})));
  constructor(private locks:DeviceLocks) {}
  async close():Promise<void> { await this.viewers.close(); }
  async run(a:WirelessArgs):Promise<any> {
    const target={host:a.host,port:a.port,token:a.token};
    // Closing a local viewer must also work while the phone is offline.
    if(a.action==='viewer_stop')return this.viewers.stop(target);
    return this.locks.withLock(`lan:${a.host.toLowerCase()}:${a.port}`,async()=>{
      const call=(request:Record<string,unknown>,timeoutMs=35000)=>rpcLan(a.host,a.port,a.token,request,timeoutMs);
      const status:any=validateStatus(await call({action:'status'},5000));
      if(a.action==='status')return status;
      if(status.paused)throw new Error('Agent operations are paused on the phone. Resume in Android Dev MCP.');
      if(a.action==='viewer_start')return this.viewers.start(target,a.mode);
      if(a.action==='screenshot') {
        const frame=await call({action:'screen'},10000);
        if(frame?.mimeType!=='image/jpeg' || typeof frame.data!=='string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(frame.data) ||
          !['width','height','displayWidth','displayHeight'].every(key=>Number.isInteger(frame[key])&&frame[key]>0&&frame[key]<=32767))throw new Error('Invalid wireless screenshot response');
        const {data,mimeType,...screenshot}=frame;
        return {host:a.host,screenshot,image:{data,mimeType}};
      }
      if(a.action==='tree')return call({action:'tree',maxNodes:a.maxNodes});
      const mode=a.mode==='auto'?
        (a.action!=='shell' && status.accessibilityEnabled?'accessibility':status.shizukuGranted?'shizuku':status.rootAuthorized?'root':null):a.mode;
      if(!mode)throw new Error('Enable accessibility in the APK for UI control, or authorize Shizuku / Root for shell commands.');
      if(a.action==='shell') {
        if(mode==='accessibility')throw new Error('Shell commands require Shizuku or Root.');
        if(!a.command)throw new Error('command is required');
        return call({action:'shell',mode,command:a.command,timeoutMs:a.timeoutMs},a.timeoutMs+10000);
      }
      if(a.action==='tap' || a.action==='long_press' || a.action==='swipe') {
        if(a.x===undefined || a.y===undefined)throw new Error('x and y are required');
        if(a.action==='swipe' && (a.endX===undefined || a.endY===undefined))throw new Error('endX and endY are required');
      }
      if(a.action==='key' && !a.key)throw new Error('key is required');
      if(a.action==='text' && a.text===undefined)throw new Error('text is required');
      return call({action:a.action,mode,x:a.x,y:a.y,endX:a.endX,endY:a.endY,durationMs:a.durationMs,key:a.key,text:a.text,timeoutMs:a.timeoutMs},a.timeoutMs+10000);
    });
  }
}
