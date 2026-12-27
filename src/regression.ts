import path from 'node:path';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {Android,type DeviceSession} from './android.js';
import {config} from './config.js';
import {compareImages} from './images.js';
import {regressionSchema,type Regression} from './schema.js';
import {assertForeground} from './observation.js';
import {collectFailure} from './diagnostics.js';
import {withEnvironment} from './environment.js';
export interface RegressionOptions {signal?:AbortSignal;progress?:(value:Record<string,unknown>)=>Promise<void>}
class ImageAssertionError extends Error {
  constructor(readonly comparison:Awaited<ReturnType<typeof compareImages>>,screenshotPath:string) {
    super(`Image mismatch: ${(comparison.differentFraction*100).toFixed(2)}% pixels changed. Screenshot ${screenshotPath}. Difference ${comparison.diffPath}`);
  }
}

export async function runRegression(android:Android,input:Regression,baseDir=process.cwd(),options:RegressionOptions={}):Promise<any> {
  const sessionId=randomUUID(),startedAt=new Date().toISOString();
  const spec=regressionSchema.parse(input);
  const serials=spec.serials ?? [(await android.adb.select()).serial];
  if(new Set(serials).size!==serials.length)throw new Error('Duplicate serials in regression');
  const results:any[]=new Array(serials.length);
  let next=0;
  async function deviceRun(index:number):Promise<void> {
    const serial=serials[index]!, started=Date.now(), steps:any[]=[];
    try {
      const cancelled=()=>({serial,passed:false,cancelled:true,elapsedMs:Date.now()-started,steps});
      if(options.signal?.aborted){results[index]=cancelled();return;}
      results[index]=await android.use(serial,'regression',device=>{
        if(options.signal?.aborted)return Promise.resolve(cancelled());
        return withEnvironment(device,spec.environment ?? {},async()=>{
        for(const [stepIndex,step] of spec.steps.entries()) {
          if(options.signal?.aborted)return {serial,passed:false,cancelled:true,elapsedMs:Date.now()-started,steps};
          await options.progress?.({phase:'testing',serial,stepIndex,totalSteps:spec.steps.length,action:step.action});
          const began=Date.now();
          try {
            await android.helper.guard(serial);
            options.signal?.throwIfAborted();
            const value=await perform(device,step,spec.packageName,baseDir,spec.guardForeground,options.signal);
            steps.push({index:stepIndex,action:step.action,passed:true,durationMs:Date.now()-began,result:value});
          } catch(e) {
            const failure:any={index:stepIndex,action:step.action,passed:false,durationMs:Date.now()-began,error:String(e)};
            if(e instanceof ImageAssertionError)failure.comparison=e.comparison;
            if(options.signal?.aborted) {steps.push(failure);return {serial,passed:false,cancelled:true,elapsedMs:Date.now()-started,steps};}
            try {
              failure.diagnosis=await collectFailure(device,{packageName:spec.packageName,startedAt,stepIndex,error:failure.error});
              const evidence=failure.diagnosis.evidence;
              if(evidence.screenshot.available)failure.screenshotPath=evidence.screenshot.value.path;
              if(evidence.crashLog.available)failure.crashLog=evidence.crashLog.value;
            }catch(diagnosticError){failure.diagnosticError=String(diagnosticError);}
            steps.push(failure);
            return {serial,passed:false,elapsedMs:Date.now()-started,steps};
          }
        }
        return {serial,passed:true,elapsedMs:Date.now()-started,steps};
        });
      });
    } catch(e){results[index]={serial,passed:false,elapsedMs:Date.now()-started,error:String(e),steps};}
  }
  await Promise.all(Array.from({length:Math.min(spec.parallel,serials.length)},async()=>{while(next<serials.length){const index=next++;await deviceRun(index);}}));
  const report={sessionId,name:spec.name,startedAt,at:new Date().toISOString(),packageName:spec.packageName,environment:spec.environment,cancelled:options.signal?.aborted ?? false,passed:!options.signal?.aborted && results.every(r=>r.passed),devices:results};
  await mkdir(config.artifactsDir,{recursive:true});
  const reportPath=path.join(config.artifactsDir,`regression-${randomUUID()}.json`);
  await writeFile(reportPath,JSON.stringify(report,null,2));
  return {...report,reportPath};
}
async function perform(device:DeviceSession,step:Regression['steps'][number],pkg:string,baseDir:string,guardForeground:boolean,signal?:AbortSignal):Promise<unknown> {
  if(guardForeground && !['launch','stop','install'].includes(step.action))assertForeground(await device.foreground(),pkg);
  switch(step.action) {
    case 'launch':return device.app('launch',{packageName:pkg,activity:step.activity});
    case 'stop':return device.app('stop',{packageName:pkg});
    case 'install':return device.app('install',{apkPath:path.resolve(baseDir,step.apkPath)});
    case 'wait':await delay(step.durationMs,undefined,{signal});return {waitedMs:step.durationMs};
    case 'screenshot': {const {data,...shot}=await device.screenshot();return shot;}
    case 'performance':return device.performance(pkg,step.durationMs,step.intervalMs);
    case 'assert_image': {
      const shot=await device.screenshot();
      const result=await compareImages(shot.path,path.resolve(baseDir,step.baselinePath),step.tolerance,{region:step.region,ignoreRegions:step.ignoreRegions,diffPath:await device.artifact('png','visual-diff')});
      if(!result.passed)throw new ImageAssertionError(result,shot.path);
      return result;
    }
    case 'assert_foreground': {
      assertForeground(await device.foreground(),pkg);
      return {packageName:pkg,matched:true};
    }
    default:return device.ui(step,guardForeground?{expectedPackage:pkg}:{});
  }
}
