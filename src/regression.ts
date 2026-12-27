import path from 'node:path';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {Android,type DeviceSession} from './android.js';
import {config} from './config.js';
import {compareImages} from './images.js';
import {regressionSchema,type Regression} from './schema.js';
import {shellQuote} from './core.js';

export async function runRegression(android:Android,input:Regression,baseDir=process.cwd()):Promise<any> {
  const spec=regressionSchema.parse(input);
  const serials=spec.serials ?? [(await android.adb.select()).serial];
  if(new Set(serials).size!==serials.length)throw new Error('Duplicate serials in regression');
  const results:any[]=new Array(serials.length);
  let next=0;
  async function deviceRun(index:number):Promise<void> {
    const serial=serials[index]!, started=Date.now(), steps:any[]=[];
    try {
      results[index]=await android.use(serial,'regression',async device=>{
        for(const [stepIndex,step] of spec.steps.entries()) {
          const began=Date.now();
          try {
            await android.helper.guard(serial);
            const value=await perform(device,step,spec.packageName,baseDir);
            steps.push({index:stepIndex,action:step.action,passed:true,durationMs:Date.now()-began,result:value});
          } catch(e) {
            const failure:any={index:stepIndex,action:step.action,passed:false,durationMs:Date.now()-began,error:String(e)};
            try {const shot=await device.screenshot();failure.screenshotPath=shot.path;}catch(captureError){failure.captureError=String(captureError);}
            // Preserve crash context even after the process has disappeared.
            try {failure.crashLog=await device.logs(undefined,'crash',300);}catch(logError){failure.logError=String(logError);}
            steps.push(failure);
            return {serial,passed:false,elapsedMs:Date.now()-started,steps};
          }
        }
        return {serial,passed:true,elapsedMs:Date.now()-started,steps};
      });
    } catch(e){results[index]={serial,passed:false,elapsedMs:Date.now()-started,error:String(e),steps};}
  }
  await Promise.all(Array.from({length:Math.min(spec.parallel,serials.length)},async()=>{while(next<serials.length){const index=next++;await deviceRun(index);}}));
  const report={name:spec.name,at:new Date().toISOString(),packageName:spec.packageName,passed:results.every(r=>r.passed),devices:results};
  await mkdir(config.artifactsDir,{recursive:true});
  const reportPath=path.join(config.artifactsDir,`regression-${randomUUID()}.json`);
  await writeFile(reportPath,JSON.stringify(report,null,2));
  return {...report,reportPath};
}
async function perform(device:DeviceSession,step:Regression['steps'][number],pkg:string,baseDir:string):Promise<unknown> {
  switch(step.action) {
    case 'launch':return device.app('launch',{packageName:pkg,activity:step.activity});
    case 'stop':return device.app('stop',{packageName:pkg});
    case 'install':return device.app('install',{apkPath:path.resolve(baseDir,step.apkPath)});
    case 'wait':await delay(step.durationMs);return {waitedMs:step.durationMs};
    case 'screenshot': {const {data,...shot}=await device.screenshot();return shot;}
    case 'assert_image': {
      const shot=await device.screenshot();
      const result=await compareImages(shot.path,path.resolve(baseDir,step.baselinePath),step.tolerance);
      if(!result.passed)throw new Error(`Image mismatch: ${(result.differentFraction*100).toFixed(2)}% pixels changed. Screenshot ${shot.path}`);
      return result;
    }
    case 'assert_foreground': {
      const output=(await device.checked("dumpsys activity activities | grep -E 'mResumedActivity|topResumedActivity' || true")).stdout;
      if(!output.includes(pkg+'/'))throw new Error(`Expected foreground package ${pkg}. Actual: ${output.trim()}`);
      return {packageName:pkg,matched:true};
    }
    default:return device.ui(step);
  }
}
