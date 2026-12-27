import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {run} from '../src/process.js';
import {DeviceLocks} from '../src/locks.js';

test('processes preserve binary screenshots and propagate failures', async () => {
  const r = await run(process.execPath,['-e','process.stdout.write(Buffer.from([0,13,10,255]))']);
  assert.deepEqual([...r.stdout],[0,13,10,255]);
  await assert.rejects(run(process.execPath,['-e','console.error("broken"); process.exit(7)']),/broken/);
  const failure = await run(process.execPath,['-e','process.exit(7)'],{allowFailure:true});
  assert.equal(failure.exitCode,7);
});
test('timeouts and output limits terminate commands', async () => {
  await assert.rejects(run(process.execPath,['-e','setInterval(()=>{},1000)'],{timeoutMs:150}),/timed out/i);
  await assert.rejects(run(process.execPath,['-e','process.stdout.write("x".repeat(100000))'],{maxBytes:100}),/output limit/i);
});
test('background descendants cannot hold a completed command open through inherited pipes', async () => {
  const code='const {spawn}=require("node:child_process"); spawn(process.execPath,["-e","setTimeout(()=>{},3000)"],{stdio:"inherit",windowsHide:true}); process.stdout.write("parent done"); process.exit(0)';
  const result=await run(process.execPath,['-e',code],{timeoutMs:10000});
  assert.equal(result.stdout.toString(),'parent done');
  assert.ok(result.durationMs<1500,'parent exit must complete without waiting for background descendants');
});
test('device mutex serializes callers and releases after a failed action', async () => {
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-lock-'));
  try {
    const a=new DeviceLocks(dir,'a'), b=new DeviceLocks(dir,'b');
    const events:string[]=[];
    await Promise.all([a.withLock('abc',async()=>{events.push('a-start');await new Promise(r=>setTimeout(r,200));events.push('a-end');}), b.withLock('abc',async()=>{events.push('b-start');events.push('b-end');})]);
    assert.ok(JSON.stringify(events) === '["a-start","a-end","b-start","b-end"]' || JSON.stringify(events) === '["b-start","b-end","a-start","a-end"]');
    await assert.rejects(a.withLock('abc',async()=>{throw new Error('failed');}),/failed/);
    assert.equal(await b.withLock('abc',async()=>42),42);
  } finally {await rm(dir,{recursive:true,force:true});}
});
test('device leases block a different MCP session until released', async () => {
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-lease-'));
  try {
    const a=new DeviceLocks(dir,'a'), b=new DeviceLocks(dir,'b');
    await a.lease('abc','acquire',30);
    await assert.rejects(b.withLock('abc',async()=>42),/leased/i);
    await assert.rejects(b.lease('abc','release'),/leased/i);
    await a.lease('abc','release');
    assert.equal(await b.withLock('abc',async()=>42),42);
  } finally {await rm(dir,{recursive:true,force:true});}
});
