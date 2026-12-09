import * as T from 'three';
// Original procedural surface textures. Their repeat is tied to metres, not room size.
export function surface(kind:'tile'|'floor'|'wood',width:number,height:number){
 const c=document.createElement('canvas');c.width=c.height=256;const ctx=c.getContext('2d')!;
 let seed=1247;const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296};
 const pixels=ctx.createImageData(256,256);
 for(let y=0;y<256;y++)for(let x=0;x<256;x++){
  const i=(y*256+x)*4;
  let rgb:number[];
  if(kind==='wood'){
   const grain=Math.sin(x*.29+Math.sin(y*.021)*1.8)+.35*Math.sin(x*.92+Math.sin(y*.037));
   const n=rand()*3;rgb=[179+grain*7+n,142+grain*6+n,95+grain*5+n];
  }else{
   const edge=Math.min(x,y,255-x,255-y);const noise=(rand()-.5)*(kind==='floor'?5:1.5);
   const base=kind==='tile'?[232,233,224]:[214,204,184];
   rgb=base.map(v=>v+noise-(edge<1?32:edge<2?14:0));
  }
  for(let j=0;j<3;j++)pixels.data[i+j]=rgb[j];pixels.data[i+3]=255;
 }
 ctx.putImageData(pixels,0,0);
 const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;map.wrapS=map.wrapT=T.RepeatWrapping;
 const size=kind==='tile'?.3:kind==='floor'?.6:.65;map.repeat.set(width/size,height/size);map.anisotropy=8;
 return new T.MeshStandardMaterial({map,roughness:kind==='tile'?.45:kind==='floor'?.76:.65});
}
