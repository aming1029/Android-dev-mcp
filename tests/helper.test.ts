import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {rpc} from '../src/helper.js';
test('helper RPC authenticates requests and propagates denial and connection closure',async()=>{
  const server=createServer(socket=>{
    let buffer='';socket.setEncoding('utf8');
    socket.on('data',data=>{
      buffer+=data;
      if(!buffer.includes('\n'))return;
      const input=JSON.parse(buffer);
      if(input.action==='close'){socket.destroy();return;}
      const response=input.token==='secret'?{ok:true,result:{paused:false}}:{ok:false,error:'Authentication failed'};
      socket.end(JSON.stringify(response)+'\n');
    });
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();if(!address || typeof address==='string')throw new Error('No port');
  try {
    assert.deepEqual(await rpc(address.port,'secret',{action:'status'}),{paused:false});
    await assert.rejects(rpc(address.port,'wrong',{action:'status'}),/Authentication/);
    await assert.rejects(rpc(address.port,'secret',{action:'close'}),/closed/);
  } finally {await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

test('helper RPC rejects malformed response envelopes instead of treating truthy fields as success',async()=>{
  let response:unknown;
  const server=createServer(socket=>socket.on('data',()=>socket.end(JSON.stringify(response)+'\n')));
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();if(!address || typeof address==='string')throw new Error('No port');
  try {
    for(response of [{ok:'yes',result:123},{ok:true},{ok:false,error:7},[],null]) {
      await assert.rejects(rpc(address.port,'secret',{action:'status'}),/protocol|response/i);
    }
  } finally {await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

test('helper RPC enforces a timeout when a connected peer sends no response',async()=>{
  const server=createServer(socket=>{socket.on('data',()=>{});});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();if(!address || typeof address==='string')throw new Error('No port');
  try {await assert.rejects(rpc(address.port,'secret',{action:'status'},100),/timed out/i);}
  finally {await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
