import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {mkdir,writeFile,stat} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {config,root} from '../src/config.js';
import {Adb} from '../src/adb.js';
const client=new Client({name:'android-development-verification',version:'1'});
const transport=new StdioClientTransport({command:process.execPath,args:[path.join(root,'dist/server.js')],env:{...process.env,ANDROID_MCP_AUTO_SETUP:'0'} as Record<string,string>,stderr:'inherit'});
const checks:any[]=[];
async function call(name:string,args:Record<string,unknown>,expectError=false):Promise<any> {
  const started=Date.now(),result=await client.callTool({name,arguments:args},undefined,{timeout:240000});
  const text=(result.content as any[]).find(c=>c.type==='text');
  const value=text?JSON.parse(text.text):null, passed=Boolean(result.isError)===expectError;
  checks.push({name,expectedError:expectError,passed,durationMs:Date.now()-started,result:value});
  if(!passed)throw new Error(`${name}: ${JSON.stringify(value)}`);
  console.log(`${name} ${expectError?'expected failure verified':'passed'}`);return value;
}
let pauseRecovery:{serial:string;x:number;y:number}|undefined;
try {
  await client.connect(transport);
  const devices=await call('android_devices',{}), online=devices.filter((d:any)=>d.state==='device');
  const serial=config.serial || (online.length===1?online[0].serial:undefined);
  if(!serial)throw new Error('Select ANDROID_MCP_SERIAL');
  await call('android_setup',{serial});
  await call('android_lease',{serial,action:'acquire',seconds:300});
  const deployment=await call('android_deploy',{projectDir:path.join(root,'examples/sample-app'),tasks:[':app:assembleDebug','--offline'],serials:[serial],packageName:'dev.androidmcp.sample'});
  assert.equal(deployment.success,true);
  await call('android_test',{spec:{...JSON.parse(await (await import('node:fs/promises')).readFile(path.join(root,'examples/sample-regression.json'),'utf8')),serials:[serial]}});
  await call('android_performance',{serial,packageName:'dev.androidmcp.sample',durationMs:1500});
  const failed=await call('android_test',{spec:{name:'failure-evidence-check',packageName:'dev.androidmcp.sample',serials:[serial],steps:[{action:'assert',selector:{text:'THIS_NODE_MUST_NOT_EXIST_7a94'}}]}},true);
  const failedStep=failed.devices[0].steps[0];
  assert.ok((await stat(failedStep.screenshotPath)).size>0);
  assert.ok((await stat(failedStep.crashLog.path)).isFile());
  await call('android_app',{serial,action:'launch',packageName:config.helperPackage});
  const state=await call('android_setup',{serial});
  for(const [mode,authorized] of [['root',state.helper.rootAuthorized],['shizuku',state.helper.shizukuGranted]] as const) {
    const result=await call('android_shell',{serial,command:'id',mode},!authorized);
    if(authorized)assert.equal(result.exitCode,0);
  }
  const tree=await call('android_screen',{serial,view:'tree'});
  const pause=tree.nodes.find((node:any)=>node.text==='暂停 Agent 操作');
  assert.ok(pause,'Pause switch must exist');
  const x=Math.floor((pause.bounds[0]+pause.bounds[2])/2),y=Math.floor((pause.bounds[1]+pause.bounds[3])/2);
  pauseRecovery={serial,x,y};
  await call('android_ui',{serial,input:{action:'tap',x,y}});
  const denied=await call('android_shell',{serial,command:'id',mode:'adb'},true);
  assert.match(denied.error,/paused/i);
  // Test recovery emulates the user's local pause switch, outside the paused MCP.
  await new Adb().args(serial,['input','tap',String(x),String(y)]);
  pauseRecovery=undefined;
  await call('android_shell',{serial,command:'id',mode:'adb'});
  await call('android_screen',{serial,view:'both'});
  await call('android_lease',{serial,action:'release'});
} catch(e){checks.push({passed:false,error:String(e)});console.error(e);process.exitCode=1;}
finally {
  if(pauseRecovery)await new Adb().args(pauseRecovery.serial,['input','tap',String(pauseRecovery.x),String(pauseRecovery.y)]).catch(()=>{});
  await client.close();await mkdir(config.artifactsDir,{recursive:true});
  const file=path.join(config.artifactsDir,'development-verification.json');
  await writeFile(file,JSON.stringify({at:new Date().toISOString(),passed:checks.every(c=>c.passed),checks},null,2));console.log(`Evidence saved at ${file}`);
}
