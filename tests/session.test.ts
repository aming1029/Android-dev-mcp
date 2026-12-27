import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Android,DeviceSession} from '../src/android.js';
import {config} from '../src/config.js';
import type {HelperStatus} from '../src/helper.js';
import type {CommandResult} from '../src/process.js';

const ready=():HelperStatus=>({version:2,paused:false,rootAuthorized:false,shizukuAvailable:false,shizukuGranted:false,shizukuUid:-1,events:[],lastRequestAt:0});
const result=(stdout=''):CommandResult=>({stdout:Buffer.from(stdout),stderr:'',exitCode:0,durationMs:0});

test('Unicode input restores the original IME after the input RPC fails',async()=>{
  const android=new Android(),calls:string[]=[];
  android.helper.guard=async()=>ready();
  android.helper.call=async()=>{throw new Error('No focused editor');};
  android.adb.shell=async(_serial,command)=>{
    calls.push(command);
    return result(command==='settings get secure default_input_method'?'dev.keyboard/.Ime':command==='ime list -s'?'dev.keyboard/.Ime':'');
  };
  android.adb.args=async(_serial,args)=>{calls.push(args.join(' '));return result();};
  await assert.rejects(new DeviceSession('fixture',android).ui({action:'text',text:'保留中文'}),/focused editor/);
  assert.deepEqual(calls.slice(-2),['ime set dev.keyboard/.Ime','ime disable dev.androidmcp.helper/.AgentInputMethod']);
});

test('Unicode input does not disable a helper IME that was already enabled',async()=>{
  const android=new Android(),calls:string[]=[];
  android.helper.guard=async()=>ready();android.helper.call=async()=>({committed:true});
  android.adb.shell=async(_serial,command)=>{
    calls.push(command);
    return result(command==='settings get secure default_input_method'?'dev.keyboard/.Ime':command==='ime list -s'?'dev.keyboard/.Ime\ndev.androidmcp.helper/.AgentInputMethod':'');
  };
  android.adb.args=async(_serial,args)=>{calls.push(args.join(' '));return result();};
  assert.deepEqual(await new DeviceSession('fixture',android).ui({action:'text',text:'中文'}),{committed:true});
  assert.equal(calls.some(command=>command.startsWith('ime disable')),false);
  assert.equal(calls.at(-1),'ime set dev.keyboard/.Ime');
});

test('waiting for a UI node stops immediately when the phone is paused',async()=>{
  const android=new Android();let guards=0;
  android.helper.guard=async()=>{if(++guards>1)throw new Error('Agent operations are paused on the phone');return ready();};
  await assert.rejects(new DeviceSession('fixture',android).ui({action:'wait_for',selector:{text:'ready'},timeoutMs:1000}),/paused/);
  assert.equal(guards,2,'Pause must abort the wait without retries');
});

test('waiting retries an absent UI node and succeeds when that node appears',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-ui-wait-'));
  const previous=config.artifactsDir;config.artifactsDir=dir;
  const android=new Android();let dumps=0;
  android.helper.guard=async()=>ready();
  android.adb.shell=async(_serial,command)=>{
    if(command.startsWith('uiautomator')){dumps++;return result();}
    return result(`<hierarchy><node text="${dumps>1?'ready':'loading'}" bounds="[0,0][100,100]" enabled="true"/></hierarchy>`);
  };
  android.adb.args=async()=>result();
  try {
    const value:any=await new DeviceSession('fixture',android).ui({action:'wait_for',selector:{text:'ready'},timeoutMs:1500});
    assert.equal(value.matched.text,'ready');assert.equal(dumps,2);
  } finally {config.artifactsDir=previous;await rm(dir,{recursive:true,force:true});}
});

test('unavailable audit storage cannot turn a completed device action into failure',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-audit-'));
  const previous={artifactsDir:config.artifactsDir,stateDir:config.stateDir};
  config.artifactsDir=path.join(dir,'occupied');config.stateDir=path.join(dir,'state');
  await writeFile(config.artifactsDir,'regular file');
  const android=new Android();
  android.adb.select=async()=>({serial:'fixture',state:'device'});
  android.helper.guard=async()=>ready();android.helper.call=async()=>true;
  try {
    assert.equal(await android.use('fixture','test-action',async()=>42),42);
    await assert.rejects(android.use('fixture','test-failure',async()=>{throw new Error('Original action failed');}),/Original action failed/);
  } finally {Object.assign(config,previous);await rm(dir,{recursive:true,force:true});}
});

test('guarded UI refuses the wrong foreground without sending an input command',async()=>{
  const android=new Android();const calls:string[]=[];
  android.helper.guard=async()=>ready();
  android.adb.shell=async(_serial,command)=>{calls.push(command);return result(command==='dumpsys window displays'?'mCurrentFocus=Window{a u0 dev.other/.Main}':'topResumedActivity=ActivityRecord{a u0 dev.target/.Main}');};
  await assert.rejects(new DeviceSession('fixture',android).ui({action:'tap',x:10,y:20},{expectedPackage:'dev.target'}),/Foreground mismatch/);
  assert.equal(calls.some(command=>command.startsWith('input ')),false);
});

test('guarded UI catches a foreground change while resolving a selector',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-foreground-'));
  const previous=config.artifactsDir;config.artifactsDir=dir;
  const android=new Android();let focusReads=0,inputs=0;
  android.helper.guard=async()=>ready();android.adb.args=async()=>result();
  android.adb.shell=async(_serial,command)=>{
    if(command==='dumpsys window displays')return result(`mCurrentFocus=Window{a u0 ${++focusReads===1?'dev.target':'dev.other'}/.Main}`);
    if(command.startsWith('cat '))return result('<hierarchy><node text="save" enabled="true" bounds="[0,0][100,100]"/></hierarchy>');
    if(command.startsWith('input '))inputs++;
    return result();
  };
  try {
    await assert.rejects(new DeviceSession('fixture',android).ui({action:'tap',selector:{text:'save'}},{expectedPackage:'dev.target'}),/Foreground mismatch/);
    assert.equal(inputs,0);
  } finally {config.artifactsDir=previous;await rm(dir,{recursive:true,force:true});}
});

test('scroll-to finds offscreen elements within a bounded number of swipes',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-scroll-'));
  const previous=config.artifactsDir;config.artifactsDir=dir;
  const android=new Android();let swipes=0;
  android.helper.guard=async()=>ready();android.adb.args=async()=>result();
  android.adb.shell=async(_serial,command)=>{
    if(command==='wm size')return result('Physical size: 1440x3200\nOverride size: 1080x2400');
    if(command.startsWith('input swipe')){swipes++;return result();}
    if(command.startsWith('cat '))return result('<hierarchy><node text="'+(swipes>0?'target':'loading')+'" bounds="[20,100][200,200]"/></hierarchy>');
    return result();
  };
  try {
    const value:any=await new DeviceSession('fixture',android).ui({action:'scroll_to',selector:{text:'target'},direction:'down',maxSwipes:2});
    assert.equal(value.matched.text,'target');assert.equal(swipes,1);
    await assert.rejects(new DeviceSession('fixture',android).ui({action:'scroll_to',selector:{text:'missing'},direction:'up',maxSwipes:1}),/UI node not found/);
    assert.equal(swipes,2);
  } finally {config.artifactsDir=previous;await rm(dir,{recursive:true,force:true});}
});
