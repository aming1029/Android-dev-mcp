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
});
test('duplicate device requests fail before executing any step',async()=>{
  const spec=regressionSchema.parse({packageName:'dev.test.app',serials:['same','same'],steps:[{action:'screenshot'}]});
  await assert.rejects(runRegression({} as Android,spec),/Duplicate/);
});
