import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Adb} from '../src/adb.js';
import {config} from '../src/config.js';
import {collectDiagnostics} from '../src/doctor.js';
import type {CommandResult} from '../src/process.js';

const output=(value:string):CommandResult=>({stdout:Buffer.from(value),stderr:'',exitCode:0,durationMs:1});
test('host diagnostics work without a phone and never install, launch or create device state',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-doctor-'));
  const previous={helperApk:config.helperApk,stateDir:config.stateDir,artifactsDir:config.artifactsDir,scrcpy:config.scrcpy};
  config.helperApk=path.join(dir,'helper.apk');config.stateDir=path.join(dir,'state');config.artifactsDir=path.join(dir,'artifacts');config.scrcpy=process.execPath;
  await writeFile(config.helperApk,'fixture APK');
  const calls:string[][]=[];
  class HostIo extends Adb {
    override async command(args:string[]):Promise<CommandResult> {
      calls.push(args);
      if(args[0]==='version')return output('Android Debug Bridge version 1.0.41');
      if(args[0]==='devices')return output('List of devices attached\n');
      throw new Error('Diagnostics attempted to modify a device');
    }
  }
  try {
    const report=await collectDiagnostics(new HostIo());
    assert.equal(report.hostReady,true);assert.equal(report.deviceReady,false);
    assert.equal(report.checks.find(check=>check.name==='devices')?.status,'warning');
    assert.deepEqual(calls.sort((a,b)=>a[0]!.localeCompare(b[0]!)),[['devices','-l'],['version']]);
    assert.equal(existsSync(config.stateDir),false);assert.equal(existsSync(config.artifactsDir),false);
  } finally {Object.assign(config,previous);await rm(dir,{recursive:true,force:true});}
});

test('diagnostics collect independent failures and project wrapper advice',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-doctor-failure-'));
  const previous={helperApk:config.helperApk,scrcpy:config.scrcpy};
  config.helperApk=path.join(dir,'missing.apk');config.scrcpy=path.join(dir,'missing-scrcpy.exe');
  class MissingAdb extends Adb {override async command():Promise<CommandResult> {throw new Error('ADB is unavailable');}}
  try {
    const report=await collectDiagnostics(new MissingAdb(),dir);
    assert.equal(report.hostReady,false);assert.equal(report.deviceReady,false);
    for(const name of ['adb','scrcpy','helper-apk','gradle-wrapper']) {
      const check=report.checks.find(check=>check.name===name);assert.equal(check?.status,'fail');assert.ok(check?.advice);
    }
    const wrapper=path.join(dir,process.platform==='win32'?'gradlew.bat':'gradlew');
    await writeFile(wrapper,'must not execute');
    const second=await collectDiagnostics(new MissingAdb(),dir);
    assert.equal(second.checks.find(check=>check.name==='gradle-wrapper')?.status,'pass');
    await mkdir(path.join(dir,'bad.apk'));config.helperApk=path.join(dir,'bad.apk');
    assert.equal((await collectDiagnostics(new MissingAdb())).checks.find(check=>check.name==='helper-apk')?.status,'fail');
  } finally {Object.assign(config,previous);await rm(dir,{recursive:true,force:true});}
});
