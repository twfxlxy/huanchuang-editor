import type { Project } from '../core/contracts';

async function decode(dataUrl:string):Promise<HTMLImageElement>{return new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('作品含无法解码的图片，未替换当前作品。'));image.src=dataUrl;});}
export async function verifyWorkImages(project:Project):Promise<void>{for(const asset of project.assets)await decode(asset.dataUrl);if(project.referenceImage)await decode(project.referenceImage.dataUrl);}
export async function renderWorkThumbnail(project:Project):Promise<string>{
  const canvas=document.createElement('canvas');canvas.width=480;canvas.height=320;const ctx=canvas.getContext('2d');if(!ctx)throw new Error('无法生成作品缩略图。');
  ctx.fillStyle='#f3f2ee';ctx.fillRect(0,0,480,320);const overflow=project.surface.overflowMm||0,w=project.surface.widthMm+2*overflow,h=project.surface.heightMm+2*overflow,scale=Math.min(448/w,288/h),ox=(480-w*scale)/2,oy=(320-h*scale)/2;
  ctx.fillStyle='#fff';ctx.fillRect(ox,oy,w*scale,h*scale);ctx.save();ctx.beginPath();ctx.rect(ox,oy,w*scale,h*scale);ctx.clip();
  const assets=new Map(project.assets.map(a=>[a.id,a]));
  for(const p of [...project.placements].filter(v=>!v.hidden).sort((a,b)=>a.zIndex-b.zIndex)){const asset=assets.get(p.assetId);if(!asset)continue;const image=await decode(asset.dataUrl);ctx.save();ctx.translate(ox+(p.xMm+p.widthMm/2+overflow)*scale,oy+(p.yMm+p.heightMm/2+overflow)*scale);ctx.rotate((p.rotationDeg||0)*Math.PI/180);if(p.crop)ctx.drawImage(image,p.crop.x*image.naturalWidth,p.crop.y*image.naturalHeight,p.crop.width*image.naturalWidth,p.crop.height*image.naturalHeight,-p.widthMm*scale/2,-p.heightMm*scale/2,p.widthMm*scale,p.heightMm*scale);else ctx.drawImage(image,-p.widthMm*scale/2,-p.heightMm*scale/2,p.widthMm*scale,p.heightMm*scale);ctx.restore();}
  ctx.restore();return canvas.toDataURL('image/jpeg',.82);
}
