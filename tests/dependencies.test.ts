import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:net';
import {createHash} from 'node:crypto';
import {run} from '../src/process.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const quote=(value:string)=>"'"+value.replace(/'/g,"''")+"'";
async function resolveDependency(dir:string,dependency:unknown,offline=false) {
  const metadata=path.join(dir,'dependency.json');await writeFile(metadata,JSON.stringify(dependency));
  const command=`. ${quote(path.join(root,'scripts/android-dependencies.ps1'))}; $Dependency = Get-Content -Raw -Encoding UTF8 ${quote(metadata)} | ConvertFrom-Json; Get-AndroidBuildDependency -Dependency $Dependency -CacheDirectory ${quote(dir)}${offline?' -Offline':''}`;
  return run('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-Command',command],{timeoutMs:15000,allowFailure:true});
}

test('Android build dependencies use verified cache without a network request', {skip:process.platform!=='win32'},async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-dependency-'));
  const content=Buffer.from('verified dependency fixture');
  const dependency={file:'fixture.aar',sha256:createHash('sha256').update(content).digest('hex'),url:'https://unreachable.invalid/fixture.aar'};
  await writeFile(path.join(dir,dependency.file),content);
  try {
    const result=await resolveDependency(dir,dependency,true);
    assert.equal(result.exitCode,0,result.stderr);assert.equal(result.stdout.toString().trim(),path.join(dir,dependency.file));
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('Android dependency checks reject corrupted cache and missing offline inputs', {skip:process.platform!=='win32'},async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-dependency-reject-'));
  const dependency={file:'fixture.aar',sha256:'a'.repeat(64),url:'https://unreachable.invalid/fixture.aar'};
  try {
    const missing=await resolveDependency(dir,dependency,true);assert.notEqual(missing.exitCode,0);assert.match(missing.stderr,/offline.*missing|missing.*offline/i);
    await writeFile(path.join(dir,dependency.file),'corrupted');
    const corrupt=await resolveDependency(dir,dependency,true);assert.notEqual(corrupt.exitCode,0);assert.match(corrupt.stderr,/checksum mismatch/i);
    assert.equal(await readFile(path.join(dir,dependency.file),'utf8'),'corrupted');
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('Android dependency downloads are verified before becoming reusable cache', {skip:process.platform!=='win32'},async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-dependency-download-'));
  const content=Buffer.from('download fixture');let requests=0;
  const server=createServer(socket=>socket.once('data',()=>{
    requests++;socket.end(Buffer.concat([Buffer.from(`HTTP/1.1 200 OK\r\nContent-Length: ${content.length}\r\nConnection: close\r\n\r\n`),content]));
  }));
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();if(!address||typeof address==='string')throw new Error('Missing HTTP port');
  const dependency={file:'fixture.aar',sha256:createHash('sha256').update(content).digest('hex'),url:`http://127.0.0.1:${address.port}/fixture.aar`};
  try {
    const result=await resolveDependency(dir,dependency);assert.equal(result.exitCode,0,result.stderr);
    assert.deepEqual(await readFile(path.join(dir,dependency.file)),content);assert.equal(requests,1);
    const corrupt=await resolveDependency(dir,{...dependency,file:'bad.aar',sha256:'a'.repeat(64)});
    assert.notEqual(corrupt.exitCode,0);assert.match(corrupt.stderr,/checksum mismatch/i);
    await assert.rejects(readFile(path.join(dir,'bad.aar')),/ENOENT/);
  } finally {await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(dir,{recursive:true,force:true});}
});
