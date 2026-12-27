import sharp from 'sharp';
export interface ImageRegion {left:number;top:number;width:number;height:number}
export interface ImageOptions {region?:ImageRegion;ignoreRegions?:ImageRegion[];diffPath?:string}
export async function compareImages(actual:string,baseline:string,tolerance=0.01,options:ImageOptions={}):Promise<{passed:boolean;differentFraction:number;width:number;height:number;diffPath?:string}> {
  const [a,b]=await Promise.all([sharp(actual).toColourspace('srgb').removeAlpha().raw().toBuffer({resolveWithObject:true}),sharp(baseline).toColourspace('srgb').removeAlpha().raw().toBuffer({resolveWithObject:true})]);
  if(a.info.width!==b.info.width || a.info.height!==b.info.height)throw new Error('Screenshot dimensions differ from the baseline');
  const width=a.info.width,height=a.info.height;
  const region=options.region ?? {left:0,top:0,width,height},ignored=options.ignoreRegions ?? [];
  for(const rect of [region,...ignored])if(![rect.left,rect.top,rect.width,rect.height].every(Number.isInteger) || rect.left<0 || rect.top<0 || rect.width<1 || rect.height<1 || rect.left+rect.width>width || rect.top+rect.height>height)throw new Error('Image region is outside image bounds');
  let different=0,compared=0;
  const diff=options.diffPath?Buffer.from(a.data):undefined;
  for(let y=region.top;y<region.top+region.height;y++)for(let x=region.left;x<region.left+region.width;x++) {
    if(ignored.some(rect=>x>=rect.left && x<rect.left+rect.width && y>=rect.top && y<rect.top+rect.height))continue;
    compared++;const i=(y*width+x)*3;
    if(Math.max(Math.abs(a.data[i]!-b.data[i]!),Math.abs(a.data[i+1]!-b.data[i+1]!),Math.abs(a.data[i+2]!-b.data[i+2]!))>16) {different++;if(diff){diff[i]=255;diff[i+1]=0;diff[i+2]=128;}}
  }
  if(!compared)throw new Error('No pixels remain to compare');
  if(diff && options.diffPath)await sharp(diff,{raw:{width,height,channels:3}}).png().toFile(options.diffPath);
  const differentFraction=different/compared;
  return {passed:differentFraction<=tolerance,differentFraction,width,height,...(options.diffPath?{diffPath:options.diffPath}:{})};
}
