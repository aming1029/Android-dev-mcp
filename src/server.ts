#!/usr/bin/env node
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z,type ZodRawShape} from 'zod';
import {readFile,writeFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {Android} from './android.js';
import {Wireless,wirelessSchema} from './wireless.js';
import {config} from './config.js';
import {Mirrors} from './mirror.js';
import {buildProject,readJson} from './build.js';
import {runRegression} from './regression.js';
import {serial,packageName,privilege,uiAction,uiGuard,regressionSchema} from './schema.js';
import {collectDiagnostics} from './doctor.js';
import {Jobs} from './jobs.js';
import {captureTrace,compareStartupReports,profileStartup} from './profiling.js';
import {inspectDebugApp} from './debug.js';

const android=new Android(), mirrors=new Mirrors(), jobs=new Jobs(path.join(config.artifactsDir,'jobs'));
const wireless=new Wireless(android.locks);
const server=new McpServer({name:'android-dev-mcp',version:'0.1.0'},{instructions:'Use android_devices to discover targets. Specify serial when multiple devices are online. First use installs the companion APK. Prefer UI selectors and compact trees. Screenshot image coordinates may be scaled, use coordinateScale and crop offsets. Use android_lease for sequences spanning tool calls. Phone-side pause blocks operations. Root and Shizuku require authorization on the phone. Build and regression may take several minutes.'});
const text=(value:unknown)=>({type:'text' as const,text:JSON.stringify(value,null,2)});
function tool<T extends ZodRawShape>(name:string,description:string,schema:T,action:(args:z.infer<z.ZodObject<T>>)=>Promise<any>,readOnly=false):void {
  server.registerTool<ZodRawShape,ZodRawShape>(name,{description,inputSchema:schema,annotations:{readOnlyHint:readOnly,destructiveHint:['android_shell','android_app','android_files'].includes(name),openWorldHint:false}},async(args)=>{
    try {
      const value=await action(args as z.infer<z.ZodObject<T>>);
      if(value?.image) {
        const {image,...info}=value;
        return {content:[text(info),{type:'image' as const,data:image.data,mimeType:image.mimeType}]};
      }
      return {content:[text(value)],...(name!=='android_mirror' && value?.exitCode!==undefined && value.exitCode!==0 || value?.passed===false || value?.success===false ? {isError:true}:{})};
    } catch(e){return {isError:true,content:[text({error:e instanceof Error?e.message:String(e)})]};}
  });
}

tool('android_devices','List connected Android devices and their authorization state. Does not install the helper.',{},()=>android.adb.devices(),true);

tool('android_doctor','Diagnose host Node, ADB, scrcpy, companion APK and device visibility. Optionally check a project Gradle wrapper without executing it. Never installs or operates a device. ADB queries may start its local server.',{projectDir:z.string().min(1).optional()},a=>collectDiagnostics(android.adb,a.projectDir),true);
tool('android_setup','Install or update the companion on the selected device, start the bridge and report permissions. showApp opens the authorization page. Explicit restartHelper stops and restarts only the companion, retaining data and authorization.',{serial,showApp:z.boolean().default(false),restartHelper:z.boolean().default(false)},a=>android.setup(a.serial,a.showApp,a.restartHelper));
tool('android_status','Read device, display, foreground app and companion authorization status.',{serial},a=>android.use(a.serial,'status',d=>d.status()));
tool('android_connect','Manage ADB wireless pairing, connections, USB mode and scoped port forwards. Pairing requires the code displayed in Android wireless debugging.',{
  action:z.enum(['connect','pair','disconnect','discover','tcpip','usb','forward','reverse','remove_forward','remove_reverse']),
  serial, address:z.string().regex(/^[a-zA-Z0-9.:[\]_-]+:\d{1,5}$/).optional(),pairingCode:z.string().regex(/^\d{6}$/).optional(),port:z.number().int().min(1).max(65535).optional(),localPort:z.number().int().min(1).max(65535).optional(),remotePort:z.number().int().min(1).max(65535).optional(),
},async a=>{
  if(a.action==='discover')return (await android.adb.command(['mdns','services'])).stdout.toString();
  if(['connect','pair','disconnect'].includes(a.action)) {
    if(!a.address)throw new Error('address host:port is required');
    if(a.action==='pair' && !a.pairingCode)throw new Error('pairingCode is required');
    const args=a.action==='pair'?['pair',a.address,a.pairingCode!]:[a.action,a.address];
    const r=await android.adb.command(args,{timeoutMs:30000});
    const output=r.stdout.toString()+r.stderr;
    if(/failed|cannot|unable|error/i.test(output))throw new Error(output);
    return {output};
  }
  return android.use(a.serial,'connect',async d=>{
    let args:string[];
    if(a.action==='usb')args=['usb'];
    else if(a.action==='tcpip')args=['tcpip',String(a.port ?? 5555)];
    else {
      if(!a.localPort)throw new Error('localPort is required');
      const reverse=a.action==='reverse'||a.action==='remove_reverse';
      const remove=a.action.startsWith('remove_');
      if(!remove && !a.remotePort)throw new Error('remotePort is required');
      args=[reverse?'reverse':'forward',...(remove?['--remove',`tcp:${a.localPort}`]:[`tcp:${a.localPort}`,`tcp:${a.remotePort}`])];
    }
    return (await android.adb.on(d.serial,args)).stdout.toString();
  });
});
tool('android_wireless','Direct LAN companion connection without ADB. Enable LAN in the APK and use its address and token. status reads device and permission state. screenshot needs active system screen sharing. UI defaults to accessibility, then authorized Shizuku or Root. tree needs accessibility. Accessibility text replaces focused field contents. Coordinates are full display pixels, convert scaled screenshots using coordinateScaleX/Y. viewer_start returns a local browser console for continuous screenshots and mouse control. viewer_stop works with the phone offline. Shell needs authorized Shizuku or Root. Mutations are never automatically replayed.',wirelessSchema,a=>wireless.run(a));
tool('android_lease','Reserve a device for this MCP process across multiple calls. Leases expire after the requested TTL or the owner process exits.',{serial,action:z.enum(['acquire','release','status']),seconds:z.number().int().min(10).max(3600).default(300)},async a=>{
  const target=a.action==='acquire'?(await android.adb.select(a.serial)).serial:(a.serial || config.serial || (await android.adb.select()).serial);
  return android.locks.lease(target,a.action,a.seconds);
});
tool('android_screen','Read compact UI tree and/or a PNG screenshot. Saved PNG keeps full resolution. Returned image may be scaled. Convert image coordinates using coordinateScale and crop offsets.',{serial,view:z.enum(['tree','screenshot','both']).default('tree'),maxWidth:z.number().int().min(240).max(2160).default(720),maxNodes:z.number().int().min(1).max(2000).default(300),crop:z.object({left:z.number().int().nonnegative(),top:z.number().int().nonnegative(),width:z.number().int().positive(),height:z.number().int().positive()}).optional()},a=>android.use(a.serial,'screen',async d=>{
  const result:any={serial:d.serial};
  if(a.view!=='screenshot') {const tree=await d.tree();result.nodes=tree.nodes.slice(0,a.maxNodes);result.totalNodes=tree.nodes.length;result.truncated=tree.nodes.length>a.maxNodes;result.xmlPath=tree.xmlPath;}
  if(a.view!=='tree') {const {data,mimeType,...shot}=await d.screenshot(a.maxWidth,a.crop);result.screenshot=shot;result.image={data,mimeType};}
  return result;
}));
tool('android_observe','Read screenshot, UI tree and focused window together. Returns an observationId only when foreground focus remained stable during collection. Sequential captures are not atomic.',{serial,screenshot:z.boolean().default(true),maxWidth:z.number().int().min(240).max(2160).default(720),maxNodes:z.number().int().min(1).max(2000).default(300)},a=>android.use(a.serial,'observe',d=>d.observe(a)));
tool('android_ui','Operate UI with optional expectedPackage, observationId and post-action verify guards. A failed or uncertain mutation is never replayed. Text input restores the original IME.',{serial,input:uiAction,guard:uiGuard.optional()},a=>android.use(a.serial,'ui',d=>d.ui(a.input,a.guard)));
tool('android_batch','Run UI actions as a guarded regression under one device lock. Stops on first failure and saves independent failure evidence. Checkpoint actions include wait_for, assert and assert_foreground.',{serial,packageName,steps:regressionSchema.shape.steps},async a=>{
  const target=await android.adb.select(a.serial);
  return runRegression(android,regressionSchema.parse({name:'batch',packageName:a.packageName,serials:[target.serial],steps:a.steps}));
});
tool('android_app','Install APK, launch, stop, restart, inspect, uninstall or clear app data. launch reports Android am start -W timing. clear_data erases app data.',{serial,action:z.enum(['install','launch','stop','restart','info','uninstall','clear_data']),packageName:packageName.optional(),apkPath:z.string().optional(),activity:z.string().optional()},a=>android.use(a.serial,'app',d=>d.app(a.action,a)));
tool('android_logs','Collect bounded logcat and save a log file. An exited app has no PID filter, scope reports this so crash context is retained.',{serial,packageName:packageName.optional(),buffer:z.enum(['main','system','crash','all']).default('crash'),lines:z.number().int().min(1).max(3000).default(300)},a=>android.use(a.serial,'logs',d=>d.logs(a.packageName,a.buffer,a.lines)));
tool('android_shell','Execute an Android shell command. auto retries permission-denied commands through authorized Shizuku then root. Explicit mode avoids automatic retries. Phone authorization is required.',{serial,command:z.string().min(1).max(100000),mode:privilege,timeoutMs:z.number().int().min(100).max(60000).default(30000)},a=>android.use(a.serial,'shell',d=>d.shell(a.command,a.mode,a.timeoutMs)));
tool('android_files','Push a local file to Android or pull an Android file. Existing local pull destinations are rejected.',{serial,direction:z.enum(['push','pull']),localPath:z.string(),remotePath:z.string()},a=>android.use(a.serial,'files',async d=>{
  const local=path.resolve(a.localPath);
  if(a.direction==='pull') {try {await stat(local);throw new Error('Local destination exists. Use a new path.');}catch(e:any){if(e.code!=='ENOENT')throw e;}}
  else if(!(await stat(local)).isFile())throw new Error('Push requires a regular file');
  const args=a.direction==='push'?['push',local,a.remotePath]:['pull',a.remotePath,local];
  const r=await android.adb.on(d.serial,args,{timeoutMs:120000});return {localPath:local,remotePath:a.remotePath,output:r.stdout.toString()+r.stderr};
}));
tool('android_build','Run the project Gradle wrapper, save logs and APK hashes. background=true returns a persistent job ID for progress and cancellation.',{projectDir:z.string(),tasks:z.array(z.string()).min(1).max(12).default(['assembleDebug']),timeoutMs:z.number().int().min(1000).max(1200000).default(600000),background:z.boolean().default(false)},a=>a.background?jobs.start('build',context=>buildProject(a.projectDir,a.tasks,a.timeoutMs,context)):buildProject(a.projectDir,a.tasks,a.timeoutMs));
tool('android_deploy','Build an Android project and deploy the explicitly selected APK to specified devices. If exactly one APK is produced, it may be selected automatically.',{projectDir:z.string(),tasks:z.array(z.string()).min(1).max(12).default(['assembleDebug']),apkPath:z.string().optional(),serials:z.array(z.string().min(1)).min(1).max(20).optional(),packageName:packageName.optional(),activity:z.string().optional(),launch:z.boolean().default(true),timeoutMs:z.number().int().min(1000).max(1200000).default(600000)},async a=>{
  if(a.launch && !a.packageName)throw new Error('packageName is required when launch=true');
  const build:any=await buildProject(a.projectDir,a.tasks,a.timeoutMs);
  if(!build.success)return build;
  const apk=a.apkPath?path.resolve(a.projectDir,a.apkPath):build.apks.length===1?build.apks[0]:undefined;
  if(!apk)throw new Error(`Choose apkPath. Build candidates: ${JSON.stringify(build.apks)}. Log: ${build.logPath}`);
  const serials=a.serials ?? [(await android.adb.select()).serial];
  const devices=[];
  for(const selected of serials) {
    try {devices.push(await android.use(selected,'deploy',async d=>({serial:d.serial,success:true,install:await d.app('install',{apkPath:apk}),...(a.launch?{launch:await d.app('launch',{packageName:a.packageName,activity:a.activity})}:{})})));}
    catch(e){devices.push({serial:selected,success:false,error:String(e)});}
  }
  return {success:devices.every(d=>d.success),build,devices};
});
tool('android_performance','Sample application PSS and Android cpuinfo, record frame and jank counters with raw gfxinfo. Unavailable values stay null. CPU is a rolling interval and FPS is not inferred.',{serial,packageName,durationMs:z.number().int().min(0).max(60000).default(3000),intervalMs:z.number().int().min(500).max(10000).default(1000)},a=>android.use(a.serial,'performance',d=>d.performance(a.packageName,a.durationMs,a.intervalMs)));
tool('android_startup_profile','Measure cold or resumed app launch with am start -W. Saves raw output and JSON statistics including p50 and p90. forceStop does not clear app data.',{serial,packageName,activity:z.string().optional(),iterations:z.number().int().min(1).max(30).default(5),warmup:z.number().int().min(0).max(5).default(1),forceStop:z.boolean().default(true),settleMs:z.number().int().min(0).max(10000).default(500),timeoutMs:z.number().int().min(1000).max(120000).default(30000),background:z.boolean().default(false)},a=>a.background?jobs.start('startup-profile',context=>android.use(a.serial,'startup-profile',d=>profileStartup(d,a,context))):android.use(a.serial,'startup-profile',d=>profileStartup(d,a)));
tool('android_startup_compare','Compare two successful startup JSON reports. Requires matching device, app, OS build and sampling conditions. Reads only the specified local report files.',{baselinePath:z.string().min(1),currentPath:z.string().min(1),maxRegressionPercent:z.number().finite().min(0).max(10000).default(10),minRegressionMs:z.number().finite().min(0).max(60000).default(10)},a=>compareStartupReports(path.resolve(a.baselinePath),path.resolve(a.currentPath),a));
tool('android_trace','Capture a bounded raw Perfetto system trace. Optional launch starts tracing before launching the selected app. Unsupported devices fail before capture.',{serial,packageName,durationMs:z.number().int().min(1000).max(60000).default(10000),bufferMb:z.number().int().min(1).max(64).default(16),launch:z.boolean().default(false),activity:z.string().optional(),forceStop:z.boolean().default(true)},a=>android.use(a.serial,'trace',d=>captureTrace(android.adb,d,a)));
tool('android_debug_read','Read app-owned diagnostic state from the opt-in Android Debug SDK. Only debuggable apps with the SDK started are supported. Reads snapshot, bounded events or SDK status through an authenticated local socket.',{serial,packageName,view:z.enum(['snapshot','events','status']).default('snapshot'),timeoutMs:z.number().int().min(50).max(30000).default(5000)},a=>android.use(a.serial,'debug-read',d=>inspectDebugApp(android.adb,d.serial,a.packageName,a)));
tool('android_test','Run guarded regression with session evidence across up to four devices. background=true returns a persistent job ID. Relative files resolve against the spec file directory.',{spec:regressionSchema.optional(),specPath:z.string().optional(),background:z.boolean().default(false)},async a=>{
  if(Boolean(a.spec)===Boolean(a.specPath))throw new Error('Provide exactly one of spec or specPath');
  const spec=a.spec || regressionSchema.parse(await readJson(a.specPath!));
  const baseDir=a.specPath?path.dirname(path.resolve(a.specPath)):process.cwd();
  return a.background?jobs.start('regression',context=>runRegression(android,spec,baseDir,context)):runRegression(android,spec,baseDir);
});
tool('android_job','List jobs, query persisted progress/results, or cancel a job owned by this MCP process. Cancellation waits for the current operation to settle and never replays it. Server restart preserves reports but does not resume work.',{action:z.enum(['list','status','cancel']),jobId:z.string().optional()},a=>{
  if(a.action==='list')return jobs.list();
  if(!a.jobId)throw new Error('jobId is required');
  return a.action==='cancel'?jobs.cancel(a.jobId):jobs.get(a.jobId);
});
tool('android_mirror','Start, inspect or stop an independent scrcpy window owned by this MCP. Optional MKV recording and manual mouse/keyboard control.',{serial,action:z.enum(['start','status','stop']).default('start'),maxSize:z.number().int().min(240).max(4096).default(1280),bitRate:z.string().regex(/^\d+[KM]?$/).default('8M'),audio:z.boolean().default(false),record:z.boolean().default(false),control:z.boolean().default(true)},async a=>{
  if(a.action!=='start') {
    const target=mirrors.resolveSerial(a.serial || config.serial);
    return a.action==='status'?mirrors.status(target):mirrors.stop(target);
  }
  const d=await android.adb.select(a.serial);
  return android.use(d.serial,'mirror',()=>mirrors.start(d.serial,a));
});

server.registerPrompt('android_development_loop',{description:'Build, deploy, inspect and validate an Android application',argsSchema:{projectDir:z.string(),packageName:z.string(),serial:z.string().optional()}},a=>({messages:[{role:'user',content:{type:'text',text:`Work on Android project ${a.projectDir}, package ${a.packageName}, device ${a.serial || 'select with android_devices'}. Inspect existing project instructions. Use android_build or android_deploy, acquire a device lease for multi-call UI sequences, launch the app and read its UI tree. Use screenshots for layout checks, exercise requested flows, inspect crash logs and sample performance as needed. Fix project code and repeat the build/deploy/verify loop. Save evidence paths and release the device lease when finished.`}}]}));

let closing=false;
async function shutdown():Promise<void> {
  if(closing)return;closing=true;
  await jobs.close().catch(()=>{});
  await Promise.allSettled([mirrors.close(),wireless.close(),android.helper.close()]);await server.close();
}
const transport=new StdioServerTransport();
transport.onclose=()=>{void shutdown();};
process.on('SIGINT',()=>void shutdown());
process.on('SIGTERM',()=>void shutdown());
process.stdin.on('end',()=>void shutdown());
await server.connect(transport);
// SDK installs its own transport close callback. Keep cleanup on server close too.
server.server.onclose=()=>{void shutdown();};
void android.bootstrap().catch(e=>console.error(`[android-dev-mcp] Auto setup: ${e instanceof Error?e.message:String(e)}`));
