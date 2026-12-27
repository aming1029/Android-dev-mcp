import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {writeRegressionReports} from '../src/reports.js';

test('regression HTML and JUnit redact diagnostic secrets while private JSON remains complete',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'android-mcp-reports-'));
  const secret='private-user-text-91273';
  try {
    const report={name:'sample regression',packageName:'dev.sample.app',startedAt:'today',at:'now',passed:false,devices:[{serial:'fixture',passed:false,steps:[{action:'input',passed:false,input:secret,error:new Error('permission denied '+secret),durationMs:12}]}]};
    const files=await writeRegressionReports(report,directory);
    const [html,junit,json]=await Promise.all([readFile(files.htmlPath,'utf8'),readFile(files.junitPath,'utf8'),readFile(files.jsonPath,'utf8')]);
    assert.ok(html.includes('Raw details withheld'));assert.ok(junit.includes('Raw details withheld'));
    assert.ok(!html.includes(secret));assert.ok(!junit.includes(secret));
    assert.ok(json.includes(secret));
  } finally {await rm(directory,{recursive:true,force:true});}
});
