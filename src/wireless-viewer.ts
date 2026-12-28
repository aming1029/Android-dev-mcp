import {createServer,type Server} from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import type {WirelessTarget} from './wireless.js';
import {viewerPage} from './wireless-viewer-page.js';

interface Viewer {server:Server;url:string;mode:string;target:WirelessTarget}
export class WirelessViewers {
  private viewers=new Map<string,Viewer>();
  constructor(private operate:(target:WirelessTarget,input:Record<string,unknown>)=>Promise<any>) {}
  private key(target:WirelessTarget):string {return `${target.host.toLowerCase()}:${target.port}`;}
  async start(target:WirelessTarget,mode:string):Promise<{running:true;url:string;transport:string}> {
    const key=this.key(target),current=this.viewers.get(key);
    if(current && current.target.token===target.token) {current.mode=mode;return {running:true,url:current.url,transport:'LAN JPEG polling'};}
    if(current)await this.stop(target);
    const access=randomBytes(32).toString('hex');
    let origin='';
    const viewer:Viewer={server:undefined!,url:'',mode,target};
    const server=createServer({requestTimeout:10000,headersTimeout:10000},async(req,res)=>{
      res.setHeader('Cache-Control','no-store'); res.setHeader('Referrer-Policy','no-referrer');
      res.setHeader('X-Content-Type-Options','nosniff'); res.setHeader('X-Frame-Options','DENY');
      const send=(code:number,value:unknown)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
      try {
        if(req.headers.host!==origin.slice('http://'.length) || (req.headers.origin && req.headers.origin!==origin)) {send(403,{error:'Origin rejected'});return;}
        if(req.method==='GET' && req.url==='/') {
          const nonce=randomBytes(16).toString('hex');
          res.setHeader('Content-Security-Policy',`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'`);
          res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(viewerPage(nonce));return;
        }
        const supplied=req.headers['x-viewer-token'];
        if(typeof supplied!=='string' || supplied.length!==access.length || !timingSafeEqual(Buffer.from(supplied),Buffer.from(access))) {send(401,{error:'Viewer authentication required'});return;}
        if(req.method!=='POST' || req.url!=='/action') {send(404,{error:'Unknown route'});return;}
        if(!req.headers['content-type']?.startsWith('application/json')) {send(415,{error:'JSON required'});return;}
        const chunks:Buffer[]=[];let size=0;
        for await(const chunk of req) {
          size+=chunk.length;
          if(size>128*1024) {send(413,{error:'Request too large'});return;}
          chunks.push(Buffer.from(chunk));
        }
        const input=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if(!input || !['status','screenshot','tree','tap','long_press','swipe','key','text'].includes(input.action)) {send(400,{error:'Unsupported viewer action'});return;}
        // The browser cannot replace the phone credentials, target, or privilege mode.
        const payload:Record<string,unknown>={action:input.action,mode:viewer.mode};
        for(const field of ['x','y','endX','endY','durationMs','key','text','maxNodes'])if(input[field]!==undefined)payload[field]=input[field];
        const result=await this.operate(target,payload);
        if(result?.exitCode!==undefined && result.exitCode!==0) {send(409,{error:'Android command failed',exitCode:result.exitCode});return;}
        send(200,result);
      } catch(error) {
        if(!res.headersSent)send(400,{error:error instanceof Error?error.message:'Viewer request failed'});
        else res.end();
      }
    });
    server.on('error',()=>{});
    await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>{server.removeListener('error',reject);resolve();});});
    const address=server.address();
    if(!address || typeof address==='string') {server.close();throw new Error('Viewer failed to listen');}
    origin=`http://127.0.0.1:${address.port}`;
    viewer.server=server; viewer.url=`${origin}/#${access}`;
    this.viewers.set(key,viewer);
    return {running:true,url:viewer.url,transport:'LAN JPEG polling'};
  }
  async stop(target:WirelessTarget):Promise<{running:false}> {
    const key=this.key(target),current=this.viewers.get(key); this.viewers.delete(key);
    if(current)await new Promise<void>(resolve=>{current.server.close(()=>resolve());current.server.closeAllConnections();});
    return {running:false};
  }
  async close():Promise<void> {
    await Promise.all([...this.viewers.keys()].map(async key=>{
      const viewer=this.viewers.get(key)!; this.viewers.delete(key);
      await new Promise<void>(resolve=>{viewer.server.close(()=>resolve());viewer.server.closeAllConnections();});
    }));
  }
}
