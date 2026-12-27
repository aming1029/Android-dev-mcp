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
