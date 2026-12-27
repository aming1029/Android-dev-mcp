import {test} from 'node:test';
import assert from 'node:assert/strict';
import {withEnvironment} from '../src/environment.js';
import type {DeviceSession} from '../src/android.js';

test('scenario environment restores every changed setting after a failed test',async()=>{
  const values=new Map([['font_scale','1.0'],['accelerometer_rotation','1'],['user_rotation','null'],['screen_off_timeout','15000']]);
  const writes:string[]=[];
  const device={checked:async(command:string)=>{
    const parts=command.replace(/'/g,'').split(' '),key=parts[3]!;
    if(command.startsWith('settings get'))return {stdout:values.get(key)};
    if(command.startsWith('settings put')){values.set(key,parts[4]!);writes.push(key);}
    if(command.startsWith('settings delete'))values.set(key,'null');
    return {stdout:''};
  }} as DeviceSession;
  await assert.rejects(withEnvironment(device,{fontScale:1.5,rotation:1,screenOffTimeoutMs:600000},async()=>{
    assert.equal(values.get('font_scale'),'1.5');assert.equal(values.get('user_rotation'),'1');
    throw new Error('UI assertion failed');
  }),/UI assertion failed/);
  assert.deepEqual([...values],[['font_scale','1.0'],['accelerometer_rotation','1'],['user_rotation','null'],['screen_off_timeout','15000']]);
  assert.ok(writes.length>=7);
});

test('environment setup failure still restores settings already applied',async()=>{
  const commands:string[]=[];
  const device={checked:async(command:string)=>{commands.push(command);if(command.includes("put system 'user_rotation'"))throw new Error('write refused');return {stdout:'1'};}} as DeviceSession;
  await assert.rejects(withEnvironment(device,{rotation:1},async()=>{throw new Error('must not run');}),/write refused/);
  assert.ok(commands.includes("settings put system 'accelerometer_rotation' '1'"));
});
