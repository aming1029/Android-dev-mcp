import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseForeground,assertForeground,observationFingerprint} from '../src/observation.js';

test('foreground checks reject a background resumed activity when another app owns focus',()=>{
  const state=parseForeground('mCurrentFocus=Window{abc u0 dev.other/.Main}\nmFocusedApp=ActivityRecord{def u0 dev.other/.Main t2}',
    'mResumedActivity: ActivityRecord{a u0 dev.target/.Main t1}\ntopResumedActivity=ActivityRecord{b u0 dev.other/.Main t2}');
  assert.equal(state.packageName,'dev.other');
  assert.throws(()=>assertForeground(state,'dev.target'),/Foreground mismatch/);
  assertForeground(state,'dev.other');
});

test('unknown or ambiguous focused windows never pass a foreground assertion',()=>{
  for(const windows of ['mCurrentFocus=null','mCurrentFocus=Window{a u0 dev.target/.Main}\nmCurrentFocus=Window{b u0 dev.other/.Main}']) {
    const state=parseForeground(windows,'mResumedActivity: ActivityRecord{x u0 dev.target/.Main}');
    assert.equal(state.packageName,null);
    assert.throws(()=>assertForeground(state,'dev.target'),/Foreground/);
  }
});

test('observation fingerprints change with device, focus and UI state',()=>{
  const a={serial:'one',foreground:{packageName:'dev.target',component:'dev.target/.Main'},nodes:[{text:'0'}]};
  assert.equal(observationFingerprint(a),observationFingerprint({...a}));
  for(const changed of [{...a,serial:'two'},{...a,nodes:[{text:'1'}]},{...a,foreground:{packageName:'dev.other',component:'dev.other/.Main'}}])assert.notEqual(observationFingerprint(a),observationFingerprint(changed));
});

test('projection virtual displays do not obscure default display focus and cannot substitute for it',()=>{
  const focused='mCurrentFocus=Window{a u0 dev.target/.Main}';
  const state=parseForeground(`Display: mDisplayId=8\nmCurrentFocus=null\nmInputMethodWindow=null  Display: mDisplayId=0 (organized)\n${focused}`,'');
  assertForeground(state,'dev.target');
  assert.equal(parseForeground(`Display: mDisplayId=0\nmCurrentFocus=null\nDisplay: mDisplayId=8\n${focused}`,'').packageName,null);
});
