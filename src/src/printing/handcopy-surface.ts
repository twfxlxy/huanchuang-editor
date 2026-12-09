import type { Asset, Placement, Project } from '../core/contracts';
import { placementBounds } from '../core/rotation';
import { activeVariant, placementMatchesVariant } from '../core/variants';
import { loadImage } from '../ui/canvas';

/** Make a print-only copy. A strip extending past the A4 boundary remains editable on screen. */
export async function printableHandcopy(view: Project): Promise<Project> {
  const { widthMm: paperW, heightMm: paperH } = view.surface;
  const sources = new Map(view.assets.map(asset => [asset.id, asset]));
  const assets = [...view.assets];
  const placements: Placement[] = [];
  let changed = false;
  for (const p of view.placements) {
    if (!placementMatchesVariant(p, activeVariant(view)) || (p.hidden && p.includeInLineArt)) continue;
    const box = placementBounds(p);
    const left = Math.max(0, box.xMm), right = Math.min(paperW, box.xMm + box.widthMm);
    const top = Math.max(0, box.yMm), bottom = Math.min(paperH, box.yMm + box.heightMm);
    if (right <= left || bottom <= top) { changed = true; continue; }
    const atHome = Math.abs(left - box.xMm) < .001 && Math.abs(top - box.yMm) < .001
      && Math.abs(right-left-box.widthMm) < .001 && Math.abs(bottom-top-box.heightMm) < .001;
    const sheet = p.role === 'bottom';
    if (atHome && (!sheet || (p.xMm === 0 && p.yMm === 0 && !p.rotationDeg && p.widthMm === paperW && p.heightMm === paperH))) {
      placements.push(p); continue;
    }
    changed = true;
    const source = sources.get(p.assetId);
    if (!source) throw Error('打印素材缺失');
    const image = await loadImage(source.dataUrl);
    const crop = p.crop || {x:0,y:0,width:1,height:1};
    const density = Math.max(source.pixelWidth * crop.width / p.widthMm, source.pixelHeight * crop.height / p.heightMm);
    const x = sheet ? 0 : left, y = sheet ? 0 : top;
    const w = sheet ? paperW : right-left, h = sheet ? paperH : bottom-top;
    const scale = Math.min(density, 8192 / Math.max(w,h));
    const bitmap = document.createElement('canvas');
    bitmap.width = Math.max(1,Math.round(w * scale)); bitmap.height = Math.max(1,Math.round(h * scale));
    const ctx = bitmap.getContext('2d', {willReadFrequently:true});
    if (!ctx) throw Error('无法生成纸内图像');
    ctx.scale(bitmap.width / w, bitmap.height / h);
    ctx.translate(p.xMm + p.widthMm/2-x, p.yMm + p.heightMm/2-y);
    ctx.rotate((p.rotationDeg || 0)*Math.PI/180);
    ctx.drawImage(image, crop.x*image.width, crop.y*image.height, crop.width*image.width, crop.height*image.height,
      -p.widthMm/2,-p.heightMm/2,p.widthMm,p.heightMm);
    const rgba=ctx.getImageData(0,0,bitmap.width,bitmap.height).data;
    let visible=false;
    for (let i=3;i<rgba.length;i+=4) if (rgba[i]) { visible=true;break; }
    if (!visible) continue;
    const asset:Asset = {...source,id:'paper-'+p.id,name:source.name,dataUrl:bitmap.toDataURL('image/png'),
      mime:'image/png',pixelWidth:bitmap.width,pixelHeight:bitmap.height,suggestedWidthMm:w};
    assets.push(asset);
    placements.push({...p,assetId:asset.id,xMm:x,yMm:y,widthMm:w,heightMm:h,rotationDeg:0,crop:undefined,fullPage:sheet});
  }
  return {...view,assets,placements,manualPrintLayout:changed ? undefined : view.manualPrintLayout};
}
