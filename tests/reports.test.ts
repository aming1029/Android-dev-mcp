import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile,mkdir} from 'node:fs/promises';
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

test('shared report attachments are limited to regular files inside the artifacts root',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'android-mcp-report-boundary-'));
  const artifacts=path.join(directory,'artifacts');
  const outside=path.join(directory,'outside.log');
  try {
    await mkdir(artifacts);
    const inside=path.join(artifacts,'device.log');
    await writeFile(inside,'safe diagnostic');
    await writeFile(outside,'private outside file');
    const report={name:'attachment boundary',passed:false,devices:[{serial:'fixture',passed:false,steps:[
      {action:'diagnostic',passed:false,crashLog:{path:inside,error:'failed'}},
      {action:'diagnostic',passed:false,crashLog:{path:outside,error:'failed'}}
    ]}]};
    const files=await writeRegressionReports(report,path.join(directory,'reports'),artifacts);
    const html=await readFile(files.htmlPath,'utf8');
    assert.ok(html.includes('Crash log (redacted)'));
    assert.ok(html.includes('private outside file')===false);
    assert.ok(html.includes('Crash log (redacted) unavailable'));
    const attachment=path.join(path.dirname(files.htmlPath),'artifacts','artifact-1.log');
    assert.equal(await readFile(attachment,'utf8'),'safe diagnostic');
  } finally {await rm(directory,{recursive:true,force:true});}
});
