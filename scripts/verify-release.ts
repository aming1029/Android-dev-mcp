import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {readFile,readdir,stat,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
import {run} from '../src/process.js';
import {config} from '../src/config.js';

const runtime=path.resolve(process.argv[2] || '');
assert.ok(process.argv[2],'Pass the extracted runtime directory');
const checks:any[]=[];
const evidence=path.join(config.artifactsDir,'release-verification-'+Date.now());
await mkdir(evidence,{recursive:true});
const client=new Client({name:'android-release-verification',version:'1'});
const environment={...process.env,ANDROID_MCP_AUTO_SETUP:'0',ANDROID_MCP_STATE_DIR:path.join(evidence,'state'),ANDROID_MCP_ARTIFACTS_DIR:path.join(evidence,'artifacts')} as Record<string,string>;
delete environment.ANDROID_MCP_HELPER_APK;
async function check(name:string,action:()=>Promise<void>):Promise<void> {
  try {await action();checks.push({name,passed:true});console.log(name+' passed');}
  catch(error){checks.push({name,passed:false,error:String(error)});throw error;}
}
try {
  await check('runtime-manifest-and-helper-hash',async()=>{
    const manifest=JSON.parse(await readFile(path.join(runtime,'release-manifest.json'),'utf8'));
    const pkg=JSON.parse(await readFile(path.join(runtime,'package.json'),'utf8'));
    assert.equal(manifest.version,pkg.version);
    assert.equal(manifest.helperProtocol,config.helperVersion);
    assert.equal(manifest.helperVersionCode,config.helperVersionCode);
    assert.equal(manifest.platform,process.platform);assert.equal(manifest.architecture,process.arch);
    assert.equal(createHash('sha256').update(await readFile(path.join(runtime,'android/build/android-dev-helper.apk'))).digest('hex'),manifest.helperSha256);
    assert.match(manifest.sourceCommit,/^[a-f0-9]{40}$/);
  });
  await check('archive-contains-no-private-state-or-signing-keys',async()=>{
    async function visit(directory:string):Promise<void> {
      for(const item of await readdir(directory,{withFileTypes:true})) {
        if(item.name==='node_modules')continue;
        assert.ok(!/^(?:\.state|\.git|artifacts|development\.keystore)$|\.(?:jks|pem|key)$/i.test(item.name),item.name);
        if(item.isDirectory())await visit(path.join(directory,item.name));
      }
    }
    await visit(runtime);
  });
  await check('shipped-native-image-dependency',async()=>{
    const require=createRequire(path.join(runtime,'package.json'));
    const pkg=JSON.parse(await readFile(path.join(runtime,'package.json'),'utf8'));
    for(const dependency of Object.keys(pkg.dependencies)) {
      const entry=dependency==='@modelcontextprotocol/sdk'?dependency+'/server/mcp.js':dependency;
      assert.ok(require.resolve(entry).startsWith(path.join(runtime,'node_modules')+path.sep),dependency+' must resolve inside the extracted archive');
    }
    const probe=await run(process.execPath,['--input-type=module','-e',"import sharp from 'sharp';const image=await sharp({create:{width:4,height:4,channels:3,background:'white'}}).png().toBuffer();if((await sharp(image).metadata()).width!==4)throw new Error('Image decode failed');console.log('NATIVE_IMAGE_OK');"],{cwd:runtime});
    assert.match(probe.stdout.toString(),/NATIVE_IMAGE_OK/);
  });
  await check('relocated-mcp-stdio-and-tools',async()=>{
    await client.connect(new StdioClientTransport({command:process.execPath,args:[path.join(runtime,'dist/server.js')],cwd:runtime,env:environment,stderr:'inherit'}));
    const listed=await client.listTools();assert.equal(listed.tools.length,25);
    const pkg=JSON.parse(await readFile(path.join(runtime,'package.json'),'utf8'));
    assert.equal(client.getServerVersion()?.version,pkg.version);
    assert.ok(listed.tools.some(tool=>tool.name==='android_wireless'));
    assert.ok(listed.tools.some(tool=>tool.name==='android_observe'));
    assert.ok(listed.tools.some(tool=>tool.name==='android_job'));
    const response=await client.callTool({name:'android_devices',arguments:{}});
    assert.ok(!response.isError);assert.ok(Array.isArray(JSON.parse((response.content as any[])[0].text)));
  });
  await check('relocated-host-doctor-uses-shipped-helper',async()=>{
    const response=await client.callTool({name:'android_doctor',arguments:{}});
    assert.ok(!response.isError);
    const report=JSON.parse((response.content as any[])[0].text);
    const helper=report.checks.find((item:any)=>item.name==='helper-apk');
    assert.equal(helper?.status,'pass');
    assert.equal(path.resolve(helper.details.path),path.join(runtime,'android/build/android-dev-helper.apk'));
    assert.ok((await stat(path.join(runtime,'android/build/android-dev-helper.apk'))).size>0);
  });
  await check('configuration-generator-points-to-extracted-server',async()=>{
    const result=await run('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(runtime,'scripts/export-mcp-config.ps1')],{cwd:runtime});
    const generated=JSON.parse(result.stdout.toString('utf8').replace(/^﻿/,''));
    assert.equal(path.resolve(generated.mcpServers['android-dev'].args[0]),path.join(runtime,'dist/server.js'));
    assert.equal(generated.mcpServers['android-dev'].command,process.execPath);
  });
} catch(error){console.error(error);process.exitCode=1;}
finally {
  await client.close().catch(()=>{});
  await writeFile(path.join(evidence,'report.json'),JSON.stringify({at:new Date().toISOString(),runtime,passed:!process.exitCode,checks},null,2));
  console.log('Release verification evidence saved at '+evidence);
}
