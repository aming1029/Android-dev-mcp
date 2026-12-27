import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {createHash} from 'node:crypto';
import {inspectDebugApp} from '../src/debug.js';
import type {Adb} from '../src/adb.js';

test('Debug SDK read authenticates, validates a snapshot and removes only its forward',async()=>{
  const token='a'.repeat(64),remote='localabstract:androidmcp.debug.'+createHash('sha256').update('dev.sample.app').digest('hex').slice(0,32);
  const server=createServer(socket=>{
    let input='';
    socket.setEncoding('utf8');
    socket.on('data',chunk=>{
      input+=chunk;
      if(!input.includes('\n'))return;
      const request=JSON.parse(input);
      assert.equal(request.token,token);assert.equal(request.view,'snapshot');assert.equal(request.version,1);
      socket.end(JSON.stringify({version:1,ok:true,result:{route:'sample/main',state:{counter:3},capturedAt:123}})+'\n');
    });
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=(server.address() as any).port;let removed=false;
  const adb={
    args:async()=>({stdout:Buffer.from(token),stderr:'',exitCode:0}),
    on:async(_serial:string,args:string[])=>{
      if(args[0]==='forward'&&args[1]==='--no-rebind')return {stdout:Buffer.from(String(port)),stderr:'',exitCode:0};
      if(args[0]==='forward'&&args[1]==='--list')return {stdout:Buffer.from('fixture tcp:'+port+' '+remote+'\n'),stderr:'',exitCode:0};
      if(args[0]==='forward'&&args[1]==='--remove'){removed=true;return {stdout:Buffer.alloc(0),stderr:'',exitCode:0};}
      throw new Error('unexpected adb operation');
    },
  } as unknown as Adb;
  try {
    const result=await inspectDebugApp(adb,'fixture','dev.sample.app');
    assert.deepEqual(result,{route:'sample/main',state:{counter:3},capturedAt:123});
    assert.equal(removed,true);
  } finally {server.close();}
});

test('Debug SDK rejects invalid package names before invoking ADB',async()=>{
  let touched=false;
  const adb={args:async()=>{touched=true;throw new Error('unexpected');}} as unknown as Adb;
  await assert.rejects(inspectDebugApp(adb,'fixture','../private'),/package name/);
  assert.equal(touched,false);
});

test('Debug SDK leaves a forward alone when another client has rebound its port',async()=>{
  const token='b'.repeat(64),remote='localabstract:debug-test';let removed=false;
  const server=createServer(socket=>socket.end(JSON.stringify({version:1,ok:true,result:{route:'',state:{},capturedAt:1}})+'\n'));
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=(server.address() as any).port;
  const adb={args:async()=>({stdout:Buffer.from(token),stderr:'',exitCode:0}),on:async(_serial:string,args:string[])=>{
    if(args[1]==='--no-rebind')return {stdout:Buffer.from(String(port)),stderr:'',exitCode:0};
    if(args[1]==='--list')return {stdout:Buffer.from('fixture tcp:'+port+' localabstract:somebody-elses-forward\n'),stderr:'',exitCode:0};
    if(args[1]==='--remove'){removed=true;return {stdout:Buffer.alloc(0),stderr:'',exitCode:0};}
    throw new Error('unexpected adb operation');
  }} as unknown as Adb;
  try {await assert.rejects(inspectDebugApp(adb,'fixture','dev.sample.app'),/cleanup failed/);assert.equal(removed,false);}
  finally {server.close();}
});
