import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {collectFailure} from '../src/diagnostics.js';
import type {DeviceSession} from '../src/android.js';

test('failure diagnostics retain independent evidence without attributing historical crashes',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-diagnosis-'));
  const device={serial:'fixture',artifact:async()=>path.join(dir,'diagnosis.json'),screenshot:async()=>({path:'failure.png'}),tree:async()=>{throw new Error('Device disconnected');},foreground:async()=>({packageName:'dev.other',component:'dev.other/.Main'}),logs:async()=>({path:'crash.log',output:'historical crash of another process'}),shell:async()=>({stdout:'historical exits',exitCode:0})} as unknown as DeviceSession;
  try {
    const report=await collectFailure(device,{packageName:'dev.target',startedAt:'2026-12-27T00:00:00Z',stepIndex:2,error:'Foreground mismatch'});
    assert.equal(report.classification,'foreground-mismatch');
    assert.equal(report.evidence.screenshot.value.path,'failure.png');
    assert.equal(report.evidence.tree.available,false);
    assert.equal(report.evidence.crashLog.attribution,'unconfirmed');
    assert.equal(JSON.parse(await readFile(report.reportPath,'utf8')).stepIndex,2);
  } finally {await rm(dir,{recursive:true,force:true});}
});
