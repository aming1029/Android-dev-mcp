import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {z} from 'zod';
import {Wireless,wirelessSchema} from '../src/wireless.js';
import {WirelessViewers} from '../src/wireless-viewer.js';
import {DeviceLocks} from '../src/locks.js';
import {rpcLan} from '../src/helper.js';

test('wireless transport and operations validate authentication, pause, version and never replay mutations',async()=>{
  const token='a'.repeat(64),requests:any[]=[];
  const status={version:3,paused:false,rootAuthorized:false,shizukuAvailable:false,shizukuGranted:false,shizukuUid:-1,lastRequestAt:0,events:[],accessibilityEnabled:true};
  let failTap=false;
  const server=createServer(socket=>{
    let buffer='';socket.setEncoding('utf8');
    socket.on('data',chunk=>{
      buffer+=chunk;if(!buffer.includes('\n'))return;
      const input=JSON.parse(buffer);requests.push(input);
      if(input.action==='tap'&&failTap) {socket.destroy();return;}
      const response=input.token!==token?{ok:false,error:'Authentication failed'}:{ok:true,result:input.action==='status'?status:input.action==='screen'?{data:'/9j/AA==',mimeType:'image/jpeg',width:100,height:200,displayWidth:200,displayHeight:400,coordinateScaleX:2,coordinateScaleY:2}:input};
      const encoded=JSON.stringify(response)+'\n';socket.write(encoded.slice(0,11));socket.end(encoded.slice(11));
    });
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();assert.ok(address && typeof address!=='string');
  const dir=await mkdtemp(path.join(tmpdir(),'wireless-'));
  const wireless=new Wireless(new DeviceLocks(dir)),target={host:'127.0.0.1',port:address.port,token};
  const args=(value:Record<string,unknown>)=>z.object(wirelessSchema).parse({...target,...value});
  try {
    await assert.rejects(rpcLan(target.host,target.port,'b'.repeat(64),{action:'status'}),/Authentication/);
    const image=await wireless.run(args({action:'screenshot'}));assert.equal(image.screenshot.coordinateScaleX,2);assert.equal(image.image.mimeType,'image/jpeg');
    await wireless.run(args({action:'tap',x:12,y:34}));assert.equal(requests.at(-1).mode,'accessibility');
    status.paused=true;
    const count=requests.length;await assert.rejects(wireless.run(args({action:'tap',x:12,y:34})),/paused/);assert.equal(requests.length,count+1);
    status.paused=false;status.version=2;
    await assert.rejects(wireless.run(args({action:'tree'})),/version mismatch/);status.version=3;
    failTap=true;
    const before=requests.filter(r=>r.action==='tap').length;
    await assert.rejects(wireless.run(args({action:'tap',x:12,y:34})),/closed/);
    assert.equal(requests.filter(r=>r.action==='tap').length,before+1);
    await assert.rejects(wireless.run(args({action:'shell',command:'id'})),/Shizuku|Root/);
    assert.throws(()=>args({action:'tap',x:-1,y:0}));
    await assert.rejects(wireless.run(args({action:'swipe',x:1,y:2})),/endX/);
  } finally {await wireless.close();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(dir,{recursive:true,force:true});}
});

test('local wireless viewer requires its capability, rejects cross origin and confines browser actions to its phone',async()=>{
  const calls:any[]=[];
  const target={host:'192.168.1.2',port:37891,token:'a'.repeat(64)};
  const viewers=new WirelessViewers(async(phone,input)=>{calls.push({phone,input});return {committed:true};});
  try {
    const result=await viewers.start(target,'auto'),url=new URL(result.url);
    const headers={'Content-Type':'application/json','X-Viewer-Token':url.hash.slice(1)};
    const request=(body:unknown,extra:Record<string,string>={})=>fetch(url.origin+'/action',{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)});
    assert.equal((await fetch(url.origin+'/action',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
    assert.equal((await request({action:'tap',x:1,y:2},{Origin:'https://other.invalid'})).status,403);
    assert.equal((await request({action:'shell',command:'id'})).status,400);
    const response=await request({action:'text',text:'中文输入 ✓',host:'other.invalid',token:'bad',mode:'root'});
    assert.equal(response.status,200);assert.deepEqual(calls[0],{phone:target,input:{action:'text',mode:'auto',text:'中文输入 ✓'}});
    const page=await fetch(url.origin);assert.equal(page.status,200);const html=await page.text();assert.ok(!html.includes(target.token));assert.ok(!html.includes(url.hash.slice(1)));
    assert.match(page.headers.get('content-security-policy')!,/frame-ancestors 'none'/);
    await viewers.stop(target);await assert.rejects(fetch(url.origin));
  } finally {await viewers.close();}
});

test('wireless RPC rejects incomplete envelopes, excessive response sizes and a silent peer',async()=>{
  let response='';
  const server=createServer(socket=>socket.on('data',()=>{if(response)socket.end(response);}));
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();assert.ok(address && typeof address!=='string');
  try {
    for(const envelope of [{ok:true},{ok:'yes',result:1},{ok:false,error:7}]) {
      response=JSON.stringify(envelope)+'\n';await assert.rejects(rpcLan('127.0.0.1',address.port,'secret',{action:'status'}),/protocol/);
    }
    response='x'.repeat(12*1024*1024+1)+'\n';await assert.rejects(rpcLan('127.0.0.1',address.port,'secret',{action:'screen'}),/too large/);
    response='';await assert.rejects(rpcLan('127.0.0.1',address.port,'secret',{action:'status'},100),/timed out/);
  } finally {await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
