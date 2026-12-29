import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Adb} from '../src/adb.js';
import {Helper} from '../src/helper.js';
import {config} from '../src/config.js';
import type {CommandResult} from '../src/process.js';
const result=(text:string):CommandResult=>({stdout:Buffer.from(text),stderr:'',exitCode:0,durationMs:0});

test('first use installs only the selected device and cached protocol changes are rejected',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-lifecycle-'));
  const previous={stateDir:config.stateDir,helperApk:config.helperApk};
  config.stateDir=dir;config.helperApk=path.join(dir,'helper.apk');await writeFile(config.helperApk,'fixture APK');
  let token='',version=config.helperVersion,installed=false,installs=0,statusRequests=0,removals=0,stops=0;
  let paused:boolean|string=false;
  const touched=new Set<string>();
  const gateway=createServer(socket=>{
    let input='';socket.setEncoding('utf8');socket.on('data',chunk=>{
      input+=chunk;if(!input.includes('\n'))return;
      const request=JSON.parse(input);statusRequests++;
      socket.end(JSON.stringify(request.token===token?{ok:true,result:{version,paused,rootAuthorized:false,shizukuAvailable:false,shizukuGranted:false,shizukuUid:-1,events:[],lastRequestAt:0}}:{ok:false,error:'Unauthorized'})+'\n');
    });
  });
  await new Promise<void>(r=>gateway.listen(0,'127.0.0.1',r));
  const address=gateway.address();if(!address||typeof address==='string')throw new Error('Missing port');
  const gatewayPort=address.port;
  class DeviceIo extends Adb {
    override async args(serial:string,args:string[]):Promise<CommandResult> {
      touched.add(serial);
      if(args[0]==='dumpsys')return result(`versionCode=${installed?config.helperVersionCode:0}`);
      if(args[0]==='am'&&args[1]==='force-stop')stops++;
      const at=args.indexOf('token');if(at>=0)token=args[at+1]!;
      return result('');
    }
    override async on(serial:string,args:string[]):Promise<CommandResult> {
      touched.add(serial);
      if(args[0]==='install'){installs++;installed=true;}
      if(args[0]==='forward'&&args[1]==='--remove')removals++;
      return result(args[0]==='forward'&&args[1]==='tcp:0'?String(gatewayPort):'Success');
    }
  }
  const helper=new Helper(new DeviceIo());
  try {
    assert.equal((await helper.ensure('selected-device')).version,config.helperVersion);
    assert.equal((await helper.ensure('selected-device')).paused,false);
    assert.equal(installs,1);assert.deepEqual([...touched],['selected-device']);
    version=99;
    await assert.rejects(helper.ensure('selected-device'),/protocol|version/i);
    assert.equal(statusRequests,3);assert.equal(removals,1);
    await assert.rejects(helper.ensure('selected-device'),/protocol|version/i);
    assert.equal(statusRequests,4);assert.equal(removals,2);assert.equal(installs,1);
    version=config.helperVersion;paused='false';
    await assert.rejects(helper.ensure('selected-device'),/protocol/i);
    assert.equal(statusRequests,5);assert.equal(removals,3);
    assert.equal(stops,0,'Connection failures must not silently stop the companion');
    paused=false;
    const restarted=await helper.restart('selected-device');
    assert.equal(restarted.version,config.helperVersion);assert.equal(stops,1);assert.equal(installs,1);
  } finally {await helper.close();await new Promise<void>(r=>gateway.close(()=>r()));Object.assign(config,previous);await rm(dir,{recursive:true,force:true});}
});

test('helper installation compares Android versionCode independently from the wire protocol',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-upgrade-'));
  const previous={stateDir:config.stateDir,helperApk:config.helperApk};
  config.stateDir=dir;config.helperApk=path.join(dir,'helper.apk');
  await writeFile(config.helperApk,'fixture APK');
  assert.notEqual(config.helperVersionCode,config.helperVersion);
  try {
    for(const installedVersion of [config.helperVersionCode-1,config.helperVersionCode+1]) {
      let installs=0;
      class VersionIo extends Adb {
        override async args(_serial:string,args:string[]):Promise<CommandResult> {
          assert.equal(args[0],'dumpsys');return result(`versionCode=${installedVersion}`);
        }
        override async on(_serial:string,args:string[]):Promise<CommandResult> {
          assert.equal(args[0],'install');installs++;throw new Error('INSTALL_REQUIRED');
        }
      }
      const helper=new Helper(new VersionIo());
      try {
        await assert.rejects(helper.ensure('upgrade-device'),installedVersion<config.helperVersionCode?/INSTALL_REQUIRED/:/newer than this MCP/);
        assert.equal(installs,installedVersion<config.helperVersionCode?1:0);
      } finally {await helper.close();}
    }
  } finally {Object.assign(config,previous);await rm(dir,{recursive:true,force:true});}
});

test('device selection never reconnects an unauthorized target or a USB serial',async()=>{
  for(const [target,state] of [['192.168.1.9:37123','unauthorized'],['usb-serial','offline'],['missing-usb','']] as const) {
    const calls:string[][]=[];
    class StrictIo extends Adb {
      override async command(args:string[]):Promise<CommandResult> {
        calls.push(args);return result('List of devices attached\n'+(state?`${target} ${state}\n`:''));
      }
    }
    await assert.rejects(new StrictIo().select(target));
    assert.deepEqual(calls,[['devices','-l']]);
  }
});

test('wireless device reconnect retries its explicit address without restarting the ADB server',async()=>{
  let connected=false;const calls:string[][]=[];
  class WirelessIo extends Adb {
    override async command(args:string[]):Promise<CommandResult> {
      calls.push(args);
      if(args[0]==='connect'){connected=true;return result('connected');}
      return result('List of devices attached\n'+(connected?'192.168.1.9:37123 device model:Test\n':''));
    }
  }
  const io=new WirelessIo();
  assert.equal((await io.select('192.168.1.9:37123')).serial,'192.168.1.9:37123');
  assert.deepEqual(calls,[['devices','-l'],['connect','192.168.1.9:37123'],['devices','-l']]);
});
