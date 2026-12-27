import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {root} from '../src/config.js';
import {run} from '../src/process.js';

test('native command saturation and a stuck worker cannot block status handling',async t=>{
  const javaHome=process.env.JAVA_HOME || 'D:/SDK/java-11';
  const javac=path.join(javaHome,'bin',process.platform==='win32'?'javac.exe':'javac');
  if(!existsSync(javac)){t.skip('A JDK is required for the native concurrency harness');return;}
  const dir=await mkdtemp(path.join(tmpdir(),'android-command-gate-'));
  try {
    await run(javac,['-encoding','UTF-8','-d',dir,path.join(root,'android/src/dev/androidmcp/helper/CommandGate.java'),path.join(root,'tests/fixtures/CommandGateHarness.java')]);
    const result=await run(path.join(javaHome,'bin',process.platform==='win32'?'java.exe':'java'),['-cp',dir,'CommandGateHarness'],{timeoutMs:10000});
    assert.match(result.stdout.toString(),/SATURATION_TIMEOUT_RECOVERY_OK/);
  } finally {await rm(dir,{recursive:true,force:true});}
});
