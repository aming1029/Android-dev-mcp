import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import sharp from 'sharp';
import {compareImages} from '../src/images.js';
test('visual assertions fail on changed pixels and on mismatched dimensions',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-images-'));
  try {
    const white=path.join(dir,'white.png'), black=path.join(dir,'black.png'), smaller=path.join(dir,'small.png');
    await sharp({create:{width:10,height:10,channels:3,background:'white'}}).png().toFile(white);
    await sharp({create:{width:10,height:10,channels:3,background:'black'}}).png().toFile(black);
    await sharp({create:{width:5,height:5,channels:3,background:'white'}}).png().toFile(smaller);
    assert.deepEqual(await compareImages(white,white),{passed:true,differentFraction:0,width:10,height:10});
    assert.equal((await compareImages(white,black)).passed,false);
    assert.equal((await compareImages(white,black)).differentFraction,1);
    await assert.rejects(compareImages(white,smaller),/dimensions/i);
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('image masks exclude dynamic pixels while regional comparisons still catch layout changes',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'android-mcp-regions-'));
  try {
    const baseline=path.join(dir,'baseline.png'),actual=path.join(dir,'actual.png'),diffPath=path.join(dir,'diff.png');
    await sharp({create:{width:10,height:10,channels:3,background:'white'}}).png().toFile(baseline);
    const raw=Buffer.alloc(300,255);raw.fill(0,0,30);raw.fill(0,3*(5*10+5),3*(5*10+6));
    await sharp(raw,{raw:{width:10,height:10,channels:3}}).png().toFile(actual);
    const result=await compareImages(actual,baseline,0,{ignoreRegions:[{left:0,top:0,width:10,height:1}],diffPath});
    assert.equal(result.passed,false);assert.equal(result.differentFraction,1/90);
    assert.equal((await sharp(diffPath).metadata()).width,10);
    assert.equal((await compareImages(actual,baseline,0,{region:{left:0,top:1,width:4,height:4}})).passed,true);
    await assert.rejects(compareImages(actual,baseline,0,{ignoreRegions:[{left:0,top:0,width:10,height:10}]}),/No pixels/);
    await assert.rejects(compareImages(actual,baseline,0,{region:{left:9,top:0,width:2,height:2}}),/bounds/);
  } finally {await rm(dir,{recursive:true,force:true});}
});
