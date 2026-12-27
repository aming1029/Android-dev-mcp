import {test} from 'node:test';
import assert from 'node:assert/strict';
import {privilegedShell,type ShellResult} from '../src/privilege.js';
test('auto runs ordinary commands only once and does not elevate a logical failure',async()=>{
  const calls:string[]=[];
  const result=await privilegedShell('auto',{shizukuGranted:true,rootAuthorized:true},async mode=>{calls.push(mode);return {stdout:'not found',stderr:'',exitCode:1,mode};});
  assert.equal(result.exitCode,1);assert.deepEqual(calls,['adb']);
});
test('permission denial falls through authorized Shizuku then root',async()=>{
  const calls:string[]=[];
  const result=await privilegedShell('auto',{shizukuGranted:true,rootAuthorized:true},async mode=>{calls.push(mode);return {stdout:mode==='root'?'uid=0':'',stderr:mode==='root'?'':'Permission denied',exitCode:mode==='root'?0:1,mode};});
  assert.equal(result.stdout,'uid=0');assert.deepEqual(calls,['adb','shizuku','root']);
});
test('an unapproved privilege mode fails without executing anything',async()=>{
  let called=false;
  await assert.rejects(privilegedShell('root',{shizukuGranted:false,rootAuthorized:false},async mode=>{called=true;return {stdout:'',stderr:'',exitCode:0,mode};}),/authorized|授权/i);
  assert.equal(called,false);
});

test('successful output containing permission words never replays a command with higher privilege',async()=>{
  const calls:string[]=[];
  const result=await privilegedShell('auto',{shizukuGranted:true,rootAuthorized:true},async mode=>{
    calls.push(mode);return {stdout:'Permission denied entries found in the application log',stderr:'',exitCode:0,mode};
  });
  assert.equal(result.mode,'adb');assert.deepEqual(calls,['adb']);
});

test('transport failures and timeouts never replay a possibly completed command',async()=>{
  for(const failure of ['transport','timeout'] as const) {
    const calls:string[]=[];
    const action=()=>privilegedShell('auto',{shizukuGranted:true,rootAuthorized:true},async mode=>{
      calls.push(mode);
      if(mode==='adb')return {stdout:'',stderr:'Permission denied',exitCode:1,mode};
      if(failure==='transport')throw new Error('Connection closed after command dispatch');
      return {stdout:'',stderr:'Permission denied',exitCode:-1,timedOut:true,mode};
    });
    if(failure==='transport')await assert.rejects(action(),/closed/);
    else assert.equal((await action()).timedOut,true);
    assert.deepEqual(calls,['adb','shizuku']);
  }
});
