import type { Project } from '../core/contracts';

export interface ClassroomArtwork { canvas:HTMLCanvasElement; widthMm:number; heightMm:number; warnings:string[]; dispose():void }
function abortError(){return new DOMException('预览已关闭','AbortError')}
function decode(src:string,signal?:AbortSignal):Promise<HTMLImageElement>{
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(abortError());return;}
    const image=new Image();
    const finish=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);image.onload=null;image.onerror=null;};
    const abort=()=>{finish();image.src='';reject(abortError());};
    const timer=setTimeout(()=>{finish();image.src='';reject(new Error('图片读取超时'));},15000);
    signal?.addEventListener('abort',abort,{once:true});
    image.onload=()=>{finish();resolve(image)};
    image.onerror=()=>{finish();reject(new Error('图片无法解码'))};
    image.src=src;
  });
}
/** Preview only: original assets and PDF data are never replaced by this raster. */
export async function buildClassroomArtwork(project:Project,maxEdgePx=2048,signal?:AbortSignal):Promise<ClassroomArtwork>{
  const o=project.surface.overflowMm||0,widthMm=project.surface.widthMm+2*o,heightMm=project.surface.heightMm+2*o;
  if(![widthMm,heightMm].every(v=>Number.isFinite(v)&&v>0))throw new Error('作品尺寸无效，无法生成空间预览');
  const cap=Math.max(1,Math.min(4096,Math.floor(maxEdgePx))),scale=Math.min(cap/widthMm,cap/heightMm,3);
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(widthMm*scale));canvas.height=Math.max(1,Math.round(heightMm*scale));
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('当前设备无法生成素材预览');
  // Independent X/Y conversion compensates raster rounding; the world plane stays exact mm.
  const sx=canvas.width/widthMm,sy=canvas.height/heightMm;
  ctx.scale(sx,sy);ctx.translate(o,o);
  const warnings:string[]=[],assets=new Map(project.assets.map(a=>[a.id,a]));
  try{
    for(const p of [...project.placements].filter(v=>!v.hidden).sort((a,b)=>a.zIndex-b.zIndex)){
      if(signal?.aborted)throw abortError();
      const asset=assets.get(p.assetId);
      if(!asset){warnings.push(`缺少素材：${p.assetId}`);continue;}
      let image:HTMLImageElement;
      try{image=await decode(asset.dataUrl,signal)}catch(error){if(signal?.aborted)throw error;warnings.push(`「${asset.name}」读取失败，预览中暂未显示`);continue;}
      ctx.save();ctx.translate(p.xMm+p.widthMm/2,p.yMm+p.heightMm/2);ctx.rotate((p.rotationDeg||0)*Math.PI/180);
      if(p.crop)ctx.drawImage(image,p.crop.x*image.naturalWidth,p.crop.y*image.naturalHeight,p.crop.width*image.naturalWidth,p.crop.height*image.naturalHeight,-p.widthMm/2,-p.heightMm/2,p.widthMm,p.heightMm);
      else ctx.drawImage(image,-p.widthMm/2,-p.heightMm/2,p.widthMm,p.heightMm);
      ctx.restore();image.src='';
    }
    if(signal?.aborted)throw abortError();
    return {canvas,widthMm,heightMm,warnings,dispose(){canvas.width=canvas.height=1}};
  }catch(error){canvas.width=canvas.height=1;throw error;}
}
