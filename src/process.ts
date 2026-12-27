import {spawn} from 'node:child_process';
export interface CommandResult {stdout: Buffer; stderr: string; exitCode: number; durationMs: number}
export class CommandError extends Error {
  constructor(message:string,readonly result:CommandResult) {super(message);this.name='CommandError';}
}
export interface RunOptions {cwd?: string; timeoutMs?: number; maxBytes?: number; allowFailure?: boolean; env?: NodeJS.ProcessEnv;signal?:AbortSignal;onOutput?:(chunk:string)=>void}
export async function run(file: string, args: string[], options: RunOptions = {}): Promise<CommandResult> {
  if(options.signal?.aborted)throw new Error('Command cancelled before start');
  const started = Date.now();
  return new Promise((resolve,reject) => {
    const child = spawn(file,args,{cwd:options.cwd,env:options.env || process.env,windowsHide:true,stdio:['ignore','pipe','pipe']});
    const stdout: Buffer[] = [], stderr: Buffer[] = [];
    let bytes = 0, failure: Error | undefined, settled=false;
    let exitFallback:NodeJS.Timeout|undefined, stopFallback:NodeJS.Timeout|undefined;
    const finish=(code:number|null) => {
      if(settled)return;settled=true;
      clearTimeout(timer);clearTimeout(exitFallback);clearTimeout(stopFallback);
      options.signal?.removeEventListener('abort',abort);
      child.stdout.destroy();child.stderr.destroy();
      const result={stdout:Buffer.concat(stdout),stderr:Buffer.concat(stderr).toString('utf8'),exitCode:code ?? -1,durationMs:Date.now()-started};
      if(failure){reject(new CommandError(failure.message,result));return;}
      if(result.exitCode!==0 && !options.allowFailure)reject(new CommandError(`Command exited ${result.exitCode}: ${file}\n${result.stderr}\n${result.stdout.toString('utf8').slice(-8000)}`,result));
      else resolve(result);
    };
    const stop = (reason: string) => {
      if (failure) return;
      failure = new Error(reason);
      stopFallback=setTimeout(()=>finish(-1),3000);
      if (process.platform === 'win32' && child.pid) {
        const killer=spawn('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
        killer.on('error',()=>child.kill());
      } else child.kill('SIGKILL');
    };
    const collect = (list:Buffer[], chunk:Buffer) => {
      bytes += chunk.length;
      if (bytes > (options.maxBytes ?? 8 * 1024 * 1024)) stop(`Command output limit exceeded: ${file}`);
      else {list.push(chunk);options.onOutput?.(chunk.toString('utf8'));}
    };
    child.stdout.on('data',(b:Buffer)=>collect(stdout,b));
    child.stderr.on('data',(b:Buffer)=>collect(stderr,b));
    const timer = setTimeout(()=>stop(`Command timed out after ${options.timeoutMs ?? 30000}ms: ${file}`),options.timeoutMs ?? 30000);
    const abort=()=>stop('Command cancelled');
    options.signal?.addEventListener('abort',abort,{once:true});
    if(options.signal?.aborted)abort();
    child.on('error',error=>{failure=error;finish(-1);});
    // Windows Gradle daemons can inherit handles after their wrapper exits.
    // Drain buffered output, then finish without waiting for those daemons.
    child.on('exit',code=>{exitFallback=setTimeout(()=>finish(code),500);});
    child.on('close',finish);
  });
}
