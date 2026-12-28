import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {config,root} from '../src/config.js';
const client=new Client({name:'android-dev-mcp-smoke',version:'1'});
const transport=new StdioClientTransport({command:process.execPath,args:[path.join(root,'dist/server.js')],env:{...process.env,ANDROID_MCP_AUTO_SETUP:'0'} as Record<string,string>,stderr:'inherit'});
const checks:any[]=[];
async function call(name:string,args:Record<string,unknown>):Promise<any> {
  const started=Date.now(),result=await client.callTool({name,arguments:args},undefined,{timeout:180000});
  const content=(result.content as any[]).find(c=>c.type==='text');
  const value=content?JSON.parse(content.text):null;
  checks.push({name,passed:!result.isError,durationMs:Date.now()-started,result:value});
  if(result.isError)throw new Error(`${name}: ${JSON.stringify(value)}`);
  console.log(`${name} passed`);return value;
}
try {
  await client.connect(transport);
  const devices=await call('android_devices',{});
  const online=devices.filter((d:any)=>d.state==='device');
  const serial=config.serial || (online.length===1?online[0].serial:undefined);
  if(!serial)throw new Error('Set ANDROID_MCP_SERIAL when multiple devices are online');
  await call('android_setup',{serial,showApp:true});
  await call('android_lease',{serial,action:'acquire',seconds:300});
  await call('android_app',{serial,action:'launch',packageName:config.helperPackage});
  await call('android_ui',{serial,input:{action:'scroll_to',selector:{description:'MCP 输入测试'},direction:'down',maxSwipes:4},guard:{expectedPackage:config.helperPackage}});
  await call('android_status',{serial});
  const imeBefore=await call('android_shell',{serial,command:'settings get secure default_input_method',mode:'adb'});
  await call('android_ui',{serial,input:{action:'tap',selector:{description:'MCP 输入测试'}}});
  const before=await call('android_screen',{serial,view:'tree'});
  const fieldText=before.nodes.find((node:any)=>node.description==='MCP 输入测试')?.text ?? '';
  // uiautomator can expose the empty field's hint as its text on Android 16.
  const previousText=fieldText==='输入测试'?'':fieldText;
  await call('android_ui',{serial,input:{action:'key',key:'KEYCODE_MOVE_END'}});
  const entered='Agent 中文输入 ✓ '+Date.now();
  await call('android_ui',{serial,input:{action:'text',text:entered}});
  await call('android_ui',{serial,input:{action:'scroll_to',selector:{text:previousText+entered},direction:'down',maxSwipes:4},guard:{expectedPackage:config.helperPackage}});
  const imeAfter=await call('android_shell',{serial,command:'settings get secure default_input_method',mode:'adb'});
  assert.equal(imeAfter.stdout,imeBefore.stdout,'Original IME must be restored');
  await call('android_ui',{serial,input:{action:'key',key:'KEYCODE_BACK'}});
  const screen=await call('android_screen',{serial,view:'both'});
  assert.ok(screen.screenshot.originalWidth>0 && screen.nodes.length>0);
  await call('android_logs',{serial,buffer:'crash',lines:100});
  await call('android_performance',{serial,packageName:config.helperPackage,durationMs:1500});
  const report=await call('android_test',{spec:{name:'helper-smoke',packageName:config.helperPackage,serials:[serial],steps:[{action:'launch'},{action:'assert_foreground'},{action:'scroll_to',selector:{text:'Android Dev MCP'},direction:'up',maxSwipes:4},{action:'assert',selector:{text:'Android Dev MCP'}},{action:'screenshot'}]}});
  assert.equal(report.passed,true);
  if(process.env.ANDROID_MCP_SMOKE_MIRROR==='1') {
    await call('android_mirror',{serial,action:'start',record:true});
    await new Promise(resolve=>setTimeout(resolve,2000));
    await call('android_mirror',{serial,action:'stop'});
  }
  await call('android_lease',{serial,action:'release'});
} catch(e) {checks.push({passed:false,error:String(e)});console.error(e);process.exitCode=1;}
finally {
  await client.close();
  await mkdir(config.artifactsDir,{recursive:true});
  const reportPath=path.join(config.artifactsDir,'smoke-report.json');
  await writeFile(reportPath,JSON.stringify({at:new Date().toISOString(),passed:checks.every(c=>c.passed),checks},null,2));
  console.log(`Evidence saved at ${reportPath}`);
}
