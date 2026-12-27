import sharp from 'sharp';
export async function compareImages(actual:string,baseline:string,tolerance=0.01):Promise<{passed:boolean;differentFraction:number;width:number;height:number}> {
  const [a,b]=await Promise.all([sharp(actual).toColourspace('srgb').removeAlpha().raw().toBuffer({resolveWithObject:true}),sharp(baseline).toColourspace('srgb').removeAlpha().raw().toBuffer({resolveWithObject:true})]);
  if(a.info.width!==b.info.width || a.info.height!==b.info.height)throw new Error('Screenshot dimensions differ from the baseline');
  let different=0;
  for(let i=0;i<a.data.length;i+=3)if(Math.max(Math.abs(a.data[i]!-b.data[i]!),Math.abs(a.data[i+1]!-b.data[i+1]!),Math.abs(a.data[i+2]!-b.data[i+2]!))>16)different++;
  const differentFraction=different/(a.info.width*a.info.height);
  return {passed:differentFraction<=tolerance,differentFraction,width:a.info.width,height:a.info.height};
}
