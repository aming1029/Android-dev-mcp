import {createHash} from 'node:crypto';
import {createConnection} from 'node:net';
import type {Adb} from './adb.js';

const VERSION=1, MAX_FRAME=65536;
const TOKEN_FILE='files/android-mcp-debug.token';
type View='snapshot'|'events'|'status';
type ObjectValue=Record<string,unknown>;
const object=(value:unknown):value is ObjectValue=>value!==null && typeof value==='object' && !Array.isArray(value);
const integer=(value:unknown):value is number=>Number.isSafeInteger(value) && (value as number)>=0;
const keys=(value:ObjectValue,expected:string[])=>Object.keys(value).sort().join(',')===[...expected].sort().join(',');

function validJson(value:unknown,depth=0,budget={left:20000}):boolean {
  if(depth>16 || --budget.left<0)return false;
  if(value===null || typeof value==='boolean' || typeof value==='string')return true;
  if(typeof value==='number')return Number.isFinite(value);
  if(Array.isArray(value))return value.every(item=>validJson(item,depth+1,budget));
  return object(value) && Object.values(value).every(item=>validJson(item,depth+1,budget));
}

function parseResponse(frame:Buffer,token:string,view:View,packageName:string):unknown {
  let response:unknown;
  try {response=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(frame));}
  catch {throw new Error('Debug SDK returned a malformed JSON response');}
  // Reject credentials even if the peer escaped them inside a JSON key or value.
  if(JSON.stringify(response).includes(token))throw new Error('Debug SDK returned a credential in its response');
  if(!object(response) || response.version!==VERSION || typeof response.ok!=='boolean')throw new Error('Debug SDK protocol version or envelope is invalid');
  if(response.ok===false) {
    if(!keys(response,['version','ok','error']))throw new Error('Debug SDK error envelope is invalid');
    if(response.error==='unauthorized')throw new Error('Debug SDK authentication failed. Retry after the app has started');
    if(response.error==='unsupported_version')throw new Error('Debug SDK protocol version is unsupported');
    throw new Error('Debug SDK rejected the read request');
  }
  const result=response.result;
  if(!keys(response,['version','ok','result']) || !object(result) || !validJson(result))throw new Error('Debug SDK response payload is invalid');
  let valid=false;
  if(view==='snapshot')valid=keys(result,['route','state','capturedAt']) && typeof result.route==='string' && Buffer.byteLength(result.route)<=256 && object(result.state) && integer(result.capturedAt);
  if(view==='status')valid=keys(result,['packageName','protocolVersion','debuggable','readOnly','startedAt','uptimeMs','eventCount','eventCapacity']) && result.packageName===packageName && result.protocolVersion===VERSION && result.debuggable===true && result.readOnly===true && integer(result.startedAt) && integer(result.uptimeMs) && integer(result.eventCount) && result.eventCount<=32 && result.eventCapacity===32;
  if(view==='events') {
    valid=keys(result,['events','capacity','nextSequence','dropped']) && result.capacity===32 && integer(result.nextSequence) && integer(result.dropped) && Array.isArray(result.events) && result.events.length<=32;
    if(valid && Array.isArray(result.events)) {
      let previous=0;
      for(const event of result.events) {
        if(!object(event) || !keys(event,['sequence','at','name','data']) || !integer(event.sequence) || event.sequence<=previous || !integer(event.at) || typeof event.name!=='string' || Buffer.byteLength(event.name)>128 || !object(event.data)) {valid=false;break;}
        previous=event.sequence;
      }
      if(previous >= (result.nextSequence as number))valid=false;
    }
  }
  if(!valid)throw new Error('Debug SDK response does not match the requested read view');
  return result;
}

function readSocket(port:number,token:string,view:View,packageName:string,timeoutMs:number):Promise<unknown> {
  return new Promise((resolve,reject)=>{
    const socket=createConnection({host:'127.0.0.1',port});
    let pending=Buffer.alloc(0),done=false;
    const finish=(error?:Error,result?:unknown)=>{
      if(done)return;done=true;clearTimeout(timer);socket.destroy();
      if(error)reject(error);else resolve(result);
    };
    const timer=setTimeout(()=>finish(new Error('Debug SDK read timed out')),timeoutMs);
    socket.on('error',()=>finish(new Error('Cannot connect to Debug SDK. Start the debuggable app and enable its SDK')));
    socket.on('end',()=>{if(!done)finish(new Error('Debug SDK closed before a complete response'));});
    socket.on('close',()=>{if(!done)finish(new Error('Debug SDK connection closed'));});
    socket.on('connect',()=>socket.write(JSON.stringify({version:VERSION,token,view})+'\n'));
    socket.on('data',(chunk:Buffer)=>{
      if(done)return;
      if(pending.length+chunk.length>MAX_FRAME+1){finish(new Error('Debug SDK response exceeds the message limit'));return;}
      pending=Buffer.concat([pending,chunk]);
      const newline=pending.indexOf(10);
      if(newline<0)return;
      if(newline!==pending.length-1){finish(new Error('Debug SDK returned trailing protocol data'));return;}
      try {finish(undefined,parseResponse(pending.subarray(0,newline),token,view,packageName));}
      catch(error) {finish(error instanceof Error?error:new Error('Debug SDK response is invalid'));}
    });
  });
}

/** Call inside Android.use with explicit ADB authorization and the selected serial. */
export async function inspectDebugApp(adb:Adb,serial:string,packageName:string,options:{view?:View;timeoutMs?:number}={}):Promise<unknown> {
  if(!/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName) || packageName.length>255)throw new Error('A valid application package name is required');
  if(!serial || /[\r\n\0]/.test(serial))throw new Error('An explicit device serial is required');
  const view=options.view??'snapshot',timeoutMs=options.timeoutMs??5000;
  if(!['snapshot','events','status'].includes(view))throw new Error('Debug SDK supports only snapshot, events and status reads');
  if(!Number.isInteger(timeoutMs) || timeoutMs<50 || timeoutMs>30000)throw new Error('Debug SDK timeoutMs must be an integer from 50 to 30000');
  const deadline=Date.now()+timeoutMs;
  const remaining=()=>{const left=deadline-Date.now();if(left<=0)throw new Error('Debug SDK read timed out');return left;};
  let tokenResult;
  try {tokenResult=await adb.args(serial,['run-as',packageName,'cat',TOKEN_FILE],{timeoutMs:remaining(),maxBytes:256,allowFailure:true});}
  catch {throw new Error('Cannot read Debug SDK token with run-as. ADB authorization and a running debuggable app with the SDK enabled are required');}
  if(tokenResult.exitCode!==0)throw new Error('Debug SDK run-as token read failed. The app must be debuggable, installed for this device user and have its SDK started. No root fallback is used');
  const token=tokenResult.stdout.toString('utf8').trim();
  if(!/^[a-f0-9]{64}$/.test(token))throw new Error('Debug SDK token is missing or invalid. Restart the debuggable app');
  const remote='localabstract:androidmcp.debug.'+createHash('sha256').update(packageName).digest('hex').slice(0,32);
  let port:number|undefined, result:unknown, failure:Error|undefined;
  try {
    let forward;
    try {forward=await adb.on(serial,['forward','--no-rebind','tcp:0',remote],{timeoutMs:remaining(),maxBytes:1024,allowFailure:true});}
    catch {throw new Error('Cannot create the Debug SDK ADB forward');}
    if(forward.exitCode!==0)throw new Error('Cannot create the Debug SDK ADB forward');
    const output=forward.stdout.toString('utf8').trim();
    if(!/^\d{1,5}$/.test(output) || Number(output)<1 || Number(output)>65535)throw new Error('ADB did not return an allocated Debug SDK port');
    port=Number(output);
    result=await readSocket(port,token,view,packageName,remaining());
  } catch(error) {failure=error instanceof Error?error:new Error('Debug SDK read failed');}
  finally {
    if(port!==undefined) {
      try {
        // Never remove another mapping if another ADB client has rebound this port.
        const list=await adb.on(serial,['forward','--list'],{timeoutMs:3000,maxBytes:65536,allowFailure:true});
        if(list.exitCode!==0)throw new Error();
        const entries=list.stdout.toString('utf8').trim().split(/\r?\n/).map(line=>line.trim().split(/\s+/));
        const entry=entries.find(fields=>fields[0]===serial && fields[1]==='tcp:'+port);
        if(entry && entry[2]!==remote)throw new Error();
        if(entry) {
          const removed=await adb.on(serial,['forward','--remove','tcp:'+port],{timeoutMs:3000,maxBytes:1024,allowFailure:true});
          if(removed.exitCode!==0)throw new Error();
        }
      } catch {failure=new Error('Debug SDK ADB forward cleanup failed. Check the selected device forward list before retrying');}
    }
  }
  if(failure)throw failure;
  return result;
}
