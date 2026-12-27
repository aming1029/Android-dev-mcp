import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {mkdir,writeFile,readFile,stat} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {config,root} from '../src/config.js';

const client=new Client({name:'android-workflow-verification',version:'1'});
const transport=new StdioClientTransport({command:process.execPath,args:[path.join(root,'dist/server.js')],env:{...process.env,ANDROID_MCP_AUTO_SETUP:'0'} as Record<string,string>,stderr:'inherit'});
const checks:any[]=[];
let serial:string|undefined,originalTimeout:string|undefined;
async function call(name:string,args:Record<string,unknown>,expectError=false):Promise<any> {
  const response=await client.callTool({name,arguments:args},undefined,{timeout:240000});
  const value=JSON.parse((response.content as any[]).find(item=>item.type==='text').text);
  assert.equal(Boolean(response.isError),expectError,name+' returned unexpected error status '+JSON.stringify(value));
  return value;
}
async function check(name:string,action:()=>Promise<void>):Promise<void> {
  const started=Date.now();
  try {await action();checks.push({name,passed:true,durationMs:Date.now()-started});console.log(name+' passed');}
  catch(e){checks.push({name,passed:false,error:String(e)});throw e;}
}
async function waitJob(id:string):Promise<any> {
  for(let i=0;i<300;i++) {
    const job=await call('android_job',{action:'status',jobId:id});
    if(!['running','cancelling'].includes(job.status))return job;
    await delay(500);
  }
  throw new Error('Job did not settle within 150 seconds');
}
const pkg='dev.androidmcp.sample';
try {
  await client.connect(transport);
  const devices=await call('android_devices',{}),online=devices.filter((d:any)=>d.state==='device');
  serial=config.serial || (online.length===1?online[0].serial:undefined);
  assert.ok(serial,'Select an online device');
  await call('android_setup',{serial});
  await call('android_lease',{serial,action:'acquire',seconds:900});
  originalTimeout=(await call('android_shell',{serial,mode:'adb',command:'settings get system screen_off_timeout'})).stdout.trim();
  assert.match(originalTimeout!,/^(?:null|\d+)$/);
  await call('android_shell',{serial,mode:'adb',command:'settings put system screen_off_timeout 600000'});
  await check('background-build-artifact-hash',async()=>{
    const job=await call('android_build',{projectDir:path.join(root,'examples/sample-app'),tasks:[':app:assembleDebug','--offline'],background:true});
    assert.equal(job.status,'running');
    const result=await waitJob(job.id);assert.equal(result.status,'succeeded');
    assert.match(result.result.apkArtifacts[0].sha256,/^[a-f0-9]{64}$/);
  });
  await call('android_app',{serial,action:'restart',packageName:pkg});
  let observation:any;
  await check('observation-with-image-and-focus',async()=>{
    observation=await call('android_observe',{serial});
    assert.equal(observation.foreground.packageName,pkg);assert.equal(observation.focusStable,true);
    assert.match(observation.observationId,/^[a-f0-9]{64}$/);assert.ok((await stat(observation.screenshot.path)).size>0);
  });
  await check('wrong-foreground-rejected-before-input',async()=>{
    const rejected=await call('android_ui',{serial,input:{action:'tap',selector:{description:'增加计数'}},guard:{expectedPackage:config.helperPackage}},true);
    assert.match(rejected.error,/Foreground mismatch/);
    await call('android_ui',{serial,input:{action:'assert',selector:{text:'计数 0'}}});
  });
  await check('guarded-click-postcondition',async()=>{
    await call('android_ui',{serial,input:{action:'tap',selector:{description:'增加计数'}},guard:{expectedPackage:pkg,observationId:observation.observationId,verify:{text:'计数 1'}}});
  });
  await check('stale-observation-rejected-without-replay',async()=>{
    const rejected=await call('android_ui',{serial,input:{action:'tap',selector:{description:'增加计数'}},guard:{expectedPackage:pkg,observationId:observation.observationId}},true);
    assert.match(rejected.error,/Stale observation/);
    await call('android_ui',{serial,input:{action:'assert',selector:{text:'计数 1'}}});
  });
  await check('batch-checkpoints',async()=>{
    const report=await call('android_batch',{serial,packageName:pkg,steps:[{action:'assert_foreground'},{action:'tap',selector:{description:'增加计数'}},{action:'assert',selector:{text:'计数 2'}}]});
    assert.equal(report.passed,true);assert.ok(report.sessionId);
  });
  await check('scoped-failure-evidence',async()=>{
    const report=await call('android_test',{spec:{packageName:pkg,serials:[serial],steps:[{action:'assert',selector:{text:'ABSENT_WORKFLOW_CHECK_83fd'}}]}},true);
    const diagnosis=report.devices[0].steps[0].diagnosis;
    assert.equal(diagnosis.classification,'assertion-failed');
    assert.equal(diagnosis.evidence.crashLog.attribution,'unconfirmed');
    assert.ok((await stat(diagnosis.reportPath)).size>0);
  });
  const environmentBefore:Record<string,string>={};
  for(const key of ['font_scale','accelerometer_rotation','user_rotation'])environmentBefore[key]=(await call('android_shell',{serial,mode:'adb',command:'settings get system '+key})).stdout.trim();
  await check('background-environment-and-cancel',async()=>{
    const job=await call('android_test',{background:true,spec:{packageName:pkg,serials:[serial],environment:{fontScale:1.1,rotation:0},steps:[{action:'stop'},{action:'launch'},{action:'wait',durationMs:60000},{action:'tap',selector:{description:'增加计数'}}]}});
    let reachedWait=false;
    for(let i=0;i<80;i++) {
      const state=await call('android_job',{action:'status',jobId:job.id});
      if(state.progress?.action==='wait'){reachedWait=true;break;}
      assert.equal(state.status,'running');await delay(250);
    }
    assert.equal(reachedWait,true,'The job must reach its cancellable wait');
    const cancelled=await call('android_job',{action:'cancel',jobId:job.id});
    assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.result.cancelled,true);
    assert.equal(cancelled.result.devices[0].steps.some((step:any)=>step.action==='tap'),false);
  });
  await check('environment-restored-after-cancel',async()=>{
    for(const [key,expected] of Object.entries(environmentBefore))assert.equal((await call('android_shell',{serial,mode:'adb',command:'settings get system '+key})).stdout.trim(),expected,key);
    // Font/rotation changes can recreate this sample Activity and reset its counter.
    await call('android_ui',{serial,input:{action:'assert',selector:{text:'计数 0'}}});
  });
  await check('masked-visual-regression',async()=>{
    const screenshot=await call('android_screen',{serial,view:'screenshot'});
    const result=await call('android_test',{spec:{packageName:pkg,serials:[serial],steps:[{action:'assert_image',baselinePath:screenshot.screenshot.path,tolerance:0,ignoreRegions:[{left:0,top:0,width:screenshot.screenshot.originalWidth,height:150}]}]}});
    assert.equal(result.passed,true);assert.ok(result.devices[0].steps[0].result.diffPath);
  });
  await check('helper-health-fields-and-root',async()=>{
    const status=await call('android_setup',{serial});
    assert.equal(typeof status.helper.activeCommands,'number');
    if(status.helper.rootAuthorized)assert.match((await call('android_shell',{serial,mode:'root',command:'id'})).stdout,/uid=0/);
    else checks.push({name:'root-authorized-execution',passed:null,reason:'Phone authorization unavailable'});
  });
  await check('persisted-jobs-readable-after-client-restart',async()=>{
    const before=await call('android_job',{action:'list'});assert.ok(before.length>0);
    await client.close();
    const second=new Client({name:'android-job-reconnect',version:'1'});
    try {
      await second.connect(new StdioClientTransport({command:process.execPath,args:[path.join(root,'dist/server.js')],env:{...process.env,ANDROID_MCP_AUTO_SETUP:'0'} as Record<string,string>,stderr:'inherit'}));
      const response=await second.callTool({name:'android_job',arguments:{action:'status',jobId:before[0].id}});
      assert.ok(!response.isError);
      const persisted=JSON.parse((response.content as any[])[0].text);
      assert.equal(persisted.id,before[0].id);assert.equal(persisted.status,before[0].status);
    } finally {await second.close();}
  });
} catch(e){console.error(e);process.exitCode=1;}
finally {
  // Reconnect independently for restoration if the persistence check closed the first client.
  if(serial && originalTimeout!==undefined) {
    const {Adb}=await import('../src/adb.js');
    try {await new Adb().shell(serial,originalTimeout==='null'?'settings delete system screen_off_timeout':'settings put system screen_off_timeout '+originalTimeout);}
    catch(e){checks.push({name:'restore-screen-timeout',passed:false,error:String(e)});process.exitCode=1;}
  }
  await client.close().catch(()=>{});
  await mkdir(config.artifactsDir,{recursive:true});
  const reportPath=path.join(config.artifactsDir,'workflow-verification.json');
  await writeFile(reportPath,JSON.stringify({at:new Date().toISOString(),passed:process.exitCode!==1 && checks.every(check=>check.passed!==false),checks},null,2));
  console.log('Workflow evidence saved at '+reportPath);
}
