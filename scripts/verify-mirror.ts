import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {readFile,stat,writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {root,config} from '../src/config.js';
const client=new Client({name:'android-mirror-verification',version:'1'});
const transport=new StdioClientTransport({command:process.execPath,args:[path.join(root,'dist/server.js')],env:{...process.env,ANDROID_MCP_AUTO_SETUP:'0'} as Record<string,string>,stderr:'inherit'});
const checks:any[]=[];
async function call(name:string,args:any):Promise<any> {
  const r=await client.callTool({name,arguments:args},undefined,{timeout:120000});
  const value=JSON.parse((r.content as any[]).find(c=>c.type==='text').text);
  if(r.isError)throw new Error(JSON.stringify(value));
  checks.push({name,result:value});return value;
}
try {
  await client.connect(transport);
  const online=(await call('android_devices',{})).filter((d:any)=>d.state==='device');
  const serial=config.serial || (online.length===1?online[0].serial:undefined);
  if(!serial)throw new Error('Set ANDROID_MCP_SERIAL');
  const start=await call('android_mirror',{serial,action:'start',record:true,control:false});
  assert.equal(start.running,true);
  await new Promise(r=>setTimeout(r,3000));
  await call('android_status',{serial});
  const stopped=await call('android_mirror',{serial,action:'stop'});
  assert.equal(stopped.running,false);
  assert.equal(stopped.forcedStop,false,'Recording must stop gracefully');
  const recording=await readFile(start.recordPath);
  assert.equal(recording.subarray(0,4).toString('hex'),'1a45dfa3','Recording must have a Matroska EBML header');
  assert.ok(recording.length>10000);
  const log=await readFile(start.logPath,'utf8');
  assert.match(log,/Recording complete/i,'scrcpy must finalize the recording');
  checks.push({recordPath:start.recordPath,bytes:recording.length,log});
  console.log('scrcpy window, device status, stop and MKV recording passed');
} catch(e){checks.push({error:String(e)});console.error(e);process.exitCode=1;}
finally {
  await client.close();
  await writeFile(path.join(config.artifactsDir,'mirror-verification.json'),JSON.stringify({at:new Date().toISOString(),passed:!process.exitCode,checks},null,2));
}
