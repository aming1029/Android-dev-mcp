import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {config} from '../src/config.js';

test('closing MCP stdin releases the owned ADB forward before the client terminates the server',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-shutdown-'));
  const marker=path.join(dir,'removed.json');
  const gateway=createServer(socket=>{
    let input='';socket.setEncoding('utf8');socket.on('data',chunk=>{
      input+=chunk;if(!input.includes('\n'))return;
      socket.end(JSON.stringify({ok:true,result:{version:config.helperVersion,paused:false,rootAuthorized:false,shizukuAvailable:false,shizukuGranted:false,shizukuUid:-1,events:[],lastRequestAt:0}})+'\n');
    });
  });
  await new Promise<void>(resolve=>gateway.listen(0,'127.0.0.1',resolve));
  const address=gateway.address();if(!address||typeof address==='string')throw new Error('Missing port');
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
  const moduleUrl=(name:string)=>JSON.stringify(pathToFileURL(path.join(root,'src',name)).href);
  const code=`import {Adb} from ${moduleUrl('adb.ts')};import {writeFile} from 'node:fs/promises';
const result=stdout=>({stdout:Buffer.from(stdout),stderr:'',exitCode:0,durationMs:0});
Adb.prototype.command=async(args)=>{if(args[0]==='devices')return result('List of devices attached\\nfixture device\\n');throw new Error('Unexpected host command');};
Adb.prototype.args=async(serial,args)=>result(args[0]==='dumpsys'?'versionCode=${config.helperVersionCode}':'');
Adb.prototype.on=async(serial,args)=>{if(args[0]==='forward'&&args[1]==='tcp:0')return result('${address.port}');if(args[0]==='forward'&&args[1]==='--remove'){await writeFile(${JSON.stringify(marker)},JSON.stringify({serial,args}));return result('');}throw new Error('Unexpected device command');};
await import(${moduleUrl('server.ts')});`;
  const client=new Client({name:'android-shutdown-test',version:'1'});
  const transport=new StdioClientTransport({command:process.execPath,args:['--import','tsx','--input-type=module','-e',code],env:{...process.env,ANDROID_MCP_AUTO_SETUP:'0',ANDROID_MCP_STATE_DIR:dir,ANDROID_MCP_HELPER_APK:path.join(dir,'not-needed.apk')} as Record<string,string>,stderr:'pipe'});
  try {
    await client.connect(transport);
    const setup=await client.callTool({name:'android_setup',arguments:{serial:'fixture'}});assert.ok(!setup.isError);
    await client.close();
    assert.deepEqual(JSON.parse(await readFile(marker,'utf8')),{serial:'fixture',args:['forward','--remove',`tcp:${address.port}`]});
  } finally {await client.close();await new Promise<void>(resolve=>gateway.close(()=>resolve()));await rm(dir,{recursive:true,force:true});}
});
