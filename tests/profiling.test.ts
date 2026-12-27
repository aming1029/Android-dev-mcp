import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {parseLaunchTiming,distribution,profileStartup,compareStartupReports,captureTrace} from '../src/profiling.js';
import type {DeviceSession} from '../src/android.js';
import type {Adb} from '../src/adb.js';

test('startup parsing preserves absent and malformed timings without inventing zeros',()=>{
  assert.deepEqual(parseLaunchTiming('Status: ok\r\nLaunchState: COLD\r\nActivity: dev.test.app/.Main\r\nThisTime: 14\r\nTotalTime: 120\r\nWaitTime: 160\r\n'),{status:'ok',launchState:'COLD',activity:'dev.test.app/.Main',thisTimeMs:14,totalTimeMs:120,waitTimeMs:160,reusedActivity:false});
  const missing=parseLaunchTiming('Status: ok\nTotalTime: -1\nThisTime: NaN\nWaitTime: 9007199254740992\nWarning: Activity not started, intent has been delivered to currently running top-most instance.');
  assert.equal(missing.thisTimeMs,null);assert.equal(missing.totalTimeMs,null);assert.equal(missing.waitTimeMs,null);assert.equal(missing.reusedActivity,true);
});
test('startup distributions use nearest rank and preserve missing data',()=>{
  const result=distribution([null,100,400,200,300,NaN,-1]);
  assert.equal(result.count,4);assert.equal(result.mean,250);assert.equal(result.p50,200);assert.equal(result.p90,400);
  assert.equal(distribution([null]).p50,null);assert.equal(distribution([0]).p50,0);
});
async function fixture(action:(directory:string)=>Promise<void>):Promise<void> {
  const directory=await mkdtemp(path.join(tmpdir(),'android-mcp-profiling-'));
  try {await action(directory);}finally{await rm(directory,{recursive:true,force:true});}
}
function startupDevice(directory:string,outputs:string[],commands:string[]=[]) {
  let file=0,launch=0;
  return {serial:'fixture',artifact:async(ext:string,label:string)=>path.join(directory,label+'-'+file+++'.'+ext),checked:async(command:string)=>{
    commands.push(command);
    if(command.startsWith('cmd package'))return {stdout:'dev.test.app/.Main\n',stderr:'',durationMs:1};
    if(command.startsWith('getprop'))return {stdout:'Fixture\n30\nfixture/build\n',stderr:'',durationMs:1};
    if(command.startsWith('am start'))return {stdout:outputs[Math.min(launch++,outputs.length-1)]!,stderr:'',durationMs:5};
    return {stdout:'',stderr:'',durationMs:1};
  }} as unknown as DeviceSession;
}
test('startup warmup is excluded and force-stop never clears application data',async()=>fixture(async directory=>{
  const commands:string[]=[];
  const report=await profileStartup(startupDevice(directory,['Status: ok\nThisTime: 1000\nTotalTime: 1000','Status: ok\nThisTime: 10\nTotalTime: 20','Status: ok\nThisTime: 30\nTotalTime: 40'],commands),{packageName:'dev.test.app',warmup:1,iterations:2,settleMs:0});
  assert.equal(report.success,true);assert.equal(report.warmupCompleted,1);assert.equal(report.samples.length,2);assert.equal(report.summary.totalTimeMs.mean,30);
  assert.equal(commands.filter(c=>c.startsWith('am force-stop')).length,3);assert.ok(!commands.some(c=>c.includes('pm clear')));
  assert.equal(JSON.parse(await readFile(report.path,'utf8')).samples.length,2);
}));
test('startup failed launch retains prior samples and diagnostic output without replay',async()=>fixture(async directory=>{
  const commands:string[]=[];
  const report=await profileStartup(startupDevice(directory,['Status: ok\nTotalTime: 20','Status: timeout\nError: failed'],commands),{packageName:'dev.test.app',warmup:0,iterations:3,settleMs:0});
  assert.equal(report.success,false);assert.equal(report.samples.length,1);assert.match(report.error!,/Launch failed/);
  assert.equal(commands.filter(c=>c.startsWith('am start')).length,2);
}));
test('startup rejects ambiguous components and cancels before the next mutation',async()=>fixture(async directory=>{
  const commands:string[]=[],controller=new AbortController();
  const device=startupDevice(directory,['Status: ok\nTotalTime: 5'],commands);
  await assert.rejects(profileStartup(device,{packageName:'dev.test.app',activity:'dev.other/.Main',settleMs:0}),/belonging/);
  const report=await profileStartup(device,{packageName:'dev.test.app',warmup:0,iterations:3,settleMs:0},{signal:controller.signal,progress:async()=>{controller.abort();}});
  assert.equal(report.cancelled,true);assert.equal(report.success,false);
  assert.equal(commands.filter(c=>c.startsWith('am start')).length,0);
}));
test('startup comparison recomputes samples and rejects incompatible or incomplete profiles',async()=>fixture(async directory=>{
  const device=startupDevice(directory,['Status: ok\nTotalTime: 100']);
  const baseline=await profileStartup(device,{packageName:'dev.test.app',warmup:0,iterations:2,settleMs:0});
  const current={...baseline,summary:{totalTimeMs:{p50:1}},samples:baseline.samples.map(s=>({...s,totalTimeMs:150}))};
  const candidate=path.join(directory,'current.json');await writeFile(candidate,JSON.stringify(current));
  const comparison=await compareStartupReports(baseline.path,candidate) as any;
  assert.equal(comparison.passed,false);assert.equal(comparison.comparisons[1].deltaMs,50);assert.equal(comparison.comparisons[1].regressionPercent,50);
  await writeFile(candidate,JSON.stringify({...current,serial:'different'}));await assert.rejects(compareStartupReports(baseline.path,candidate),/different serial/);
  await writeFile(candidate,JSON.stringify({...current,samples:[]}));await assert.rejects(compareStartupReports(baseline.path,candidate),/completed samples/);
  await writeFile(candidate,JSON.stringify({...current,conditions:{...baseline.conditions,settleMs:10}}));await assert.rejects(compareStartupReports(baseline.path,candidate),/different settleMs/);
  for(const malformed of [
    {...current,samples:current.samples.map(s=>({...s,totalTimeMs:'fast'}))},
    {...current,samples:current.samples.map(s=>({...s,index:999}))},
    {...current,device:{...current.device,fingerprint:null}},
    {...current,conditions:{...current.conditions,requestedIterations:31}}
  ]) {
    await writeFile(candidate,JSON.stringify(malformed));
    await assert.rejects(compareStartupReports(baseline.path,candidate),/valid completed samples/);
  }
}));
test('startup comparison does not equate missing timings with zero',async()=>fixture(async directory=>{
  const baseline=await profileStartup(startupDevice(directory,['Status: ok']),{packageName:'dev.test.app',warmup:0,iterations:1,settleMs:0});
  const result=await compareStartupReports(baseline.path,baseline.path) as any;
  assert.equal(result.comparable,false);assert.equal(result.passed,false);assert.ok(result.comparisons.every((c:any)=>c.deltaMs===null));
}));
interface TraceFixture {device:DeviceSession;adb:Adb;commands:string[];setState:(state:'gone'|'owned'|'reused')=>void;setPullFailure:()=>void;setAfterStart:(callback:()=>void)=>void}
function traceDevice(directory:string):TraceFixture {
  const commands:string[]=[];let state:'gone'|'owned'|'reused'='owned',output='',file=0,pullFailure=false,reads=0,afterStart=()=>{};
  const result=(stdout='',exitCode=0)=>({stdout:Buffer.from(stdout),stderr:'',exitCode,durationMs:1});
  const adb={shell:async(_serial:string,command:string)=>{
    commands.push(command);
    if(command.startsWith('cat '))return result('12345\n');
    if(command.startsWith('if [ -r')) {
      reads++;if(reads===2 && state==='owned')state='gone';
      return result(state==='gone'?'':state==='reused'?'/system/bin/unrelated\n':('/system/bin/perfetto\n--background-wait\n-o\n'+output+'\n'));
    }
    if(command.startsWith('kill')){state='gone';return result();}
    return result();
  },on:async(_serial:string,args:string[])=>{commands.push(args.join(' '));if(pullFailure)throw new Error('device offline');await writeFile(args[2]!,Buffer.from([10,3,1,2,3]));return result();}} as unknown as Adb;
  const device={serial:'fixture',artifact:async(ext:string,label:string)=>path.join(directory,label+'-'+file+++'.'+ext),checked:async(command:string)=>{
    commands.push(command);
    if(command==='perfetto --help')return {stdout:'--background --background-wait',stderr:'',exitCode:0};
    if(command==='perfetto --version')return {stdout:'fixture-v1',stderr:'',exitCode:0};
    if(command.startsWith("'perfetto'")) {output=command.match(/'(\/data\/misc\/perfetto-traces\/[^']+)'/)![1]!;afterStart();return {stdout:'',stderr:'',exitCode:0};}
    return {stdout:'Status: ok',stderr:'',exitCode:0};
  }} as unknown as DeviceSession;
  return {device,adb,commands,setState:s=>{state=s;},setPullFailure:()=>{pullFailure=true;},setAfterStart:cb=>{afterStart=cb;}};
}
test('Perfetto writes a raw trace with checksum and removes only owned temporary files',async()=>fixture(async directory=>{
  const f=traceDevice(directory);
  const report=await captureTrace(f.adb,f.device,{packageName:'dev.test.app',durationMs:1000}) as any;
  assert.equal(report.success,true);assert.equal(report.remoteRetained,false);assert.match(report.sha256,/^[a-f0-9]{64}$/);
  assert.ok(f.commands.some(c=>c.startsWith('rm -f')&&c.includes(report.remotePath)));
  assert.ok(!f.commands.some(c=>/killall|pkill|--detach/.test(c)));
}));
test('Perfetto retains remote evidence after a failed pull',async()=>fixture(async directory=>{
  const f=traceDevice(directory);f.setPullFailure();
  const report=await captureTrace(f.adb,f.device,{packageName:'dev.test.app',durationMs:1000}) as any;
  assert.equal(report.success,false);assert.equal(report.remoteRetained,true);assert.equal(report.tracePath,null);
  assert.ok(!f.commands.some(c=>c.startsWith('rm -f')&&c.includes(report.remotePath)));
}));
test('Perfetto never signals a reused PID and reports uncertain cleanup',async()=>fixture(async directory=>{
  const f=traceDevice(directory);f.setState('reused');
  const report=await captureTrace(f.adb,f.device,{packageName:'dev.test.app',durationMs:1000}) as any;
  assert.equal(report.success,false);assert.equal(report.remoteRetained,true);assert.ok(report.cleanupErrors.length>0);
  assert.ok(!f.commands.some(c=>c.startsWith('kill')));
}));
test('Perfetto rejects unsupported capture before starting a remote process',async()=>fixture(async directory=>{
  const f=traceDevice(directory);f.device.checked=async()=>({stdout:'old perfetto',stderr:'',exitCode:0,mode:'adb',durationMs:1});
  await assert.rejects(captureTrace(f.adb,f.device,{packageName:'dev.test.app',durationMs:1000}),/background/);
  assert.equal(f.commands.length,0);
}));
