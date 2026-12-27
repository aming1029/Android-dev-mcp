import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseDevices, selectDevice, shellQuote, parseUi, findNode, parseMemory, parseGfx} from '../src/core.js';

test('device selection refuses ambiguous devices and distinguishes unauthorized and offline', () => {
  const devices = parseDevices('List of devices attached\r\nabc device product:vermeer model:K70 transport_id:4\r\ndef unauthorized\r\nghi offline\r\n');
  assert.deepEqual(devices, [{serial:'abc',state:'device',product:'vermeer',model:'K70'}, {serial:'def',state:'unauthorized'}, {serial:'ghi',state:'offline'}]);
  assert.equal(selectDevice(devices).serial, 'abc');
  assert.throws(() => selectDevice([...devices,{serial:'other',state:'device'}]), /multiple|多个/i);
  assert.throws(() => selectDevice(devices, 'def'), /unauthorized/);
  assert.throws(() => selectDevice(devices, 'missing'), /missing/);
});

test('shell arguments stay a single literal even with apostrophes and substitutions', () => {
  assert.equal(shellQuote("hello ' $(id); 世界"), "'hello '\\'' $(id); 世界'");
});

test('UI parser keeps nested nodes, empty labels, escaped text and bounds for coordinate actions', () => {
  const nodes = parseUi('<?xml version="1.0"?><hierarchy><node text="" resource-id="root" class="Frame" content-desc="" clickable="false" enabled="true" bounds="[0,0][1080,2400]"><node text="保存 &amp; 退出" resource-id="app:id/save" class="Button" content-desc="保存" clickable="true" enabled="true" bounds="[10,20][210,120]"/><node text="保存 &amp; 退出" resource-id="other" class="Button" content-desc="" clickable="true" enabled="false" bounds="[10,130][210,230]"/></node></hierarchy>');
  assert.equal(nodes.length,3);
  assert.deepEqual(findNode(nodes,{resourceId:'app:id/save'}).bounds,[10,20,210,120]);
  assert.equal(findNode(nodes,{description:'保存'}).text,'保存 & 退出');
  assert.throws(() => findNode(nodes,{text:'保存 & 退出'}), /ambiguous|多个/i);
  assert.throws(() => findNode(nodes,{text:'absent'}), /not found|未找到/i);
});

test('metrics preserve unsupported values and report measured frame jank without inventing FPS', () => {
  assert.deepEqual(parseMemory(' TOTAL PSS: 45678 TOTAL RSS: 123456'), {totalPssKb:45678});
  assert.deepEqual(parseMemory(' TOTAL 9876 111 222 333'), {totalPssKb:9876});
  assert.deepEqual(parseMemory('permission denied'), {totalPssKb:null});
  assert.deepEqual(parseGfx('Total frames rendered: 200\nJanky frames: 10 (5.00%)'),{totalFrames:200,jankyFrames:10,jankPercent:5});
  assert.deepEqual(parseGfx('No process found'),{totalFrames:null,jankyFrames:null,jankPercent:null});
});
