import type { PaperPreset, Placement, PrintPage, PrintPageItem, PrintPlanResult, PrintScaleAdjustment, PrintSettings, PrintTile, Project } from './contracts.ts';
import { touch } from './project.ts';
import { activeVariant, placementMatchesVariant } from './variants.ts';

const EPS = 0.000001;
export const PRINT_FOOTER_MM = 10;
/** Shared strip between neighbouring blocks of a split item. */
export const TILE_OVERLAP_MM = 10;
/** Guard against accidental giant splits (e.g. a wall-size image onto A4). */
export const MAX_TILES_PER_ITEM = 64;
export const PAPER_PRESETS: PaperPreset[] = [
  { id: 'a4', label: 'A4', widthMm: 210, heightMm: 297 },
  { id: 'a3', label: 'A3', widthMm: 297, heightMm: 420 },
  { id: 'zhengdu-4k', label: '正度 4 开', widthMm: 390, heightMm: 540 },
  { id: 'zhengdu-8k', label: '正度 8 开', widthMm: 270, heightMm: 390 },
  { id: '600x900', label: '60 × 90 cm', widthMm: 600, heightMm: 900 },
];
export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  paperId: 'a4', paperLabel: 'A4', widthMm: 210, heightMm: 297,
  marginMm: 5, gapMm: 3, allowRotation: true,
};

export function validatePrintSettings(settings: PrintSettings): string | null {
  const { widthMm: w, heightMm: h, marginMm: m, gapMm: g } = settings;
  if (![w,h,m,g].every(Number.isFinite) || w <= 0 || h <= 0 || m < 0 || g < 0
    || !Number.isFinite(w*h) || w - m*2 < .01 || h - m*2 - PRINT_FOOTER_MM < .01)
    return '纸张须留有可打印宽高，扣除页边距和底部 10 mm 说明区后仍需大于零';
  if (typeof settings.paperId !== 'string' || !settings.paperId.trim()
    || typeof settings.paperLabel !== 'string' || !settings.paperLabel.trim()
    || typeof settings.allowRotation !== 'boolean') return '打印纸张设置无效';
  return null;
}

export function setPrintSettings(project: Project, changes: Partial<PrintSettings>): Project {
  const printSettings = { ...project.printSettings, ...changes };
  const error = validatePrintSettings(printSettings);
  if (error) throw new Error(error);
  return touch(project, { printSettings });
}

export interface PrintRequestOptions {
  selectedPlacementIds?: string[];
  settings?: Partial<PrintSettings>;
  shrinkOversized?: boolean;
  /** 1.0.1: split items that cannot fit one sheet into overlapped blocks at 100% size. */
  splitOversized?: boolean;
}

export interface TileGrid { cols: number; rows: number; tileWidthMm: number; tileHeightMm: number; count: number }
/** Fewest equal blocks (prefers two) whose unrotated or rotated size fits the usable area. */
export function planTileGrid(widthMm: number, heightMm: number, usableWidthMm: number, usableHeightMm: number, allowRotation: boolean, overlapMm = TILE_OVERLAP_MM): TileGrid | null {
  const boxes: Array<[number, number]> = [[usableWidthMm, usableHeightMm]];
  if (allowRotation) boxes.push([usableHeightMm, usableWidthMm]);
  const span = (length: number, room: number) => length <= room + EPS ? 1 : Math.ceil((length - overlapMm) / (room - overlapMm) - EPS);
  let best: (TileGrid & { seam: number }) | null = null;
  for (const [a, b] of boxes) {
    if (a <= overlapMm || b <= overlapMm) continue;
    const cols = span(widthMm, a), rows = span(heightMm, b), count = cols * rows;
    const tileWidthMm = (widthMm + (cols - 1) * overlapMm) / cols, tileHeightMm = (heightMm + (rows - 1) * overlapMm) / rows;
    if (tileWidthMm > a + EPS || tileHeightMm > b + EPS) continue;
    const seam = (cols - 1) * heightMm + (rows - 1) * widthMm;
    if (!best || count < best.count || (count === best.count && seam < best.seam - EPS)) best = { cols, rows, tileWidthMm, tileHeightMm, count, seam };
  }
  if (!best) return null;
  const { seam: _seam, ...grid } = best;
  return grid;
}
/** Stable identity of one printed block: the placement id, plus #part for split items. */
export function printInstanceId(item: Pick<PrintPageItem, 'placementId' | 'tile'>): string {
  return item.tile ? `${item.placementId}#${item.tile.part}` : item.placementId;
}
export function placementLabel(project: Project, placementId: string): string {
  return String(project.placements.findIndex(item => item.id === placementId) + 1).padStart(2, '0');
}

interface Rect { x: number; y: number; w: number; h: number }
interface Piece { item: Placement; index: number; w: number; h: number; scale: number; name: string; tile?: PrintTile }
interface Packed { piece: Piece; x: number; y: number; rotated: boolean }
interface Bin { free: Rect[]; items: Packed[] }

export function planPrint(project: Project, options: PrintRequestOptions = {}): PrintPlanResult {
  const settings = { ...project.printSettings, ...options.settings };
  const error = validatePrintSettings(settings);
  const fail = (message: string, oversized: PrintScaleAdjustment[] = [], reason: 'empty'|'invalid'|'oversized' = 'invalid'): PrintPlanResult => ({ ok:false,reason,message,oversized });
  if (error) return fail(error);
  const variant = activeVariant(project);
  const printable = project.placements.filter(item => placementMatchesVariant(item, variant));
  const selected = (options.selectedPlacementIds ?? printable.filter(item=>!item.hidden).map(item=>item.id))
    .filter(id => !project.variants?.length || printable.some(item=>item.id===id));
  if (!selected.length) return fail('请选择至少一个要打印的素材；参考图不会打印', [], 'empty');
  if (new Set(selected).size !== selected.length) return fail('打印选择中有重复实例编号，请重新选择');
  const byId = new Map(project.placements.map(item=>[item.id,item]));
  if (selected.some(id=>!byId.has(id))) return fail('所选素材已被移除，请重新选择；没有忽略任何选中项');
  const items = selected.map(id=>byId.get(id)!);
  const assets = new Map(project.assets.map(asset=>[asset.id,asset]));
  if (items.some(item=>!assets.has(item.assetId)||![item.widthMm,item.heightMm].every(v=>Number.isFinite(v)&&v>0))) return fail('所选素材的图片或实际尺寸无效');
  const fullPageItems=items.filter(item=>item.fullPage);
  for(const item of fullPageItems)if(item.role!=='bottom'||Math.abs(item.widthMm-settings.widthMm)>EPS||Math.abs(item.heightMm-settings.heightMm)>EPS||item.rotationDeg){return fail(`「${assets.get(item.assetId)!.name}」整页底纸必须与纸张同尺寸且不旋转`)}
  const packingItems=items.filter(item=>!item.fullPage);
  const uw = settings.widthMm-settings.marginMm*2;
  const uh = settings.heightMm-settings.marginMm*2-PRINT_FOOTER_MM;
  const fits = (w:number,h:number)=>(w<=uw+EPS&&h<=uh+EPS)||(settings.allowRotation&&h<=uw+EPS&&w<=uh+EPS);
  const adjustments: PrintScaleAdjustment[]=[];
  const pieces:Piece[]=[];
  const tooMany:string[]=[];
  for(const [index,item] of packingItems.entries()){
    const name=assets.get(item.assetId)!.name;
    if(fits(item.widthMm,item.heightMm)){pieces.push({item,index,w:item.widthMm,h:item.heightMm,scale:1,name});continue}
    if(options.splitOversized&&!options.shrinkOversized){
      const grid=planTileGrid(item.widthMm,item.heightMm,uw,uh,settings.allowRotation);
      if(!grid||grid.count>MAX_TILES_PER_ITEM){tooMany.push(name);continue}
      const label=placementLabel(project,item.id);
      for(let row=0;row<grid.rows;row++)for(let col=0;col<grid.cols;col++){
        const tile:PrintTile={label,part:row*grid.cols+col+1,count:grid.count,col,row,cols:grid.cols,rows:grid.rows,
          offsetXMm:col*(grid.tileWidthMm-TILE_OVERLAP_MM),offsetYMm:row*(grid.tileHeightMm-TILE_OVERLAP_MM),
          fullWidthMm:item.widthMm,fullHeightMm:item.heightMm,overlapMm:TILE_OVERLAP_MM};
        pieces.push({item,index,w:grid.tileWidthMm,h:grid.tileHeightMm,scale:1,name,tile});
      }
      continue;
    }
    const upright=Math.min(uw/item.widthMm,uh/item.heightMm);
    const sideways=settings.allowRotation?Math.min(uw/item.heightMm,uh/item.widthMm):0;
    const scale=Math.min(1,Math.max(upright,sideways));
    adjustments.push({placementId:item.id,name,originalWidthMm:item.widthMm,originalHeightMm:item.heightMm,widthMm:item.widthMm*scale,heightMm:item.heightMm*scale,scale});
    pieces.push({item,index,w:item.widthMm*scale,h:item.heightMm*scale,scale,name});
  }
  if(tooMany.length) return fail(`${tooMany.join('、')} 需要切成 ${MAX_TILES_PER_ITEM} 块以上，已停止分块。请换更大纸张或只对本次打印缩小。`);
  if(adjustments.length&&!options.shrinkOversized) return fail(`${adjustments.length} 个素材单独一页仍放不下。请选择更大纸张、分块拼接打印，或明确允许仅缩小这些超大素材；作品尺寸不会改变。`,adjustments,'oversized');
  let best:Bin[]|undefined,bestExtent=Infinity;
  if(pieces.length){
  const expandedLineSet = pieces.some(p => p.item.includeInLineArt && !p.item.hidden);
  const paddedArea = pieces.reduce((total,p) => total + (p.w+settings.gapMm)*(p.h+settings.gapMm),0);
  const minimumBins = Math.ceil(paddedArea / ((uw+settings.gapMm)*(uh+settings.gapMm)) - EPS);
  // Additional real-size line sheets often fill the last few millimetres of an A4.
  // Try stable variations of large-first ordering only when the normal pack has a spare page to recover.
  const attempts = expandedLineSet && pieces.length<=96 ? 1024 : 4;
  for(let ordering=0;ordering<attempts;ordering++){
    if(ordering>=4 && best && best.length<=minimumBins) break;
    const rank = new Map<Piece,number>();
    if(ordering>=4){
      let seed=ordering*9949+7;
      for(const piece of pieces){
        seed=(Math.imul(1664525,seed)+1013904223)>>>0;
        const {w,h}=piece;
        const size=[w*h,Math.max(w,h),Math.min(w,h),w+h,w,h][ordering%6];
        rank.set(piece,size*(0.67+0.66*seed/4294967296));
      }
    }
    for(let scoring=0;scoring<4;scoring++){
    const sorted=[...pieces].sort((a,b)=>{
      const score=(p:Piece)=>ordering===0?p.w*p.h:ordering===1?Math.max(p.w,p.h):ordering===2?Math.min(p.w,p.h):p.w+p.h;
      const priority=ordering<4 ? score(b)-score(a) : rank.get(b)!-rank.get(a)!;
      return priority||(b.w*b.h-a.w*a.h)||a.index-b.index||(a.tile?.part??0)-(b.tile?.part??0);
    });
    const bins:Bin[]=[];
    for(const piece of sorted){
      let choice: {bin:number;rect:Rect;rotated:boolean;score:number[]}|undefined;
      const search=(bin:Bin,index:number)=>{
        for(const rect of bin.free)for(const rotated of settings.allowRotation?[false,true]:[false]){
          const w=(rotated?piece.h:piece.w)+settings.gapMm,h=(rotated?piece.w:piece.h)+settings.gapMm;
          if(w>rect.w+EPS||h>rect.h+EPS)continue;
          const short=Math.min(rect.w-w,rect.h-h),area=rect.w*rect.h-w*h;
          const score=[scoring===0?short:scoring===1?area:scoring===2?rect.x+w:rect.y+h,scoring===0?area:short,index,rect.y,rect.x,rotated?1:0];
          if(!choice||compareScores(score,choice.score)<0)choice={bin:index,rect:{x:rect.x,y:rect.y,w,h},rotated,score};
        }
      };
      bins.forEach(search);
      if(!choice){bins.push({free:[{x:0,y:0,w:uw+settings.gapMm,h:uh+settings.gapMm}],items:[]});search(bins.at(-1)!,bins.length-1)}
      if(!choice)return fail('纸张无法容纳所选素材；未输出缺项的打印计划');
      const c=choice as {bin:number;rect:Rect;rotated:boolean;score:number[]};
      const bin=bins[c.bin];bin.free=splitFree(bin.free,c.rect);
      bin.items.push({piece,x:c.rect.x,y:c.rect.y,rotated:c.rotated});
    }
    const extent=bins.reduce((sum,bin)=>sum+Math.max(0,...bin.items.map(p=>p.y+(p.rotated?p.piece.w:p.piece.h))),0);
    if(!best||bins.length<best.length||(bins.length===best.length&&extent<bestExtent-EPS)){best=bins;bestExtent=extent}
  }
  }
  }
  const fullPages:PrintPage[]=fullPageItems.map((item,index)=>({index,widthMm:settings.widthMm,heightMm:settings.heightMm,fullPage:true,items:[{
    placementId:item.id,assetId:item.assetId,name:assets.get(item.assetId)!.name,xMm:0,yMm:0,widthMm:item.widthMm,heightMm:item.heightMm,rotation:0,scale:1,fullPage:true,...(item.marks?.length?{marks:[...item.marks]}:{}),
  }]}));
  const packedPages:PrintPage[]=!best?[]:best.map((bin,index)=>({index:index+fullPages.length,widthMm:settings.widthMm,heightMm:settings.heightMm,items:bin.items.map(p=>({
    placementId:p.piece.item.id,assetId:p.piece.item.assetId,name:p.piece.name,
    xMm:settings.marginMm+p.x,yMm:settings.marginMm+p.y,widthMm:p.piece.w,heightMm:p.piece.h,
    rotation:p.rotated?90:0,scale:p.piece.scale,...(p.piece.item.crop?{crop:{...p.piece.item.crop}}:{}),...(p.piece.tile?{tile:{...p.piece.tile}}:{}),...(p.piece.item.marks?.length?{marks:[...p.piece.item.marks]}:{}),
  }))}));
  const pages=[...fullPages,...packedPages];pages.forEach((page,index)=>page.index=index);
  const all=pages.flatMap(page=>page.items.map(printInstanceId)),expected=[...fullPageItems.map(item=>printInstanceId({placementId:item.id})),...pieces.map(p=>printInstanceId({placementId:p.item.id,tile:p.tile}))];
  if(all.length!==expected.length||new Set(all).size!==expected.length||expected.some(id=>!all.includes(id))||selected.some(id=>!pages.some(page=>page.items.some(item=>item.placementId===id))))return fail('打印计划未通过完整性检查；没有输出');
  for(const page of pages)for(let i=0;i<page.items.length;i++){
    const a=printBounds(page.items[i]);
    if(page.fullPage){if(page.items.length!==1||!page.items[i].fullPage||a.x!==0||a.y!==0||a.w!==settings.widthMm||a.h!==settings.heightMm)return fail('整页底纸没有按原尺寸占满单页，未输出')}
    else if(page.items[i].fullPage||a.x<settings.marginMm-EPS||a.y<settings.marginMm-EPS||a.x+a.w>settings.widthMm-settings.marginMm+EPS||a.y+a.h>settings.heightMm-settings.marginMm-PRINT_FOOTER_MM+EPS)return fail('打印计划越界，未输出');
    for(let j=i+1;j<page.items.length;j++)if(overlap(a,printBounds(page.items[j]),settings.gapMm))return fail('打印计划间距不足，未输出');
  }
  return {ok:true,plan:{settings,pages,adjustments,selectedPlacementIds:[...selected]}};
}

function printBounds(item:PrintPageItem):Rect{return {x:item.xMm,y:item.yMm,w:item.rotation===90?item.heightMm:item.widthMm,h:item.rotation===90?item.widthMm:item.heightMm}}
function overlap(a:Rect,b:Rect,gap=0):boolean{return a.x+a.w+gap>b.x+EPS&&b.x+b.w+gap>a.x+EPS&&a.y+a.h+gap>b.y+EPS&&b.y+b.h+gap>a.y+EPS}
function compareScores(a:number[],b:number[]):number{for(let i=0;i<a.length;i++)if(a[i]!==b[i])return a[i]-b[i];return 0}
function contains(a:Rect,b:Rect):boolean{return b.x>=a.x-EPS&&b.y>=a.y-EPS&&b.x+b.w<=a.x+a.w+EPS&&b.y+b.h<=a.y+a.h+EPS}
function splitFree(free:Rect[],used:Rect):Rect[]{
  const next:Rect[]=[];
  for(const rect of free){
    if(!overlap(rect,used)){next.push(rect);continue}
    if(used.x>rect.x+EPS)next.push({x:rect.x,y:rect.y,w:used.x-rect.x,h:rect.h});
    if(used.x+used.w<rect.x+rect.w-EPS)next.push({x:used.x+used.w,y:rect.y,w:rect.x+rect.w-used.x-used.w,h:rect.h});
    if(used.y>rect.y+EPS)next.push({x:rect.x,y:rect.y,w:rect.w,h:used.y-rect.y});
    if(used.y+used.h<rect.y+rect.h-EPS)next.push({x:rect.x,y:used.y+used.h,w:rect.w,h:rect.y+rect.h-used.y-used.h});
  }
  return next.filter((rect,i)=>!next.some((other,j)=>i!==j&&contains(other,rect)&&(!contains(rect,other)||j<i)));
}
