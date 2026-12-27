import type {DeviceSession} from './android.js';
import {shellQuote} from './core.js';
export interface ScenarioEnvironment {fontScale?:number;rotation?:number;screenOffTimeoutMs?:number}
export async function withEnvironment<T>(device:DeviceSession,environment:ScenarioEnvironment,action:()=>Promise<T>):Promise<T> {
  const desired:Array<[string,string]>=[];
  if(environment.fontScale!==undefined)desired.push(['font_scale',String(environment.fontScale)]);
  if(environment.rotation!==undefined)desired.push(['accelerometer_rotation','0'],['user_rotation',String(environment.rotation)]);
  if(environment.screenOffTimeoutMs!==undefined)desired.push(['screen_off_timeout',String(environment.screenOffTimeoutMs)]);
  const originals=new Map<string,string>(),applied:string[]=[];
  // Read all originals before making the first change.
  for(const [key] of desired) {
    const value=(await device.checked('settings get system '+shellQuote(key),'adb')).stdout.trim();
    if(!/^(?:null|\d+(?:\.\d+)?)$/.test(value))throw new Error('Cannot safely preserve setting '+key);
    originals.set(key,value);
  }
  let outcome:T|undefined,failure:unknown;
  try {
    for(const [key,value] of desired) {
      applied.push(key);
      await device.checked('settings put system '+shellQuote(key)+' '+shellQuote(value),'adb');
    }
    outcome=await action();
  } catch(e){failure=e;}
  const restoreErrors:string[]=[];
  for(const key of applied.reverse()) {
    const value=originals.get(key)!;
    try {await device.checked(value==='null'?'settings delete system '+shellQuote(key):'settings put system '+shellQuote(key)+' '+shellQuote(value),'adb');}
    catch(e){restoreErrors.push(key+': '+String(e));}
  }
  if(restoreErrors.length)throw new Error((failure?String(failure)+'. ':'')+'Environment restoration incomplete. '+restoreErrors.join(', '));
  if(failure)throw failure;
  return outcome as T;
}
