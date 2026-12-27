import path from 'node:path';
import {existsSync} from 'node:fs';
import {readdir,readFile,writeFile,mkdir} from 'node:fs/promises';
import {config,root} from './config.js';
import {run,CommandError,type CommandResult} from './process.js';
import {randomUUID} from 'node:crypto';
import {createHash} from 'node:crypto';
import type {JobContext} from './jobs.js';
export async function discoverApks(directory:string):Promise<string[]> {
  const result:string[]=[];
  async function visit(dir:string,depth:number):Promise<void> {
    if(depth>9)return;
    for(const item of await readdir(dir,{withFileTypes:true})) {
      if(item.isDirectory() && !['node_modules','.git','.gradle','src'].includes(item.name))await visit(path.join(dir,item.name),depth+1);
      else if(item.isFile() && item.name.endsWith('.apk') && /[\\/]build[\\/]outputs[\\/]apk[\\/]/.test(path.join(dir,item.name)))result.push(path.join(dir,item.name));
    }
  }
  await visit(directory,0);return result.sort();
}
export async function buildProject(projectDir:string,tasks=['assembleDebug'],timeoutMs=600000,context?:JobContext):Promise<unknown> {
  context?.signal.throwIfAborted();
  const cwd=path.resolve(projectDir), windows=process.platform==='win32';
  if(!existsSync(path.join(cwd,windows?'gradlew.bat':'gradlew')))throw new Error('A Gradle wrapper is required in projectDir');
  // Windows wrappers pass through cmd.exe. Exclude shell metacharacters in task arguments.
  if(!tasks.length || tasks.some(task=>!/^[-\w:./\\=,+@]+$/.test(task)))throw new Error('Invalid Gradle task or property. Use tasks such as :app:assembleDebug or -Pkey=value.');
  const started=Date.now();
  let tail='',lastProgress=0;
  const onOutput=(chunk:string)=>{tail=(tail+chunk).slice(-8000);if(context && Date.now()-lastProgress>300){lastProgress=Date.now();void context.progress({phase:'building',tail}).catch(()=>{});}};
  let result:CommandResult, error:string|undefined;
  try {
    result=windows
      ? await run('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(root,'scripts/run-gradle.ps1'),'-ProjectDirectory',cwd,'-TasksBase64',Buffer.from(JSON.stringify(tasks)).toString('base64')],{cwd,timeoutMs,maxBytes:32*1024*1024,allowFailure:true,signal:context?.signal,onOutput})
      : await run('sh',[path.join(cwd,'gradlew'),...tasks,'--console=plain'],{cwd,timeoutMs,maxBytes:32*1024*1024,allowFailure:true,signal:context?.signal,onOutput});
  } catch(e) {
    error=e instanceof Error?e.message:String(e);
    result=e instanceof CommandError?{...e.result,exitCode:-1}:{stdout:Buffer.alloc(0),stderr:error,exitCode:-1,durationMs:Date.now()-started};
  }
  await mkdir(config.artifactsDir,{recursive:true});
  const logPath=path.join(config.artifactsDir,`build-${randomUUID()}.log`);
  await writeFile(logPath,result.stdout.toString('utf8')+'\n'+result.stderr+(error?'\n'+error:''));
  const apks=result.exitCode===0?await discoverApks(cwd):[];
  const apkArtifacts=await Promise.all(apks.map(async apkPath=>({path:apkPath,sha256:createHash('sha256').update(await readFile(apkPath)).digest('hex')})));
  return {projectDir:cwd,tasks,exitCode:result.exitCode,success:result.exitCode===0,durationMs:Date.now()-started,logPath,...(error?{error}:{}),output:(result.stdout.toString('utf8')+'\n'+result.stderr).slice(-16000),apks,apkArtifacts};
}
export async function readJson(file:string):Promise<any> {return JSON.parse(await readFile(path.resolve(file),'utf8'));}
