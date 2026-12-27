import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,type SpawnOptions} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Mirrors} from '../src/mirror.js';
import {config} from '../src/config.js';
import {run} from '../src/process.js';

test('owned mirror lifecycle preserves arguments and logs and stops without a device connection',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-mirror-'));
  const previous=config.artifactsDir;config.artifactsDir=dir;
  const calls:{file:string;args:string[];options:SpawnOptions}[]=[];
  const fakeSpawn=((file:string,args:string[],options:SpawnOptions)=>{
    calls.push({file,args,options});
    return spawn(process.execPath,['-e',"console.log('fixture mirror started');setInterval(()=>{},1000)"],options);
  }) as typeof spawn;
  const mirrors=new Mirrors(fakeSpawn);
  try {
    assert.throws(()=>mirrors.resolveSerial(),/No mirror/);
    const started:any=await mirrors.start('offline-capable',{record:true,control:false});
    assert.equal(started.running,true);
    assert.equal(mirrors.resolveSerial(),'offline-capable');
    assert.equal(calls[0]!.options.env?.ADB,config.adb);
    assert.ok(calls[0]!.args.includes('--no-audio'));
    assert.ok(calls[0]!.args.includes('--no-control'));
    assert.equal(calls[0]!.args[calls[0]!.args.indexOf('--record')+1],started.recordPath);
    assert.match(await readFile(started.logPath,'utf8'),/fixture mirror started/);
    assert.equal((await mirrors.start('offline-capable',{}) as any).pid,started.pid);
    assert.equal(calls.length,1);
    await mirrors.start('second-device',{});
    assert.throws(()=>mirrors.resolveSerial(),/Multiple mirrors/);
    const stopped:any=await mirrors.stop('offline-capable');assert.equal(stopped.running,false);
    assert.equal(mirrors.resolveSerial(),'second-device');
    await mirrors.close();assert.equal((mirrors.status('second-device') as any).running,false);
  } finally {await mirrors.close();config.artifactsDir=previous;await rm(dir,{recursive:true,force:true});}
});

test('mirror startup failures are reported without leaving a running owned process',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-mirror-failure-'));
  const previous=config.artifactsDir;config.artifactsDir=dir;
  const fakeSpawn=((file:string,args:string[],options:SpawnOptions)=>spawn(process.execPath,['-e','process.exit(7)'],options)) as typeof spawn;
  const mirrors=new Mirrors(fakeSpawn);
  try {
    await assert.rejects(mirrors.start('failed-device',{}),/scrcpy exited 7/);
    assert.equal((mirrors.status('failed-device') as any).running,false);
  } finally {await mirrors.close();config.artifactsDir=previous;await rm(dir,{recursive:true,force:true});}
});

test('a missing scrcpy executable is a handled tool error instead of an uncaught process error',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-missing-mirror-'));
  try {
    const code=`import {Mirrors} from './src/mirror.ts';import {config} from './src/config.ts';config.scrcpy=${JSON.stringify(path.join(dir,'missing-scrcpy.exe'))};config.artifactsDir=${JSON.stringify(dir)};const mirrors=new Mirrors();try{await mirrors.start('fixture',{});process.exitCode=2;}catch(error){console.log('handled '+error.message);}finally{await mirrors.close();}`;
    const output=await run(process.execPath,['--import','tsx','--input-type=module','-e',code],{timeoutMs:10000,allowFailure:true});
    assert.equal(output.exitCode,0,output.stderr);
    assert.match(output.stdout.toString(),/handled Cannot start scrcpy/);
  } finally {await rm(dir,{recursive:true,force:true});}
});
