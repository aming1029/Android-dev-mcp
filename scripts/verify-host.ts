import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {config,root} from '../src/config.js';
import {run} from '../src/process.js';

const checks:{name:string;passed:boolean;durationMs:number;result?:unknown;error?:string}[]=[];
await mkdir(config.artifactsDir,{recursive:true});
async function check(name:string,action:()=>Promise<unknown>):Promise<void> {
  const started=Date.now();
  try {
    const result=await action();
    checks.push({name,passed:true,durationMs:Date.now()-started,result});
    console.log(`${name} passed`);
  } catch(error) {
    checks.push({name,passed:false,durationMs:Date.now()-started,error:String(error)});
    console.error(`${name} failed ${String(error)}`);
    process.exitCode=1;
  }
}
async function command(name:string,command:string,timeoutMs=180000):Promise<void> {
  await check(name,async()=>{
    const result=await run('powershell.exe',['-NoProfile','-Command',command],{cwd:root,timeoutMs,maxBytes:32*1024*1024,allowFailure:true});
    const output=result.stdout.toString('utf8')+'\n'+result.stderr;
    const logPath=path.join(config.artifactsDir,`host-${name}.log`);
    await writeFile(logPath,output);
    assert.equal(result.exitCode,0,`See ${logPath}`);
    return {logPath,output:output.slice(-4000)};
  });
}

if(process.platform!=='win32')throw new Error('The host verification script currently requires Windows.');
await command('typecheck','npm.cmd run check');
await command('tests','npm.cmd test');
await command('server-build','npm.cmd run build');
await command('helper-build','npm.cmd run build:helper:offline');
await command('dependency-audit','npm.cmd audit --audit-level=high');
await check('helper-artifact',async()=>({path:config.helperApk,size:(await stat(config.helperApk)).size,sha256:createHash('sha256').update(await readFile(config.helperApk)).digest('hex')}));
await check('adb-executable',async()=>({output:(await run(config.adb,['version'])).stdout.toString('utf8')}));
await check('scrcpy-executable',async()=>({output:(await run(config.scrcpy,['--version'])).stdout.toString('utf8')}));

const transport=new StdioClientTransport({command:process.execPath,args:[path.join(root,'dist/server.js')],env:{...process.env,ANDROID_MCP_AUTO_SETUP:'0'} as Record<string,string>,stderr:'inherit'});
const client=new Client({name:'android-host-verification',version:'1'});
async function call(name:string,args:Record<string,unknown>,expectError=false):Promise<any> {
  const response=await client.callTool({name,arguments:args},undefined,{timeout:240000});
  const block=(response.content as {type:string;text?:string}[]).find(item=>item.type==='text');
  assert.equal(Boolean(response.isError),expectError,block?.text);
  let value:unknown=null;
  if(block?.text) {
    try {value=JSON.parse(block.text);}
    catch(error) {if(!expectError)throw error;value={error:block.text};}
  }
  return value;
}
await check('compiled-mcp-protocol',async()=>{
  try {
    await client.connect(transport);
    const tools=await client.listTools();
    assert.equal(tools.tools.length,25);
    const prompt=await client.getPrompt({name:'android_development_loop',arguments:{projectDir:path.join(root,'examples/sample-app'),packageName:'dev.androidmcp.sample'}});
    assert.ok(prompt.messages.some(message=>message.content.type==='text'&&message.content.text.includes('dev.androidmcp.sample')));
    const devices=await call('android_devices',{});assert.ok(Array.isArray(devices));
    const invalid=await call('android_ui',{input:{action:'tap',selector:{}}},true);
    const stopped=await call('android_mirror',{serial:'host-verification-no-device',action:'stop'});
    assert.equal(stopped.running,false);
    const lease=await call('android_lease',{serial:'host-verification-no-device',action:'release'});
    assert.equal(lease,null);
    return {tools:tools.tools.map(tool=>tool.name),devices,invalidInputRejected:Boolean(invalid),offlineMirrorStop:stopped,offlineLeaseRelease:true};
  } catch(error) {await client.close();throw error;}
});
await check('host-doctor-through-mcp',async()=>{
  const report=await call('android_doctor',{projectDir:path.join(root,'examples/sample-app')});
  assert.equal(report.hostReady,true);
  assert.equal(report.checks.find((check:any)=>check.name==='gradle-wrapper').details.executed,false);
  return report;
});
await check('sample-build-through-mcp',async()=>{
  const result=await call('android_build',{projectDir:path.join(root,'examples/sample-app'),tasks:[':app:assembleDebug','--offline'],timeoutMs:180000});
  assert.equal(result.success,true);assert.equal(result.apks.length,1);
  assert.ok((await stat(result.apks[0])).size>0);
  return result;
});
await client.close();
const report={at:new Date().toISOString(),passed:checks.every(check=>check.passed),scope:'Host checks without installing or operating a device. Helper dependencies are verified against pinned SHA256 values from local cache. npm dependency audit uses the network.',checks,hardwareChecksPending:['Current companion protocol end-to-end on a physical device','Strict sample UI regression without external input','scrcpy live video and finalized MKV recording','Authorized Root and Shizuku execution','Multiple physical devices in parallel']};
const file=path.join(config.artifactsDir,'host-verification.json');
await writeFile(file,JSON.stringify(report,null,2));
console.log(`Evidence saved at ${file}`);
