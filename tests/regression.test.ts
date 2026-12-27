import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runRegression} from '../src/regression.js';
import {Android} from '../src/android.js';
import {regressionSchema} from '../src/schema.js';
test('multi-device regression keeps other devices running after one failure and attaches evidence',async()=>{
  let active=0,maximum=0;
  // The real controller is exercised with external device I/O replaced by deterministic responses.
  const driver={
    helper:{guard:async()=>({paused:false})},
    use:async(serial:string,_name:string,action:(device:any)=>Promise<any>)=>{
      active++;maximum=Math.max(maximum,active);
      try {return await action({
        foreground:async()=>({packageName:'dev.test.app',component:'dev.test.app/.Main'}),
        tree:async()=>({nodes:[],xmlPath:`${serial}.xml`}),
        shell:async()=>({stdout:'',stderr:'',exitCode:0}),
        artifact:async()=>`${(await import('node:os')).tmpdir()}/${serial}-${Date.now()}-diagnosis.json`,
        ui:async()=>{await new Promise(r=>setTimeout(r,80));if(serial==='broken')throw new Error('UI not found');return {matched:true};},
        screenshot:async()=>({serial,path:`${serial}.png`,data:'',mimeType:'image/png'}),
        logs:async()=>({path:`${serial}.log`,output:'crash context'}),
      });} finally {active--;}
    },
  };
  const spec=regressionSchema.parse({name:'parallel-test',packageName:'dev.test.app',serials:['broken','healthy','third'],parallel:2,steps:[{action:'assert',selector:{text:'ready'}},{action:'screenshot'}]});
  const report=await runRegression(driver as unknown as Android,spec);
  assert.equal(report.passed,false);
  assert.deepEqual(report.devices.map((d:any)=>[d.serial,d.passed,d.steps.length]),[['broken',false,1],['healthy',true,2],['third',true,2]]);
  assert.equal(report.devices[0].steps[0].screenshotPath,'broken.png');
  assert.equal(report.devices[0].steps[0].crashLog.output,'crash context');
  assert.equal(maximum,2);
  assert.ok(report.sessionId);
  assert.equal(report.devices[0].steps[0].diagnosis.classification,'operation-failed');
});
test('multi-device regression samples performance on every selected device',async()=>{
  const sampled:string[]=[];
  const driver={helper:{guard:async()=>({paused:false})},use:async(serial:string,_name:string,action:(device:any)=>Promise<any>)=>action({
    foreground:async()=>({packageName:'dev.test.app',component:'dev.test.app/.Main'}),
    performance:async(pkg:string,durationMs:number,intervalMs:number)=>{sampled.push(serial);return {serial,pkg,durationMs,intervalMs};},
  })};
  const spec=regressionSchema.parse({packageName:'dev.test.app',serials:['one','two'],parallel:2,steps:[{action:'performance',durationMs:1000,intervalMs:500}]});
  const report=await runRegression(driver as unknown as Android,spec);
  assert.equal(report.passed,true);assert.deepEqual(sampled.sort(),['one','two']);
  assert.deepEqual(report.devices.map((device:any)=>device.steps[0].result.durationMs),[1000,1000]);
});
test('duplicate device requests fail before executing any step',async()=>{
  const spec=regressionSchema.parse({packageName:'dev.test.app',serials:['same','same'],steps:[{action:'screenshot'}]});
  await assert.rejects(runRegression({} as Android,spec),/Duplicate/);
});

test('foreground regression assertions reject background resumed activities',async()=>{
  const driver={helper:{guard:async()=>({paused:false})},use:async(_serial:string,_name:string,action:(device:any)=>Promise<any>)=>action({
    checked:async()=>({stdout:'mResumedActivity: ActivityRecord{a u0 dev.test.app/.Main}'}),
    foreground:async()=>({packageName:'dev.other',component:'dev.other/.Main'}),
    screenshot:async()=>{throw new Error('unavailable');},logs:async()=>({output:''}),tree:async()=>({nodes:[]}),shell:async()=>({stdout:'',exitCode:0}),artifact:async()=>`${(await import('node:os')).tmpdir()}/foreground-diagnosis-${Date.now()}.json`,
  })};
  const report=await runRegression(driver as unknown as Android,regressionSchema.parse({packageName:'dev.test.app',serials:['fixture'],steps:[{action:'assert_foreground'}]}));
  assert.equal(report.passed,false);
  assert.equal(report.devices[0].steps[0].diagnosis.classification,'foreground-mismatch');
});

test('regression cancellation stops between steps without replaying a mutation',async()=>{
  const controller=new AbortController();let mutations=0;
  const driver={helper:{guard:async()=>({paused:false})},use:async(_serial:string,_name:string,action:(device:any)=>Promise<any>)=>action({foreground:async()=>({packageName:'dev.test.app'}),ui:async()=>{mutations++;controller.abort();return {ok:true};}})};
  const report=await runRegression(driver as unknown as Android,regressionSchema.parse({packageName:'dev.test.app',serials:['fixture'],steps:[{action:'tap',x:1,y:1},{action:'tap',x:2,y:2}]}),process.cwd(),{signal:controller.signal});
  assert.equal(mutations,1);assert.equal(report.cancelled,true);assert.equal(report.passed,false);
});

test('cancellation while waiting for device exclusion never applies environment settings',async()=>{
  const controller=new AbortController();let commands=0;
  const driver={use:async(_serial:string,_name:string,action:(device:any)=>Promise<any>)=>{
    controller.abort();
    return action({checked:async()=>{commands++;return {stdout:'1'};}});
  }};
  const report=await runRegression(driver as unknown as Android,regressionSchema.parse({packageName:'dev.test.app',serials:['fixture'],environment:{fontScale:1.1},steps:[{action:'wait',durationMs:1}]}),process.cwd(),{signal:controller.signal});
  assert.equal(report.cancelled,true);assert.equal(commands,0);
});

test('image assertion failures retain the comparison and its difference artifact',async()=>{
  const {mkdtemp,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {default:path}=await import('node:path');
  const {default:sharp}=await import('sharp');
  const dir=await mkdtemp(path.join(tmpdir(),'android-regression-diff-'));
  try {
    const actual=path.join(dir,'actual.png'),baseline=path.join(dir,'baseline.png');
    await sharp({create:{width:4,height:4,channels:3,background:'white'}}).png().toFile(actual);
    await sharp({create:{width:4,height:4,channels:3,background:'black'}}).png().toFile(baseline);
    const driver={helper:{guard:async()=>({})},use:async(_serial:string,_name:string,action:(device:any)=>Promise<any>)=>action({
      foreground:async()=>({packageName:'dev.test.app'}),screenshot:async()=>({path:actual}),
      artifact:async(ext:string,label:string)=>path.join(dir,label+'.'+ext),tree:async()=>({nodes:[]}),logs:async()=>({}),shell:async()=>({stdout:''}),
    })};
    const report=await runRegression(driver as unknown as Android,regressionSchema.parse({packageName:'dev.test.app',serials:['fixture'],steps:[{action:'assert_image',baselinePath:baseline,tolerance:0}]}));
    const failed=report.devices[0].steps[0];
    assert.equal(failed.comparison.differentFraction,1);
    assert.equal((await sharp(failed.comparison.diffPath).metadata()).width,4);
  } finally {await rm(dir,{recursive:true,force:true});}
});
