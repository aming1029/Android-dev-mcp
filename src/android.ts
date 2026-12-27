import {mkdir,writeFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import sharp from 'sharp';
import {Adb} from './adb.js';
import {config} from './config.js';
import {Helper} from './helper.js';
import {DeviceLocks} from './locks.js';
import {findNode,parseUi,parseMemory,parseGfx,shellQuote,UiNodeNotFoundError,type Selector} from './core.js';
import {privilegedShell,type PrivilegeMode,type ShellResult} from './privilege.js';

export function packageId(value:string):string {
  if(!/^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)+$/.test(value))throw new Error('Invalid Android package name');
  return value;
}
export type UiAction =
  | {action:'tap'|'long_press';x?:number;y?:number;selector?:Selector;durationMs?:number}
  | {action:'swipe';x:number;y:number;endX:number;endY:number;durationMs?:number}
  | {action:'key';key:string}
  | {action:'text';text:string}
  | {action:'wait_for'|'assert';selector:Selector;timeoutMs?:number};
export class Android {
  readonly adb=new Adb();
  readonly helper=new Helper(this.adb);
  readonly locks=new DeviceLocks(path.join(config.stateDir,'locks'));
  async use<T>(serial:string|undefined,name:string,action:(device:DeviceSession)=>Promise<T>):Promise<T> {
    const selected=await this.adb.select(serial);
    return this.locks.withLock(selected.serial,async()=>{
      await this.helper.guard(selected.serial);
      const session=new DeviceSession(selected.serial,this);
      const started=Date.now();
      try {
        const value=await action(session);
        await this.helper.call(selected.serial,{action:'event',message:name}).catch(()=>{});
        return value;
      } finally {
        // Do not log arguments such as text, pairing codes, shell commands or tokens.
        try {
          await mkdir(config.artifactsDir,{recursive:true});
          const {appendFile}=await import('node:fs/promises');
          await appendFile(path.join(config.artifactsDir,'operations.jsonl'),JSON.stringify({at:new Date().toISOString(),serial:selected.serial,operation:name,durationMs:Date.now()-started})+'\n');
        } catch {console.error('[android-dev-mcp] Operation audit could not be saved. Check the artifacts directory.');}
      }
    });
  }
  async setup(serial?:string,showApp=false,restartHelper=false):Promise<unknown> {
    const device=await this.adb.select(serial);
    return this.locks.withLock(device.serial,async()=>{
      const helper=await (restartHelper?this.helper.restart(device.serial):this.helper.ensure(device.serial));
      if(showApp)await this.adb.args(device.serial,['am','start','-n',`${config.helperPackage}/.MainActivity`]);
      return {device,helper};
    });
  }
  async bootstrap():Promise<void> {
    if(!config.autoSetup)return;
    const devices=await this.adb.devices();
    const online=devices.filter(d=>d.state==='device');
    if(config.serial || online.length===1)await this.setup(config.serial);
    else console.error(`[android-dev-mcp] ${online.length} online devices. Select a serial to install/start helper.`);
  }
}

export class DeviceSession {
  constructor(readonly serial:string,private android:Android) {}
  async artifact(extension:string,label='capture'):Promise<string> {
    const dir=path.join(config.artifactsDir,this.serial.replace(/[^a-zA-Z0-9_.-]/g,'_'));
    await mkdir(dir,{recursive:true});
    return path.join(dir,`${new Date().toISOString().replace(/[:.]/g,'-')}-${label.replace(/[^a-zA-Z0-9_-]/g,'_')}-${randomUUID().slice(0,6)}.${extension}`);
  }
  async shell(command:string,mode:PrivilegeMode='auto',timeoutMs=30000):Promise<ShellResult> {
    const access=await this.android.helper.guard(this.serial);
    return privilegedShell(mode,access,async selected=>{
      if(selected==='adb') {
        const r=await this.android.adb.shell(this.serial,command,{timeoutMs,allowFailure:true});
        return {stdout:r.stdout.toString('utf8'),stderr:r.stderr,exitCode:r.exitCode,mode:selected,durationMs:r.durationMs};
      }
      return this.android.helper.call(this.serial,{action:'shell',mode:selected,command,timeoutMs},timeoutMs+10000);
    });
  }
  async checked(command:string,mode:PrivilegeMode='auto',timeoutMs=30000):Promise<ShellResult> {
    const r=await this.shell(command,mode,timeoutMs);
    if(r.exitCode!==0 || r.timedOut)throw new Error(`Android command failed (${r.mode}, exit ${r.exitCode}): ${r.stderr}\n${r.stdout}`);
    return r;
  }
  async status():Promise<unknown> {
    const info=await this.checked('getprop ro.product.model; getprop ro.build.version.release; getprop ro.build.version.sdk; wm size; wm density');
    const activity=await this.shell('dumpsys activity activities');
    const foreground=activity.stdout.split(/\r?\n/).filter(line=>/topResumedActivity|mResumedActivity|ResumedActivity/.test(line)).map(line=>line.trim());
    return {serial:this.serial,deviceInfo:info.stdout,foreground,helper:await this.android.helper.ensure(this.serial)};
  }
  async tree():Promise<{serial:string;nodes:ReturnType<typeof parseUi>;xmlPath:string}> {
    await this.android.helper.guard(this.serial);
    const remote=`/data/local/tmp/android-mcp-${randomUUID()}.xml`;
    try {
      await this.checked(`uiautomator dump --compressed ${shellQuote(remote)}`,'adb',20000);
      const xml=(await this.checked(`cat ${shellQuote(remote)}`,'adb')).stdout;
      const nodes=parseUi(xml), xmlPath=await this.artifact('xml','ui');
      await writeFile(xmlPath,xml);
      return {serial:this.serial,nodes,xmlPath};
    } finally {await this.android.adb.args(this.serial,['rm','-f',remote],{allowFailure:true}).catch(()=>{});}
  }
  async screenshot(maxWidth=720,crop?:{left:number;top:number;width:number;height:number}):Promise<{serial:string;path:string;data:string;mimeType:'image/png';originalWidth:number;originalHeight:number;width:number;height:number;coordinateScale:number;crop?:typeof crop}> {
    await this.android.helper.guard(this.serial);
    const r=await this.android.adb.on(this.serial,['exec-out','screencap','-p'],{maxBytes:24*1024*1024});
    const meta=await sharp(r.stdout).metadata();
    if(!meta.width || !meta.height)throw new Error('Invalid Android screenshot');
    const file=await this.artifact('png');await writeFile(file,r.stdout);
    let image=sharp(r.stdout);
    if(crop)image=image.extract(crop);
    const {data,info}=await image.resize({width:maxWidth,withoutEnlargement:true}).png().toBuffer({resolveWithObject:true});
    return {serial:this.serial,path:file,data:data.toString('base64'),mimeType:'image/png',originalWidth:meta.width,originalHeight:meta.height,width:info.width,height:info.height,coordinateScale:(crop?.width ?? meta.width)/info.width,...(crop?{crop}:{})};
  }
  async ui(input:UiAction):Promise<unknown> {
    await this.android.helper.guard(this.serial);
    if(input.action==='wait_for' || input.action==='assert') {
      const deadline=Date.now()+(input.action==='assert'?0:(input.timeoutMs ?? 10000));
      for(;;) {
        try {return {matched:findNode((await this.tree()).nodes,input.selector)};}
        catch(e){if(!(e instanceof UiNodeNotFoundError) || Date.now()>=deadline)throw e;await delay(250);}
      }
    }
    if(input.action==='text')return this.inputText(input.text);
    if(input.action==='key') {
      if(!/^(?:KEYCODE_)?[A-Z0-9_]+$/.test(input.key))throw new Error('Use a KEYCODE name or numeric keycode');
      return this.checked(`input keyevent ${shellQuote(input.key)}`);
    }
    const x='x' in input ? input.x : undefined, y='y' in input ? input.y : undefined;
    let point={x,y};
    if('selector' in input && input.selector) {
      const node=findNode((await this.tree()).nodes,input.selector);
      if(!node.enabled)throw new Error('The selected UI node is disabled');
      point={x:Math.floor((node.bounds[0]+node.bounds[2])/2),y:Math.floor((node.bounds[1]+node.bounds[3])/2)};
    }
    const valid=(n:unknown)=>Number.isInteger(n) && Number(n)>=0;
    if(!valid(point.x)||!valid(point.y))throw new Error('Provide nonnegative integer x/y or a selector');
    if(input.action==='swipe') {
      if(!valid(input.endX)||!valid(input.endY))throw new Error('Invalid swipe endpoint');
      return this.checked(`input swipe ${point.x} ${point.y} ${input.endX} ${input.endY} ${input.durationMs ?? 300}`);
    }
    if(input.action==='tap' || input.action==='long_press')return this.checked(input.action==='tap' ? `input tap ${point.x} ${point.y}` : `input swipe ${point.x} ${point.y} ${point.x} ${point.y} ${input.durationMs ?? 700}`);
    throw new Error('Unsupported UI action');
  }
  private async inputText(text:string):Promise<unknown> {
    const ime=`${config.helperPackage}/.AgentInputMethod`;
    const previous=(await this.checked('settings get secure default_input_method','adb')).stdout.trim();
    if(!previous || previous==='null')throw new Error('Cannot determine the current input method for restoration');
    const enabled=(await this.checked('ime list -s','adb')).stdout.split(/\r?\n/).map(s=>s.trim());
    let enabledByUs=false;
    try {
      if(!enabled.includes(ime)) {await this.checked(`ime enable ${shellQuote(ime)}`,'adb');enabledByUs=true;}
      await this.checked(`ime set ${shellQuote(ime)}`,'adb');
      await delay(350);
      return await this.android.helper.call(this.serial,{action:'input',text});
    } finally {
      // Restoration is required even when the input field is absent or the RPC fails.
      try {await this.android.adb.args(this.serial,['ime','set',previous]);}
      finally {if(enabledByUs && previous!==ime)await this.android.adb.args(this.serial,['ime','disable',ime]);}
    }
  }
  async app(action:'install'|'launch'|'stop'|'restart'|'info'|'uninstall'|'clear_data',options:{packageName?:string;apkPath?:string;activity?:string}):Promise<unknown> {
    await this.android.helper.guard(this.serial);
    if(action==='install') {
      if(!options.apkPath)throw new Error('apkPath required');
      const apk=path.resolve(options.apkPath);if(!(await stat(apk)).isFile())throw new Error('apkPath must point to a regular APK file');
      const r=await this.android.adb.on(this.serial,['install','-r',apk],{timeoutMs:120000});
      return {serial:this.serial,apkPath:apk,output:r.stdout.toString(),durationMs:r.durationMs};
    }
    const pkg=packageId(options.packageName || '');
    if(action==='info')return this.checked(`dumpsys package ${shellQuote(pkg)}`);
    if(action==='uninstall')return this.android.adb.on(this.serial,['uninstall',pkg]).then(r=>({stdout:r.stdout.toString(),exitCode:r.exitCode}));
    if(action==='clear_data')return this.checked(`pm clear ${shellQuote(pkg)}`);
    if(action==='stop' || action==='restart')await this.checked(`am force-stop ${shellQuote(pkg)}`);
    if(action==='stop')return {serial:this.serial,stopped:pkg};
    let activity=options.activity;
    if(!activity) {
      const resolved=await this.checked(`cmd package resolve-activity --brief -c android.intent.category.LAUNCHER ${shellQuote(pkg)}`);
      activity=resolved.stdout.split(/\r?\n/).map(s=>s.trim()).find(s=>s.startsWith(pkg+'/'));
    }
    if(!activity || !activity.startsWith(pkg+'/'))throw new Error('No launcher activity found. Supply package/activity.');
    const launch=await this.checked(`am start -W -n ${shellQuote(activity)}`);
    if(/Error:|Exception|Status:\s*(?!ok)\S+/i.test(launch.stdout))throw new Error(launch.stdout);
    return {...launch,packageName:pkg,activity};
  }
  async logs(packageName?:string,buffer:'main'|'system'|'crash'|'all'='crash',lines=300):Promise<{path:string;output:string;pid?:string;scope:string}> {
    const args=['logcat','-d','-v','threadtime','-b',buffer,'-t',String(lines)];
    let pid:string|undefined;
    if(packageName) {
      packageId(packageName);
      const p=await this.shell(`pidof ${shellQuote(packageName)}`,'adb');
      pid=p.stdout.trim().split(/\s+/)[0] || undefined;
      if(pid)args.push(`--pid=${pid}`);
    }
    const output=(await this.android.adb.on(this.serial,args)).stdout.toString('utf8'), file=await this.artifact('log',buffer);
    await writeFile(file,output);
    return {path:file,output,...(pid?{pid}:{}),scope:pid?'running-process':packageName?'buffer-unfiltered-app-not-running':'buffer-unfiltered'};
  }
  async performance(packageName:string,durationMs=3000,intervalMs=1000):Promise<unknown> {
    packageId(packageName);
    const samples:unknown[]=[];
    const before=parseGfx((await this.checked(`dumpsys gfxinfo ${shellQuote(packageName)}`)).stdout);
    const started=Date.now();
    do {
      await this.android.helper.guard(this.serial);
      const memory=await this.shell(`dumpsys meminfo ${shellQuote(packageName)}`);
      const cpu=await this.shell('dumpsys cpuinfo');
      const escaped=packageName.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
      const match=cpu.stdout.match(new RegExp(`([\\d.]+)%\\s+\\d+/${escaped}(?:\\s|:)`));
      samples.push({at:new Date().toISOString(),...parseMemory(memory.stdout),cpuPercent:match?Number(match[1]):null,cpuSource:'dumpsys cpuinfo rolling interval',memoryMode:memory.mode,cpuMode:cpu.mode,...(memory.exitCode?{memoryError:memory.stderr || memory.stdout}:{}),...(cpu.exitCode?{cpuError:cpu.stderr || cpu.stdout}:{})});
      if(Date.now()-started>=durationMs)break;
      await delay(Math.min(intervalMs,Math.max(1,durationMs-(Date.now()-started))));
    } while(Date.now()-started<durationMs+intervalMs);
    const gfx=(await this.checked(`dumpsys gfxinfo ${shellQuote(packageName)}`)).stdout, after=parseGfx(gfx);
    const rendered=before.totalFrames!==null && after.totalFrames!==null && after.totalFrames>=before.totalFrames ? after.totalFrames-before.totalFrames : null;
    const janky=before.jankyFrames!==null && after.jankyFrames!==null && after.jankyFrames>=before.jankyFrames ? after.jankyFrames-before.jankyFrames : null;
    const report={serial:this.serial,packageName,elapsedMs:Date.now()-started,samples,frames:{before,after,renderedDuringSample:rendered,jankyDuringSample:janky},fps:null,notes:['CPU is the Android cpuinfo rolling interval, which may extend beyond this sampling window.','Frame counters may be unavailable for Vulkan, games or processes without HWUI rendering. FPS is not inferred.'],rawGfx:gfx};
    const file=await this.artifact('json','performance');await writeFile(file,JSON.stringify(report,null,2));
    const {rawGfx,...summary}=report;
    return {...summary,path:file};
  }
}
