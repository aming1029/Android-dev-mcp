import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

test('MCP stdio exposes Android tools, validates action input and provides the development prompt',async()=>{
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
  const state=await mkdtemp(path.join(tmpdir(),'android-mcp-protocol-'));
  const transport=new StdioClientTransport({command:process.execPath,args:['--import','tsx',path.join(root,'src/server.ts')],env:{...process.env,ANDROID_MCP_AUTO_SETUP:'0',ANDROID_MCP_STATE_DIR:state} as Record<string,string>,stderr:'pipe'});
  const client=new Client({name:'android-mcp-protocol-test',version:'1'});
  try {
    await client.connect(transport);
    const list=await client.listTools();
    for(const name of ['android_doctor','android_devices','android_ui','android_shell','android_mirror','android_build','android_deploy','android_test','android_performance','android_startup_profile','android_startup_compare','android_trace','android_debug_read','android_observe','android_batch','android_job'])assert.ok(list.tools.some(t=>t.name===name),`missing ${name}`);
    const jobList=await client.callTool({name:'android_job',arguments:{action:'list'}});
    assert.ok(!jobList.isError);
    const invalid=await client.callTool({name:'android_ui',arguments:{input:{action:'swipe',x:-1,y:0,endX:10,endY:10}}});
    assert.equal(invalid.isError,true);
    const emptySelector=await client.callTool({name:'android_ui',arguments:{input:{action:'tap',selector:{}}}});
    assert.equal(emptySelector.isError,true);
    const mirror=await client.callTool({name:'android_mirror',arguments:{serial:'disconnected-device',action:'stop'}});
    assert.ok(!mirror.isError);
    assert.deepEqual(JSON.parse((mirror.content as {text:string}[])[0]!.text),{serial:'disconnected-device',running:false});
    for(const action of ['status','release']) {
      const lease=await client.callTool({name:'android_lease',arguments:{serial:'disconnected-device',action}});
      assert.ok(!lease.isError,`Offline lease ${action} must not require an ADB device`);
      assert.equal(JSON.parse((lease.content as {text:string}[])[0]!.text),null);
    }
    const prompt=await client.getPrompt({name:'android_development_loop',arguments:{projectDir:'D:/sample',packageName:'dev.sample.app'}});
    assert.ok(prompt.messages.some(m=>m.content.type==='text' && m.content.text.includes('dev.sample.app')));
  } finally {await client.close();await rm(state,{recursive:true,force:true});}
});
