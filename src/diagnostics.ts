import type {DeviceSession} from './android.js';
import {writeFile} from 'node:fs/promises';
import {shellQuote} from './core.js';
export async function collectFailure(device:DeviceSession,context:{packageName:string;startedAt:string;stepIndex:number;error:string}):Promise<any> {
  const evidence:Record<string,any>={};
  const capture=async(name:string,action:()=>Promise<unknown>,extra:Record<string,unknown>={})=>{
    try {evidence[name]={available:true,value:await action(),...extra};}
    catch(e){evidence[name]={available:false,error:e instanceof Error?e.message:String(e),...extra};}
  };
  await capture('screenshot',async()=>{const {data,...shot}=await device.screenshot();return shot;});
  await capture('foreground',()=>device.foreground());
  await capture('tree',()=>device.tree());
  await capture('crashLog',()=>device.logs(undefined,'crash',300),{attribution:'unconfirmed',scope:'bounded-system-crash-buffer-may-include-history'});
  await capture('exitInfo',async()=>{
    const result=await device.shell(`dumpsys activity exit-info ${shellQuote(context.packageName)}`,'adb',10000);
    if(result.exitCode!==0 || /Permission Denial|Unknown command|not found/i.test(result.stdout))throw new Error('Process exit information unavailable on this device or permission level');
    return result;
  },{attribution:'unconfirmed',scope:'historical-process-exits'});
  const classification=/Foreground mismatch|Stale observation/i.test(context.error)?'foreground-mismatch':/paused|已暂停/i.test(context.error)?'paused':/offline|disconnected|not found.*device|device.*not found/i.test(context.error)?'device-unavailable':/timed out|timeout/i.test(context.error)?'timeout':/UI node not found|Image mismatch/i.test(context.error)?'assertion-failed':'operation-failed';
  const reportPath=await device.artifact('json','diagnosis');
  const report={...context,serial:device.serial,endedAt:new Date().toISOString(),classification,evidence,reportPath,notes:['Historical log and process-exit entries are evidence only. No crash or ANR root cause is inferred automatically.']};
  await writeFile(reportPath,JSON.stringify(report,null,2));
  return report;
}
