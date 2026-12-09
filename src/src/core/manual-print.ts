import type { ManualPrintHistory, ManualPrintLayout, ManualPrintPage, PointMm, PrintPageItem, PrintPlan, Project } from './contracts.ts';
import { PRINT_FOOTER_MM, printInstanceId, validatePrintSettings } from './printing.ts';
import type { PrintTile } from './contracts.ts';
import { validCrop } from './extensions.ts';
import { createId, touch } from './project.ts';
export type { ManualPrintHistory, ManualPrintLayout, ManualPrintPage, ManualPrintItem } from './contracts.ts';

const EPS=1e-6;
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const text=(v:unknown):v is string=>typeof v==='string'&&v.length>0;
const same=(a:number,b:number)=>Math.abs(a-b)<=EPS;
const cropKey=(item:Pick<PrintPageItem,'crop'>)=>item.crop?[item.crop.x,item.crop.y,item.crop.width,item.crop.height]:null;
export interface PrintLayoutValidation {valid:boolean;errors:string[];warnings:string[]}
const integer=(v:unknown):v is number=>Number.isInteger(v);
/** Tile fields must describe one block inside its complete item; older files have no tile. */
function validTile(t:unknown,width:number,height:number):t is PrintTile{
  if(!record(t)||!text(t.label)||![t.part,t.count,t.col,t.row,t.cols,t.rows].every(integer)||![t.offsetXMm,t.offsetYMm,t.fullWidthMm,t.fullHeightMm,t.overlapMm].every(finite))return false;
  const v=t as unknown as PrintTile;
  return v.cols>=1&&v.rows>=1&&v.count===v.cols*v.rows&&v.count>=2&&v.col>=0&&v.col<v.cols&&v.row>=0&&v.row<v.rows&&v.part===v.row*v.cols+v.col+1
    &&v.overlapMm>=0&&v.fullWidthMm>0&&v.fullHeightMm>0&&v.offsetXMm>=-EPS&&v.offsetYMm>=-EPS&&v.offsetXMm+width<=v.fullWidthMm+1e-3&&v.offsetYMm+height<=v.fullHeightMm+1e-3;
}
const tileKey=(t:PrintTile)=>[t.label,t.part,t.count,t.col,t.row,t.cols,t.rows,t.offsetXMm,t.offsetYMm,t.fullWidthMm,t.fullHeightMm,t.overlapMm];
/** Dimensions are unrotated image sizes. x/y identify the occupied rotated box. */
export function printItemBounds(item:PrintPageItem){return {xMm:item.xMm,yMm:item.yMm,widthMm:item.rotation===90?item.heightMm:item.widthMm,heightMm:item.rotation===90?item.widthMm:item.heightMm}}

/** Shared export guard: overlap is advisory; omission, duplication and page overflow are errors. */
export function validatePrintPlan(raw:unknown,project?:Project):PrintLayoutValidation{
  const errors:string[]=[],warnings:string[]=[];
  if(!record(raw)||!record(raw.settings)||!Array.isArray(raw.pages)||!Array.isArray(raw.selectedPlacementIds)||!Array.isArray(raw.adjustments))return {valid:false,errors:['打印布局结构无效'],warnings};
  const plan=raw as unknown as PrintPlan,settingError=validatePrintSettings(plan.settings);
  if(settingError)return {valid:false,errors:[settingError],warnings};
  const settings=plan.settings,expected=plan.selectedPlacementIds;
  if(!expected.length||expected.some(id=>!text(id))||new Set(expected).size!==expected.length)errors.push('打印选择为空或有重复实例');
  if(!plan.pages.length)errors.push('没有可打印的页面');
  const seen=new Set<string>(),adjusted=new Set<string>(),coverage=new Map<string,{whole:number;parts:Set<number>;count:number}>();
  for(const a of plan.adjustments){
    if(!record(a)||!text(a.placementId)||!text(a.name)||![a.originalWidthMm,a.originalHeightMm,a.widthMm,a.heightMm,a.scale].every(v=>finite(v)&&v>0)||!finite(a.scale)||a.scale>=1||!same(a.widthMm as number,(a.originalWidthMm as number)*a.scale)||!same(a.heightMm as number,(a.originalHeightMm as number)*a.scale)||adjusted.has(a.placementId)||!expected.includes(a.placementId)){errors.push('打印缩放说明无效');continue}adjusted.add(a.placementId);
  }
  if(errors.length)return {valid:false,errors:[...new Set(errors)],warnings};
  for(const [pageIndex,p] of plan.pages.entries()){
    if(!record(p)||!Array.isArray(p.items)||!finite(p.widthMm)||!finite(p.heightMm)||!same(p.widthMm,settings.widthMm)||!same(p.heightMm,settings.heightMm)||p.index!==pageIndex){errors.push('打印页面尺寸或页序无效');continue}
    if(p.fullPage!==undefined&&typeof p.fullPage!=='boolean')errors.push('整页底纸标记无效');
    if(p.fullPage&&p.items.length!==1)errors.push('整页底纸必须单独占一页');
    const validItems:PrintPageItem[]=[];
    for(const i of p.items){
      if(!record(i)||!text(i.placementId)||!text(i.assetId)||!text(i.name)||![i.xMm,i.yMm,i.widthMm,i.heightMm,i.scale].every(finite)||!(i.widthMm>0&&i.heightMm>0&&i.scale>0&&i.scale<=1)||![0,90].includes(i.rotation)||(i.tile!==undefined&&!validTile(i.tile,i.widthMm as number,i.heightMm as number))||(i.crop!==undefined&&(!record(i.crop)||!validCrop(i.crop as unknown as NonNullable<PrintPageItem['crop']>)))){errors.push('打印素材编号、位置、尺寸或角度无效');continue}
      const item=i as unknown as PrintPageItem,b=printItemBounds(item);
      const key=printInstanceId(item),cover=coverage.get(item.placementId)||{whole:0,parts:new Set<number>(),count:0};coverage.set(item.placementId,cover);
      if(seen.has(key)||!expected.includes(item.placementId))errors.push('打印布局包含重复或未勾选的实例');seen.add(key);
      if(item.tile){if(cover.count&&cover.count!==item.tile.count)errors.push(`「${item.name}」的分块数量不一致`);cover.count=item.tile.count;cover.parts.add(item.tile.part)}else cover.whole++;
      if(item.fullPage){if(!p.fullPage||item.rotation!==0||!same(item.xMm,0)||!same(item.yMm,0)||!same(item.widthMm,settings.widthMm)||!same(item.heightMm,settings.heightMm))errors.push(`第 ${pageIndex+1} 页「${item.name}」整页尺寸或位置无效`)}
      else if(p.fullPage||b.xMm<settings.marginMm-EPS||b.yMm<settings.marginMm-EPS||b.xMm+b.widthMm>settings.widthMm-settings.marginMm+EPS||b.yMm+b.heightMm>settings.heightMm-settings.marginMm-PRINT_FOOTER_MM+EPS)errors.push(`第 ${pageIndex+1} 页「${item.name}」超出打印安全区`);
      const adjustment=plan.adjustments.find(a=>a.placementId===item.placementId);
      if(item.scale<1?(!adjustment||!same(adjustment.scale,item.scale)||!same(adjustment.widthMm,item.widthMm)||!same(adjustment.heightMm,item.heightMm)):!!adjustment)errors.push(`「${item.name}」缺少一致的显式打印缩放说明`);
      if(project){const source=project.placements.find(p=>p.id===item.placementId);const fullW=item.tile?item.tile.fullWidthMm:item.widthMm,fullH=item.tile?item.tile.fullHeightMm:item.heightMm;if(!source||source.assetId!==item.assetId||!project.assets.some(a=>a.id===item.assetId)||!same(source.widthMm*item.scale,fullW)||!same(source.heightMm*item.scale,fullH)||JSON.stringify(cropKey(source))!==JSON.stringify(cropKey(item)))errors.push(`「${item.name}」的作品素材或实际尺寸已变化，请重新排纸`)}
      validItems.push(item);
    }
    for(let a=0;a<validItems.length;a++)for(let b=a+1;b<validItems.length;b++){
      const x=printItemBounds(validItems[a]),y=printItemBounds(validItems[b]);
      if(x.xMm+x.widthMm>y.xMm+EPS&&y.xMm+y.widthMm>x.xMm+EPS&&x.yMm+x.heightMm>y.yMm+EPS&&y.yMm+y.heightMm>x.yMm+EPS)warnings.push(`第 ${pageIndex+1} 页「${validItems[a].name}」与「${validItems[b].name}」外框重叠，请目视确认图案是否相压`);
    }
  }
  for(const id of expected){const cover=coverage.get(id);if(!cover||(cover.whole?cover.whole!==1||cover.parts.size>0:cover.parts.size!==cover.count||[...cover.parts].some(part=>part<1||part>cover.count))){errors.push('打印布局有缺失实例或缺少分块，不能导出缺项文件');break}}
  return {valid:!errors.length,errors:[...new Set(errors)],warnings};
}

/** Stable under item movement, layer changes and page deletion; changes on print configuration/selection/size changes. */
export function printLayoutBasisKey(plan:PrintPlan):string{
  const s=plan.settings;
  return JSON.stringify({settings:[s.paperId,s.paperLabel,s.widthMm,s.heightMm,s.marginMm,s.gapMm,s.allowRotation],selected:[...plan.selectedPlacementIds].sort(),items:plan.pages.flatMap(p=>p.items).map(i=>[printInstanceId(i),i.assetId,i.widthMm,i.heightMm,i.rotation,i.scale,...(i.fullPage?[true]:[]),cropKey(i),...(i.tile?[tileKey(i.tile)]:[])]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))),adjustments:[...plan.adjustments].sort((a,b)=>a.placementId.localeCompare(b.placementId)).map(a=>[a.placementId,a.originalWidthMm,a.originalHeightMm,a.widthMm,a.heightMm,a.scale])});
}
function reindex(pages:ManualPrintPage[]):ManualPrintPage[]{return pages.map((page,index)=>({...page,index}))}
export function validateManualPrintLayout(raw:unknown,project?:Project):PrintLayoutValidation{
  const result=validatePrintPlan(raw,project);if(!result.valid)return result;
  const layout=raw as ManualPrintLayout;
  if(typeof layout.manual!=='boolean'||!text(layout.basisKey)||layout.basisKey!==printLayoutBasisKey(layout))result.errors.push('手动排纸的原始尺寸或配置指纹不一致');
  const ids=new Set<string>();for(const page of layout.pages){if(!text(page.pageId)||ids.has(page.pageId))result.errors.push('打印页编号缺失或重复');ids.add(page.pageId);for(const item of page.items)if(item.instanceId!==printInstanceId(item))result.errors.push('打印实例编号不一致')}
  return {...result,valid:!result.errors.length};
}
function assertLayout(layout:ManualPrintLayout){const result=validateManualPrintLayout(layout);if(!result.valid)throw new Error(result.errors.join('；'))}
/** Canonical saved representation contains no embedded images or undo stack. */
export function readManualPrintLayout(raw:unknown):ManualPrintLayout{
  const result=validateManualPrintLayout(raw);if(!result.valid)throw new Error(result.errors.join('；'));
  const l=raw as ManualPrintLayout,s=l.settings;
  return {manual:l.manual,basisKey:l.basisKey,settings:{paperId:s.paperId,paperLabel:s.paperLabel,widthMm:s.widthMm,heightMm:s.heightMm,marginMm:s.marginMm,gapMm:s.gapMm,allowRotation:s.allowRotation},selectedPlacementIds:[...l.selectedPlacementIds],adjustments:l.adjustments.map(a=>({placementId:a.placementId,name:a.name,originalWidthMm:a.originalWidthMm,originalHeightMm:a.originalHeightMm,widthMm:a.widthMm,heightMm:a.heightMm,scale:a.scale})),pages:l.pages.map(p=>({pageId:p.pageId,index:p.index,widthMm:p.widthMm,heightMm:p.heightMm,...(p.fullPage?{fullPage:true}:{}),items:p.items.map(i=>({instanceId:i.instanceId,placementId:i.placementId,assetId:i.assetId,name:i.name,xMm:i.xMm,yMm:i.yMm,widthMm:i.widthMm,heightMm:i.heightMm,rotation:i.rotation,scale:i.scale,...(i.fullPage?{fullPage:true}:{}),...(i.crop?{crop:{x:i.crop.x,y:i.crop.y,width:i.crop.width,height:i.crop.height}}:{}),...(i.tile?{tile:{label:i.tile.label,part:i.tile.part,count:i.tile.count,col:i.tile.col,row:i.tile.row,cols:i.tile.cols,rows:i.tile.rows,offsetXMm:i.tile.offsetXMm,offsetYMm:i.tile.offsetYMm,fullWidthMm:i.tile.fullWidthMm,fullHeightMm:i.tile.fullHeightMm,overlapMm:i.tile.overlapMm}}:{})}))}))};
}
export function createManualPrintHistory(plan:PrintPlan,saved?:ManualPrintLayout):ManualPrintHistory{
  const validation=validatePrintPlan(plan);if(!validation.valid)throw new Error(validation.errors.join('；'));
  const automatic:ManualPrintLayout={...structuredClone(plan),pages:plan.pages.map((p,index)=>({...structuredClone(p),pageId:`print-page-${index+1}`,items:p.items.map(i=>({...structuredClone(i),instanceId:printInstanceId(i)}))})),manual:false,basisKey:printLayoutBasisKey(plan)};
  if(saved){assertLayout(saved);if(!isPrintLayoutCompatible(saved,plan))throw new Error('手动排纸与当前纸型、选择或实际尺寸不一致，请选择重新自动排纸或取消更改')}
  return {past:[],present:saved?structuredClone(saved):automatic,future:[],automatic,limit:50};
}
export function isPrintLayoutCompatible(layout:ManualPrintLayout,nextPlan:PrintPlan):boolean{return layout.basisKey===printLayoutBasisKey(nextPlan)}
export function movePrintItem(layout:ManualPrintLayout,instanceId:string,targetPageId:string,point:PointMm):ManualPrintLayout{
  assertLayout(layout);if(!finite(point.xMm)||!finite(point.yMm))throw new Error('打印落点无效');
  const item=layout.pages.flatMap(p=>p.items).find(i=>i.instanceId===instanceId),target=layout.pages.find(p=>p.pageId===targetPageId);
  if(!item||!target)throw new Error('打印素材或目标页已不存在');
  if(item.fullPage)throw new Error('整页底纸按 100% 固定打印，不能在排纸面板移动');
  const b=printItemBounds(item),m=layout.settings.marginMm,maxX=target.widthMm-m-b.widthMm,maxY=target.heightMm-m-PRINT_FOOTER_MM-b.heightMm;
  if(maxX<m-EPS||maxY<m-EPS)throw new Error('该素材按实际尺寸无法放入目标页');
  const moved={...item,xMm:Math.max(m,Math.min(maxX,point.xMm)),yMm:Math.max(m,Math.min(maxY,point.yMm))};
  const pages=layout.pages.map(p=>({...p,items:[...p.items.filter(i=>i.instanceId!==instanceId),...(p.pageId===targetPageId?[moved]:[])]})).filter(p=>p.items.length);
  return {...layout,pages:reindex(pages),manual:true};
}
export function addPrintPage(layout:ManualPrintLayout):ManualPrintLayout{
  assertLayout(layout);return {...layout,manual:true,pages:[...layout.pages,{pageId:createId('print-page'),index:layout.pages.length,widthMm:layout.settings.widthMm,heightMm:layout.settings.heightMm,items:[]}]};
}
export function deleteEmptyPrintPage(layout:ManualPrintLayout,pageId:string):ManualPrintLayout{
  assertLayout(layout);const page=layout.pages.find(p=>p.pageId===pageId);if(!page)throw new Error('打印页已不存在');if(page.items.length)throw new Error('此页仍有素材，请先移到其他页；不能删除打印件');
  return {...layout,manual:true,pages:reindex(layout.pages.filter(p=>p.pageId!==pageId))};
}
export function commitPrintLayout(history:ManualPrintHistory,next:ManualPrintLayout):ManualPrintHistory{
  assertLayout(next);if(next.basisKey!==history.automatic.basisKey)throw new Error('配置已变化，须明确重新自动排纸');if(next===history.present)return history;
  return {...history,past:[...history.past,history.present].slice(-history.limit),present:next,future:[]};
}
export function undoPrintLayout(history:ManualPrintHistory):ManualPrintHistory{return history.past.length?{...history,past:history.past.slice(0,-1),present:history.past.at(-1)!,future:[history.present,...history.future]}:history}
export function redoPrintLayout(history:ManualPrintHistory):ManualPrintHistory{return history.future.length?{...history,past:[...history.past,history.present].slice(-history.limit),present:history.future[0],future:history.future.slice(1)}:history}
export function resetPrintLayout(history:ManualPrintHistory):ManualPrintHistory{return commitPrintLayout(history,history.automatic)}
export function toPrintPlan(layout:ManualPrintLayout,project?:Project):PrintPlan{
  const result=validateManualPrintLayout(layout,project);if(!result.valid)throw new Error(result.errors.join('；'));
  const {manual,basisKey,...plan}=layout;return structuredClone({...plan,pages:reindex(layout.pages.filter(p=>p.items.length))});
}
export function setManualPrintLayout(project:Project,layout:ManualPrintLayout|null):Project{
  if(layout){const result=validateManualPrintLayout(layout,project);if(!result.valid)throw new Error(result.errors.join('；'))}
  return touch(project,{manualPrintLayout:layout?structuredClone(layout):undefined});
}
/** Stale saved layouts remain recoverable but cannot be exported against changed artwork. */
export function isSavedPrintLayoutCurrent(project:Project,layout=project.manualPrintLayout):boolean{
  if(!layout||!validateManualPrintLayout(layout,project).valid)return false;
  const a=layout.settings,b=project.printSettings;
  return a.paperId===b.paperId&&a.paperLabel===b.paperLabel&&a.widthMm===b.widthMm&&a.heightMm===b.heightMm&&a.marginMm===b.marginMm&&a.gapMm===b.gapMm&&a.allowRotation===b.allowRotation;
}
