import {stat} from 'node:fs/promises';
import path from 'node:path';
import {Adb} from './adb.js';
import {config} from './config.js';
import {run} from './process.js';

interface DiagnosticCheck {
  name:string;
  status:'pass'|'warning'|'fail';
  details:unknown;
  advice?:string;
}
export async function collectDiagnostics(adb:Adb,projectDir?:string):Promise<{
  at:string;hostReady:boolean;deviceReady:boolean;checks:DiagnosticCheck[];
}> {
  let deviceReady=false;
  const checks:DiagnosticCheck[]=[];
  async function check(name:string,advice:string,action:()=>Promise<unknown>):Promise<void> {
    try {checks.push({name,status:'pass',details:await action()});}
    catch(error) {checks.push({name,status:'fail',details:error instanceof Error?error.message:String(error),advice});}
  }
  await check('node','Use Node.js 22 or newer.',async()=>{
    if(Number(process.versions.node.split('.')[0])<22)throw new Error('Node.js 22 or newer is required');
    return {version:process.versions.node,platform:process.platform,architecture:process.arch};
  });
  await check('adb','Set ANDROID_MCP_ADB to the Android SDK platform-tools adb executable.',async()=>{
    const result=await adb.command(['version'],{timeoutMs:5000,maxBytes:65536});
    return {executable:config.adb,output:(result.stdout.toString('utf8')+result.stderr).trim()};
  });
  await check('scrcpy','Run npm run setup:scrcpy or set ANDROID_MCP_SCRCPY to a working scrcpy executable.',async()=>{
    const result=await run(config.scrcpy,['--version'],{timeoutMs:5000,maxBytes:65536});
    return {executable:config.scrcpy,output:(result.stdout.toString('utf8')+result.stderr).trim()};
  });
  await check('helper-apk','Run npm run build:helper or set ANDROID_MCP_HELPER_APK to the built companion APK.',async()=>{
    const file=await stat(config.helperApk);
    if(!file.isFile() || file.size===0)throw new Error('Companion APK must be a non-empty regular file');
    return {path:config.helperApk,size:file.size,protocolVersion:config.helperVersion,packageName:config.helperPackage};
  });
  if(projectDir)await check('gradle-wrapper','Select an Android project directory containing its Gradle wrapper.',async()=>{
    const project=path.resolve(projectDir),wrapper=path.join(project,process.platform==='win32'?'gradlew.bat':'gradlew');
    if(!(await stat(wrapper)).isFile())throw new Error('The Gradle wrapper must be a regular file');
    return {projectDir:project,wrapper,executed:false};
  });
  try {
    const devices=await adb.devices();
    const online=devices.filter(device=>device.state==='device');
    deviceReady=config.serial?online.some(device=>device.serial===config.serial):online.length===1;
    checks.push({name:'devices',status:deviceReady?'pass':'warning',details:{devices,defaultSerial:config.serial ?? null},
      ...(!deviceReady?{advice:online.length>1?'Specify serial on device tool calls or configure ANDROID_MCP_SERIAL.':'Connect and authorize a USB device, or pair/connect a wireless device. Host diagnostics remain usable without a phone.'}:{})});
  } catch(error) {
    checks.push({name:'devices',status:'warning',details:error instanceof Error?error.message:String(error),advice:'Check the ADB executable and USB/wireless connection. No device operation was attempted.'});
  }
  return {at:new Date().toISOString(),hostReady:checks.every(check=>check.status!=='fail'),deviceReady,checks};
}
