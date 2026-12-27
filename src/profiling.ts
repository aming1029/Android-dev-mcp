import {readFile,writeFile,stat} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {shellQuote} from './core.js';
import {packageId,type DeviceSession} from './android.js';
import type {Adb} from './adb.js';
import type {RegressionOptions} from './regression.js';

export interface LaunchTiming {
  status:string|null; launchState:string|null; thisTimeMs:number|null; totalTimeMs:number|null; waitTimeMs:number|null;
  activity:string|null; reusedActivity:boolean;
}
export function parseLaunchTiming(output:string):LaunchTiming {
  const field=(name:string)=>output.match(new RegExp('^'+name+':\\s*([^\\r\\n]*)','m'))?.[1]?.trim() || null;
  const milliseconds=(name:string)=>{const value=field(name);return value!==null && /^\d+$/.test(value) && Number.isSafeInteger(Number(value))?Number(value):null;};
  return {status:field('Status'),launchState:field('LaunchState'),thisTimeMs:milliseconds('ThisTime'),totalTimeMs:milliseconds('TotalTime'),waitTimeMs:milliseconds('WaitTime'),activity:field('Activity'),reusedActivity:/Activity not started|brought to the front|delivered to currently running/i.test(output)};
}
export interface Distribution {count:number;min:number|null;max:number|null;mean:number|null;p50:number|null;p90:number|null;standardDeviation:number|null}
export function distribution(values:Array<number|null>):Distribution {
  const sorted=values.filter((n):n is number=>typeof n==='number' && Number.isFinite(n) && n>=0).sort((a,b)=>a-b);
  if(!sorted.length)return {count:0,min:null,max:null,mean:null,p50:null,p90:null,standardDeviation:null};
  const mean=sorted.reduce((sum,value)=>sum+value,0)/sorted.length;
  const percentile=(p:number)=>sorted[Math.max(0,Math.ceil(sorted.length*p)-1)]!;
  return {count:sorted.length,min:sorted[0]!,max:sorted.at(-1)!,mean,p50:percentile(.5),p90:percentile(.9),standardDeviation:Math.sqrt(sorted.reduce((sum,n)=>sum+(n-mean)**2,0)/sorted.length)};
}
export interface StartupOptions {packageName:string;activity?:string;iterations?:number;warmup?:number;forceStop?:boolean;settleMs?:number;timeoutMs?:number}
interface StartupSample extends LaunchTiming {index:number;at:string;durationMs:number;rawPath:string}
export interface StartupReport {
  schemaVersion:1;kind:'startup';serial:string;packageName:string;activity:string;at:string;startedAt:string;success:boolean;cancelled:boolean;
  conditions:{forceStop:boolean;settleMs:number;warmup:number;requestedIterations:number};
  device:{model:string;sdk:string;fingerprint:string};samples:StartupSample[];warmupCompleted:number;
  summary:{thisTimeMs:Distribution;totalTimeMs:Distribution;waitTimeMs:Distribution};notes:string[];error?:string;path:string;
}
function integer(value:number,min:number,max:number,label:string):number {
  if(!Number.isInteger(value)||value<min||value>max)throw new Error('Invalid '+label);
  return value;
}
async function resolveActivity(device:DeviceSession,pkg:string,activity?:string):Promise<string> {
  if(!activity) {
    const result=await device.checked('cmd package resolve-activity --brief -c android.intent.category.LAUNCHER '+shellQuote(pkg),'adb');
    activity=result.stdout.split(/\r?\n/).map(s=>s.trim()).find(s=>s.startsWith(pkg+'/'));
  }
  if(!activity || !new RegExp('^'+pkg.replace(/\./g,'\\.')+'/[A-Za-z0-9_.$]+$').test(activity))throw new Error('Supply a launcher component belonging to packageName');
  return activity;
}
export async function profileStartup(device:DeviceSession,input:StartupOptions,context:RegressionOptions={}):Promise<StartupReport> {
  const pkg=packageId(input.packageName);
  const iterations=integer(input.iterations ?? 5,1,30,'iterations'),warmup=integer(input.warmup ?? 1,0,5,'warmup');
  const settleMs=integer(input.settleMs ?? 500,0,10000,'settleMs'),timeoutMs=integer(input.timeoutMs ?? 30000,1000,120000,'timeoutMs');
  const forceStop=input.forceStop ?? true;
  context.signal?.throwIfAborted();
  const activity=await resolveActivity(device,pkg,input.activity),startedAt=new Date().toISOString();
  const metadata=(await device.checked('getprop ro.product.model; getprop ro.build.version.sdk; getprop ro.build.fingerprint','adb')).stdout.split(/\r?\n/);
  const samples:StartupSample[]=[];
  let warmupCompleted=0,error:string|undefined;
  try {
    for(let index=-warmup;index<iterations;index++) {
      context.signal?.throwIfAborted();
      await context.progress?.({phase:index<0?'warming-up':'sampling',index:Math.max(0,index),total:iterations});
      context.signal?.throwIfAborted();
      if(forceStop)await device.checked('am force-stop '+shellQuote(pkg),'adb');
      else await device.checked('input keyevent KEYCODE_HOME','adb');
      if(settleMs)await delay(settleMs,undefined,{signal:context.signal});
      context.signal?.throwIfAborted();
      const launchedAt=Date.now();
      const launch=await device.checked('am start -W -n '+shellQuote(activity),'adb',timeoutMs);
      const rawPath=await device.artifact('log',index<0?'startup-warmup':'startup-'+index);
      await writeFile(rawPath,launch.stdout+'\n'+launch.stderr);
      const parsed=parseLaunchTiming(launch.stdout);
      if(parsed.status!=='ok' || /(?:^|\n)(?:Error|Exception):/.test(launch.stdout))throw new Error('Launch failed. Inspect '+rawPath);
      if(forceStop && parsed.reusedActivity)throw new Error('Force-stopped launch unexpectedly reused an activity. Inspect '+rawPath);
      if(index<0)warmupCompleted++;
      else samples.push({...parsed,index,at:new Date().toISOString(),durationMs:launch.durationMs ?? Date.now()-launchedAt,rawPath});
    }
  } catch(e){error=e instanceof Error?e.message:String(e);}
  const path=await device.artifact('json','startup-profile');
  const report:StartupReport={schemaVersion:1,kind:'startup',serial:device.serial,packageName:pkg,activity,at:new Date().toISOString(),startedAt,
    success:!error && !context.signal?.aborted && samples.length===iterations,cancelled:context.signal?.aborted ?? false,
    conditions:{forceStop,settleMs,warmup,requestedIterations:iterations},device:{model:metadata[0] ?? '',sdk:metadata[1] ?? '',fingerprint:metadata[2] ?? ''},
    samples,warmupCompleted,summary:{thisTimeMs:distribution(samples.map(s=>s.thisTimeMs)),totalTimeMs:distribution(samples.map(s=>s.totalTimeMs)),waitTimeMs:distribution(samples.map(s=>s.waitTimeMs))},
    notes:['Times come from am start -W. Missing fields stay null. Percentiles use the nearest-rank method.','Force-stop ends the app process without clearing app data, kernel caches or compilation profiles.','Resume mode sends HOME before launching. The OS may still evict the process. LaunchState is preserved when reported.','Sampling changes app and foreground state. It does not reset application data or restore the previous foreground app.'],...(error?{error}:{}),path};
  await writeFile(path,JSON.stringify(report,null,2));
  return report;
}

function isStartupReport(value:unknown):value is StartupReport {
  if(value===null || typeof value!=='object' || Array.isArray(value))return false;
  const report=value as Record<string,unknown>,conditions=report.conditions,device=report.device;
  if(report.schemaVersion!==1 || report.kind!=='startup' || report.success!==true || report.cancelled!==false ||
      typeof report.serial!=='string' || !report.serial || typeof report.packageName!=='string' || !report.packageName ||
      typeof report.activity!=='string' || !report.activity || typeof report.at!=='string' || !Number.isFinite(Date.parse(report.at)) ||
      typeof report.startedAt!=='string' || !Number.isFinite(Date.parse(report.startedAt)) ||
      conditions===null || typeof conditions!=='object' || Array.isArray(conditions) ||
      device===null || typeof device!=='object' || Array.isArray(device) || !Array.isArray(report.samples) || !report.samples.length)return false;
  const c=conditions as Record<string,unknown>,d=device as Record<string,unknown>;
  if(typeof c.forceStop!=='boolean' || !Number.isInteger(c.settleMs) || Number(c.settleMs)<0 ||
      !Number.isInteger(c.warmup) || Number(c.warmup)<0 || Number(c.warmup)>5 ||
      !Number.isInteger(c.requestedIterations) || Number(c.requestedIterations)<1 || Number(c.requestedIterations)>30 ||
      report.samples.length!==c.requestedIterations || !Number.isInteger(report.warmupCompleted) || report.warmupCompleted!==c.warmup ||
      !['model','sdk','fingerprint'].every(key=>typeof d[key]==='string'))return false;
  return report.samples.every((sample,index)=>{
    if(sample===null || typeof sample!=='object' || Array.isArray(sample))return false;
    const item=sample as Record<string,unknown>;
    return item.index===index && typeof item.at==='string' && Number.isFinite(Date.parse(item.at)) &&
      typeof item.durationMs==='number' && Number.isFinite(item.durationMs) && item.durationMs>=0 &&
      typeof item.rawPath==='string' && ['status','launchState','activity'].every(key=>item[key]===null || typeof item[key]==='string') &&
      ['thisTimeMs','totalTimeMs','waitTimeMs'].every(key=>item[key]===null || typeof item[key]==='number' && Number.isSafeInteger(item[key]) && Number(item[key])>=0) &&
      typeof item.reusedActivity==='boolean';
  });
}

export async function compareStartupReports(baselinePath:string,currentPath:string,options:{maxRegressionPercent?:number;minRegressionMs?:number}={}):Promise<unknown> {
  const limit=options.maxRegressionPercent ?? 10,minimum=options.minRegressionMs ?? 10;
  if(!Number.isFinite(limit)||limit<0||!Number.isFinite(minimum)||minimum<0)throw new Error('Regression thresholds must be finite and nonnegative');
  const load=async(file:string):Promise<StartupReport>=>{
    const info=await stat(file);if(!info.isFile()||info.size>8*1024*1024)throw new Error('Startup report must be a regular JSON file under 8 MiB');
    const value=JSON.parse(await readFile(file,'utf8')) as unknown;
    if(!isStartupReport(value))throw new Error('Expected a successful startup profile with valid completed samples');
    return value;
  };
  const baseline=await load(baselinePath),current=await load(currentPath);
  for(const key of ['serial','packageName','activity'] as const)if(baseline[key]!==current[key])throw new Error('Cannot compare profiles with different '+key);
  for(const key of ['forceStop','settleMs','warmup','requestedIterations'] as const)if(baseline.conditions[key]!==current.conditions[key])throw new Error('Cannot compare profiles with different '+key);
  if(baseline.device.fingerprint!==current.device.fingerprint)throw new Error('Cannot compare profiles from different OS builds');
  const metrics=['thisTimeMs','totalTimeMs','waitTimeMs'] as const;
  const comparisons=metrics.map(metric=>{
    const before=distribution(baseline.samples.map(s=>s[metric])),after=distribution(current.samples.map(s=>s[metric]));
    const comparable=before.count===baseline.samples.length && after.count===current.samples.length;
    const deltaMs=comparable?after.p50!-before.p50!:null;
    const regressionPercent=comparable && before.p50!>0?100*deltaMs!/before.p50!:null;
    const regressed=comparable && deltaMs!>minimum && (before.p50===0 || regressionPercent!>limit);
    return {metric,comparable,baseline:before,current:after,deltaMs,regressionPercent,regressed};
  });
  const comparable=comparisons.some(c=>c.comparable);
  return {baselinePath,currentPath,comparable,passed:comparable && comparisons.every(c=>!c.regressed),thresholds:{maxRegressionPercent:limit,minRegressionMs:minimum},comparisons,notes:['Comparison uses p50 and requires both thresholds to be exceeded. Missing samples are not treated as zero.','Matching sampling settings do not eliminate thermal, compilation, cache or background workload differences.']};
}

export interface TraceOptions {packageName:string;durationMs?:number;bufferMb?:number;launch?:boolean;activity?:string;forceStop?:boolean}
export async function captureTrace(adb:Adb,device:DeviceSession,input:TraceOptions,context:RegressionOptions={}):Promise<unknown> {
  const pkg=packageId(input.packageName),durationMs=integer(input.durationMs ?? 10000,1000,60000,'durationMs'),bufferMb=integer(input.bufferMb ?? 16,1,64,'bufferMb');
  context.signal?.throwIfAborted();
  const help=await device.checked('perfetto --help','adb',10000);
  if(!(help.stdout+help.stderr).includes('--background'))throw new Error('This device lacks required Perfetto background capture support. No trace was started.');
  const activity=input.launch?await resolveActivity(device,pkg,input.activity):undefined;
  const session='android-mcp-'+randomUUID(),remote='/data/misc/perfetto-traces/'+session+'.perfetto-trace';
  const pidFile='/data/local/tmp/'+session+'.pid';
  const tracePath=await device.artifact('perfetto-trace','system-trace'),reportPath=await device.artifact('json','trace-report');
  const version=await device.checked('perfetto --version','adb');
  let started=false,completed=false,pulled=false,error:string|undefined;
  let pid:string|undefined;
  const cleanupErrors:string[]=[];
  let launch:LaunchTiming|undefined;
  const at=new Date().toISOString();
  const raw=async(command:string,timeoutMs=10000)=>adb.shell(device.serial,command,{timeoutMs,maxBytes:1024*1024,allowFailure:true});
  const processState=async():Promise<'owned'|'gone'>=>{
    if(!pid) {
      const file=await raw('cat '+shellQuote(pidFile));
      const candidate=file.stdout.toString('utf8').trim();
      if(file.exitCode!==0 || !/^[1-9]\d{0,9}$/.test(candidate))throw new Error('Cannot identify the bounded trace process');
      pid=candidate;
    }
    const processFile='/proc/'+pid+'/cmdline';
    const result=await raw('if [ -r '+shellQuote(processFile)+' ]; then tr '+shellQuote(String.fromCharCode(92)+'000')+' '+shellQuote(String.fromCharCode(92)+'n')+' < '+shellQuote(processFile)+'; elif [ -d '+shellQuote('/proc/'+pid)+' ]; then exit 3; fi');
    if(result.exitCode!==0)throw new Error('Cannot verify trace process ownership');
    const args=result.stdout.toString('utf8').split(/\r?\n/).filter(Boolean);
    if(args.length===0)return 'gone';
    if(!args.includes(remote) || !/(?:^|\/)perfetto$/.test(args[0]!))throw new Error('Trace PID no longer belongs to this capture');
    return 'owned';
  };
  try {
    if(activity && input.forceStop)await device.checked('am force-stop '+shellQuote(pkg),'adb');
    context.signal?.throwIfAborted();
    // The unique output and PID file identify this process. Remote lifetime is bounded.
    started=true;
    // --background prints the exact owned PID. --background-wait does not promise that output.
    const command=['perfetto','--background','-t',String(Math.ceil(durationMs/1000))+'s','-b',bufferMb+'mb','-o',remote,'-a',pkg,'sched','freq','idle','am','wm','gfx','view'].map(shellQuote).join(' ');
    await device.checked(command+' > '+shellQuote(pidFile),'adb',40000);
    if(await processState()!=='owned')throw new Error('Trace ended before collection could begin');
    if(activity) {
      context.signal?.throwIfAborted();
      const output=await device.checked('am start -W -n '+shellQuote(activity),'adb',30000);
      launch=parseLaunchTiming(output.stdout);
      if(launch.status!=='ok')throw new Error('Trace launch did not report Status ok');
    }
    const deadline=Date.now()+durationMs+15000;
    for(;;) {
      context.signal?.throwIfAborted();
      if(await processState()==='gone'){completed=true;break;}
      if(Date.now()>=deadline)throw new Error('Perfetto session exceeded its bounded capture time');
      await context.progress?.({phase:'tracing',remotePath:remote});
      await delay(Math.min(500,durationMs),undefined,{signal:context.signal});
    }
  } catch(e){error=e instanceof Error?e.message:String(e);}
  finally {
    if(started && !completed) {
      try {
        if(await processState()==='owned') {
          // SIGINT asks Perfetto to flush. Never signal a PID without matching its output path.
          const stopped=await raw('kill -INT '+pid);
          if(stopped.exitCode!==0 && await processState()!=='gone')throw new Error('Could not stop the owned trace process');
          const deadline=Date.now()+15000;
          while(await processState()==='owned') {
            if(Date.now()>=deadline)throw new Error('Owned trace process has not finished flushing');
            await delay(250);
          }
        }
        completed=true;
      } catch(e){cleanupErrors.push(String(e));}
    }
    if(started && completed) {
      try {
        await adb.on(device.serial,['pull',remote,tracePath],{timeoutMs:120000,maxBytes:1024*1024});
        const file=await stat(tracePath);if(!file.isFile()||file.size===0)throw new Error('Trace file is empty');
        pulled=true;
      } catch(e){cleanupErrors.push('Trace download failed. '+String(e));}
      if(pulled) {
        try {const removed=await raw('rm -f '+shellQuote(remote));if(removed.exitCode!==0)throw new Error('Remote trace removal failed');}
        catch(e){cleanupErrors.push(String(e));}
      }
    }
    if(started) {
      try {const removed=await raw('rm -f '+shellQuote(pidFile));if(removed.exitCode!==0)throw new Error('Trace PID file removal failed');}
      catch(e){cleanupErrors.push(String(e));}
    }
  }
  const digest=pulled?createHash('sha256').update(await readFile(tracePath)).digest('hex'):null;
  const report={kind:'perfetto-trace',serial:device.serial,packageName:pkg,at,finishedAt:new Date().toISOString(),success:!error && !cleanupErrors.length && pulled,cancelled:context.signal?.aborted ?? false,
    requestedDurationMs:durationMs,bufferMb,perfettoVersion:version.stdout.trim(),session,remotePath:remote,remoteRetained:started && (!pulled || cleanupErrors.length>0),tracePath:pulled?tracePath:null,sha256:digest,launch:launch ?? null,
    cleanupErrors,...(error?{error}:{}),reportPath,notes:['Raw system trace only. No FPS, startup slices or frame timeline metrics are inferred.','Device support and enabled data sources vary. Trace acquisition is not proof of individual event availability.','The capture holds the device lease. Human input through scrcpy remains outside MCP locking.','Cleanup only targets a PID whose command line contains this unique output path. Remote traces are retained when download fails.']};
  await writeFile(reportPath,JSON.stringify(report,null,2));
  return report;
}
