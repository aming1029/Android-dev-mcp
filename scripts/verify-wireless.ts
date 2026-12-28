import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {z} from 'zod';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {Adb} from '../src/adb.js';
import {Helper,rpcLan} from '../src/helper.js';
import {parseUi,type UiNode} from '../src/core.js';
import {config,root} from '../src/config.js';
import {Wireless,wirelessSchema} from '../src/wireless.js';
import {DeviceLocks} from '../src/locks.js';

// This verifier changes only the companion UI and temporarily enables its accessibility service.
// It restores the original accessibility service list. It never logs tokens or shell arguments.
const adb=new Adb(),helper=new Helper(adb),wireless=new Wireless(new DeviceLocks(path.join(config.stateDir,'locks')));
const device=await adb.select(config.serial),serial=device.serial;
const results:{name:string;passed:boolean;details?:unknown;error?:string}[]=[];
const component=`${config.helperPackage}/.AgentAccessibility`;
let previousServices:string|undefined,previousEnabled:string|undefined;
async function step(name:string,action:()=>Promise<unknown>):Promise<void> {
  try {const details=await action();results.push({name,passed:true,details});console.log(`${name} passed`);}
  catch(e) {results.push({name,passed:false,error:e instanceof Error?e.message:String(e)});throw e;}
}
async function tree(expectedPackage?:string):Promise<UiNode[]> {
  const file='/sdcard/android-dev-mcp-wireless-verify.xml';
  try {
    await adb.args(serial,['uiautomator','dump','--compressed',file],{timeoutMs:30000});
    const xml=(await adb.args(serial,['cat',file])).stdout.toString('utf8');
    if(expectedPackage && xml.match(/<node\b[^>]*\bpackage="([^"]+)"/)?.[1]!==expectedPackage)throw new Error('Foreground app changed during UI preparation. Return to the companion and rerun.');
    return parseUi(xml);
  } finally {await adb.args(serial,['rm','-f',file]);}
}
async function tap(label:string):Promise<void> {
  for(let attempt=0;attempt<10;attempt++) {
    const node=(await tree(config.helperPackage)).find(n=>(n.text===label||n.description===label)&&n.bounds[3]-n.bounds[1]>=35);
    if(node) {const [l,t,r,b]=node.bounds;await adb.args(serial,['input','tap',String(Math.round((l+r)/2)),String(Math.round((t+b)/2))]);await delay(400);return;}
    if(attempt===0) {for(let i=0;i<4;i++)await adb.args(serial,['input','swipe','600','650','600','1900','200']);}
    else await adb.args(serial,['input','swipe','600','1900','600','650','300']);
  }
  throw new Error(`Companion control not found ${label}`);
}
try {
  await step('companion-handshake',async()=>{const status=await helper.ensure(serial);assert.equal(status.version,3);return {protocol:status.version};});
  const address=(await adb.args(serial,['ip','-4','addr','show','wlan0'])).stdout.toString().match(/inet (\d+\.\d+\.\d+\.\d+)\//)?.[1];
  if(!address)throw new Error('Device must be on Wi-Fi');
  await adb.args(serial,['am','start','-n',`${config.helperPackage}/.MainActivity`]);await delay(700);
  let local:any=await helper.call(serial,{action:'status'});
  if(!local.lanEnabled)await tap('允许同一局域网连接');
  await delay(700);
  const credentials=await helper.call(serial,{action:'lan_config'});
  const target={host:address,port:credentials.port,token:credentials.token};
  const run=(input:Record<string,unknown>)=>wireless.run(z.object(wirelessSchema).parse({...target,...input}));
  await step('direct-lan-status',async()=>{const status=await run({action:'status'});assert.equal(status.lanListening,true);return {host:address,device:status.device,screenSharing:status.screenSharing,accessibilityEnabled:status.accessibilityEnabled,rootAuthorized:status.rootAuthorized,shizukuGranted:status.shizukuGranted};});
  await step('invalid-token-rejected',async()=>{await assert.rejects(rpcLan(address,target.port,'0'.repeat(64),{action:'status'}),/Authentication/);});
  if(local.rootAuthorized)await step('lan-root-shell',async()=>{const result=await run({action:'shell',mode:'root',command:'id'});assert.equal(result.exitCode,0);assert.match(result.stdout,/uid=0/);return {uid:0};});
  previousServices=(await adb.args(serial,['settings','get','secure','enabled_accessibility_services'])).stdout.toString().trim();
  previousEnabled=(await adb.args(serial,['settings','get','secure','accessibility_enabled'])).stdout.toString().trim();
  if(!local.accessibilityEnabled) {
    const services=previousServices==='null'||!previousServices?'':previousServices;
    await adb.args(serial,['settings','put','secure','enabled_accessibility_services',services?`${services}:${component}`:component]);
    await adb.args(serial,['settings','put','secure','accessibility_enabled','1']);await delay(1500);
  }
  await step('lan-accessibility-tree',async()=>{
    await adb.args(serial,['am','start','-n',`${config.helperPackage}/.MainActivity`]);
    let result:any;
    for(let attempt=0;attempt<8;attempt++) { result=await run({action:'tree'});if(result.packageName===config.helperPackage)break;await delay(400); }
    assert.equal(result.packageName,config.helperPackage);assert.ok(result.nodes.length>0);return {nodes:result.nodes.length};
  });
  await step('lan-home-and-open-companion',async()=>{await run({action:'key',key:'HOME'});await adb.args(serial,['am','start','-n',`${config.helperPackage}/.MainActivity`]);});
  await step('screen-sharing',async()=>{
    local=await helper.call(serial,{action:'status'});
    if(!local.screenSharing) {
      await tap('启动屏幕共享');
      // Select full-display sharing when the system offers a region/app chooser.
      const nodes=await tree();
      const allScreen=nodes.find(n=>/整个屏幕|整个螢幕|Entire screen/.test(n.text));
      if(allScreen) {const [l,t,r,b]=allScreen.bounds;await adb.args(serial,['input','tap',String((l+r)>>1),String((t+b)>>1)]);}
      const current=await tree();
      const start=current.find(n=>/^(立即开始|开始|Start now|Start|允许)$/.test(n.text));
      if(start) {const [l,t,r,b]=start.bounds;await adb.args(serial,['input','tap',String((l+r)>>1),String((t+b)>>1)]);await delay(2000);}
      else {
        // The owner may already have accepted the system dialog while the tree was collected.
        let sharing=false;
        for(let i=0;i<10;i++) {if((await helper.call(serial,{action:'status'})).screenSharing) {sharing=true;break;}await delay(500);}
        if(!sharing)throw new Error('Accept screen sharing on the phone, then rerun this verifier');
      }
    }
    const shot=await run({action:'screenshot'});assert.ok(shot.screenshot.width>0);
    const file=path.join(config.artifactsDir,'wireless-device-screen.jpg');await mkdir(config.artifactsDir,{recursive:true});await writeFile(file,Buffer.from(shot.image.data,'base64'));
    return {...shot.screenshot,path:file};
  });
  await step('lan-swipe-tap-and-unicode',async()=>{
    for(let i=0;i<6;i++) {
      const result=await run({action:'tree'});const input=result.nodes.find((n:any)=>n.description==='MCP 输入测试');
      if(input) {
        const b=input.bounds;await run({action:'tap',x:Math.round((b.left+b.right)/2),y:Math.round((b.top+b.bottom)/2)});
        await run({action:'text',text:'无线验证 中文 ✓'});await delay(400);
        const after=await run({action:'tree'});assert.ok(after.nodes.some((n:any)=>n.text==='无线验证 中文 ✓'));
        if(local.rootAuthorized) {
          const imeBefore=(await adb.args(serial,['settings','get','secure','default_input_method'])).stdout.toString().trim();
          await run({action:'text',mode:'root',text:' Root 输入 ✓'});
          const imeAfter=(await adb.args(serial,['settings','get','secure','default_input_method'])).stdout.toString().trim();
          assert.equal(imeAfter,imeBefore);
          const rootText=await run({action:'tree'});assert.ok(rootText.nodes.some((n:any)=>n.text==='无线验证 中文 ✓ Root 输入 ✓'));
        }
        await run({action:'key',key:'BACK'});return {unicodeVerified:true};
      }
      await run({action:'swipe',x:600,y:1800,endX:600,endY:700,durationMs:400});
    }
    throw new Error('Input field not reachable');
  });
  await step('local-viewer',async()=>{const view=await run({action:'viewer_start'});const url=new URL(view.url);const response=await fetch(url.origin+'/action',{method:'POST',headers:{'Content-Type':'application/json','X-Viewer-Token':url.hash.slice(1)},body:JSON.stringify({action:'screenshot'})});assert.equal(response.status,200);await run({action:'viewer_stop'});return {browserHttpVerified:true};});
  await step('compiled-mcp-without-adb',async()=>{
    const client=new Client({name:'wireless-device-verification',version:'1'});
    const transport=new StdioClientTransport({command:process.execPath,args:[path.join(root,'dist/server.js')],env:{...process.env,ANDROID_MCP_AUTO_SETUP:'0',ANDROID_MCP_ADB:path.join(config.stateDir,'adb-intentionally-unavailable.exe')} as Record<string,string>,stderr:'pipe'});
    try {
      await client.connect(transport);
      const status=await client.callTool({name:'android_wireless',arguments:{...target,action:'status'}});assert.ok(!status.isError);
      const screenshot=await client.callTool({name:'android_wireless',arguments:{...target,action:'screenshot'}});assert.ok(!screenshot.isError);
      assert.ok((screenshot.content as any[]).some(block=>block.type==='image' && block.mimeType==='image/jpeg'));
      return {adbExecutableUnavailable:true,mcpStatusAndImageVerified:true};
    } finally {await client.close();}
  });
  await step('pause-blocks-wireless',async()=>{
    // Return to the top of the companion before touching its pause switch.
    for(let i=0;i<4;i++)await adb.args(serial,['input','swipe','600','650','600','1900','200']);
    await tap('暂停 Agent 操作');
    try {await assert.rejects(run({action:'tap',x:20,y:20}),/paused|暂停/);await assert.rejects(rpcLan(address,target.port,target.token,{action:'screen'}),/暂停/);}
    finally {await tap('暂停 Agent 操作');}
  });
  await step('lan-read-permission',async()=>{
    await tap('读取状态、屏幕和控件');
    try {
      await assert.rejects(rpcLan(address,target.port,target.token,{action:'screen'}),/权限/);
      const restricted=await run({action:'status'});assert.equal(restricted.readRestricted,true);assert.equal(restricted.device,undefined);
      if(local.rootAuthorized) {const command=await run({action:'shell',mode:'root',command:'id'});assert.equal(command.exitCode,0);}
    }
    finally {await tap('读取状态、屏幕和控件');}
  });
  await step('lan-control-permission',async()=>{
    await tap('点击、滑动和文字输入');
    try {
      await assert.rejects(rpcLan(address,target.port,target.token,{action:'tap',x:20,y:20,mode:'accessibility'}),/权限/);
      if(local.rootAuthorized)await assert.rejects(rpcLan(address,target.port,target.token,{action:'tap',x:20,y:20,mode:'root'}),/权限/);
    }
    finally {await tap('点击、滑动和文字输入');}
  });
  await step('lan-shell-permission',async()=>{
    await tap('执行 Shizuku / Root 命令');
    try {await assert.rejects(rpcLan(address,target.port,target.token,{action:'shell',mode:'root',command:'id'}),/权限/);}
    finally {await tap('执行 Shizuku / Root 命令');}
  });
} catch(error) {console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
finally {
  if(previousServices!==undefined) {
    await adb.args(serial,previousServices==='null'?['settings','delete','secure','enabled_accessibility_services']:['settings','put','secure','enabled_accessibility_services',previousServices]);
    await adb.args(serial,previousEnabled==='null'?['settings','delete','secure','accessibility_enabled']:['settings','put','secure','accessibility_enabled',previousEnabled!]);
  }
  await wireless.close();await helper.close();
  await mkdir(config.artifactsDir,{recursive:true});
  const file=path.join(config.artifactsDir,'wireless-device-verification.json');
  await writeFile(file,JSON.stringify({at:new Date().toISOString(),serial,passed:!process.exitCode,scope:'ADB prepares the companion and system consent. Status, screenshots, UI control and browser requests use the direct Wi-Fi socket. Accessibility system settings are restored.',checks:results},null,2));
  console.log(`Evidence saved at ${file}`);
}
