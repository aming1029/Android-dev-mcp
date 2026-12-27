export type PrivilegeMode='auto'|'adb'|'shizuku'|'root';
export interface ShellResult {stdout:string;stderr:string;exitCode:number;mode:string;durationMs?:number;timedOut?:boolean;truncated?:boolean}
export interface PrivilegeAccess {shizukuGranted:boolean;rootAuthorized:boolean}
export async function privilegedShell(mode:PrivilegeMode,access:PrivilegeAccess,execute:(mode:'adb'|'shizuku'|'root')=>Promise<ShellResult>):Promise<ShellResult> {
  if(mode==='shizuku' && !access.shizukuGranted)throw new Error('Shizuku is not authorized. Grant it in the helper app.');
  if(mode==='root' && !access.rootAuthorized)throw new Error('Root is not authorized. Grant it in the helper app.');
  if(mode!=='auto')return execute(mode);
  const choices:('adb'|'shizuku'|'root')[]=['adb'];
  if(access.shizukuGranted)choices.push('shizuku');
  if(access.rootAuthorized)choices.push('root');
  let result:ShellResult|undefined;
  for(const choice of choices) {
    // A transport failure can happen after execution. Do not replay uncertain commands.
    result=await execute(choice);
    if(result.exitCode===0 || result.timedOut || !/permission denied|securityexception|requires? .*(?:permission|privilege)|not permitted|not authorized|access denied/i.test(result.stdout+'\n'+result.stderr))return result;
  }
  return result!;
}
