import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Jobs} from '../src/jobs.js';
import {run} from '../src/process.js';

test('jobs return immediately, persist progress and preserve failed result semantics',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-jobs-'));
  const jobs=new Jobs(dir);
  let finish!:(value:unknown)=>void;
  const pending=new Promise(resolve=>{finish=resolve;});
  try {
    const started=await jobs.start('build',async context=>{await context.progress({phase:'building',step:1});return pending;});
    assert.equal(started.status,'running');
    await new Promise(resolve=>setTimeout(resolve,40));
    assert.equal((await jobs.get(started.id)).progress?.phase,'building');
    finish({success:false,exitCode:1});
    const result=await jobs.wait(started.id);
    assert.equal(result.status,'failed');
    assert.equal((await new Jobs(dir).get(started.id)).result.success,false);
    assert.equal(JSON.parse(await readFile(path.join(dir,`${started.id}.json`),'utf8')).status,'failed');
    assert.equal((await jobs.list()).length,1);
    await assert.rejects(jobs.get('../outside'),/Invalid job/);
  } finally {await jobs.close();await rm(dir,{recursive:true,force:true});}
});

test('cancel waits for owned command termination and retains partial output',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-cancel-'));
  const jobs=new Jobs(dir);
  try {
    const started=await jobs.start('build',context=>run(process.execPath,['-e','console.log("started");setInterval(()=>{},1000)'],{signal:context.signal,onOutput:chunk=>context.progress({phase:'building',tail:chunk}).catch(()=>{})}));
    for(let i=0;i<100 && !(await jobs.get(started.id)).progress?.tail;i++)await new Promise(resolve=>setTimeout(resolve,20));
    const cancelled=await jobs.cancel(started.id);
    assert.equal(cancelled.status,'cancelled');
    assert.match(cancelled.progress!.tail as string,/started/);
    assert.equal((await jobs.cancel(started.id)).status,'cancelled');
  } finally {await jobs.close();await rm(dir,{recursive:true,force:true});}
});

test('aborted commands never spawn or replay work',async()=>{
  const controller=new AbortController();controller.abort();
  await assert.rejects(run(process.execPath,['-e','process.exit(0)'],{signal:controller.signal}),/cancel|abort/i);
});

test('cancel racing a completed action always preserves a terminal status',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-job-race-'));
  const jobs=new Jobs(dir);
  try {
    const started=await jobs.start('fast',async()=>({passed:true}));
    const result=await jobs.cancel(started.id);
    assert.ok(['succeeded','cancelled'].includes(result.status),result.status);
    assert.equal((await new Jobs(dir).get(started.id)).status,result.status);
  } finally {await jobs.close();await rm(dir,{recursive:true,force:true});}
});

test('a failed terminal write is reported and the next write can recover',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-job-storage-'));
  const jobs=new Jobs(dir);
  // Inject a transient disk fault at the persistence boundary.
  const originalSave=(jobs as any).save.bind(jobs);
  (jobs as any).save=async(record:any)=>{
    if(record.status==='succeeded')throw new Error('Simulated artifact storage outage');
    return originalSave(record);
  };
  try {
    const started=await jobs.start('fast',async()=>({passed:true}));
    const result=await jobs.wait(started.id);
    assert.equal(result.status,'failed');
    assert.match(result.error!,/artifact storage outage/);
    assert.equal((await new Jobs(dir).get(started.id)).status,'failed');
  } finally {await jobs.close();await rm(dir,{recursive:true,force:true});}
});
