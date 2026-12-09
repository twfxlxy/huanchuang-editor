import type { Asset, ImportedImage, ImportAssetsResult, NormalizedCrop, Placement, PointMm, Project, WorkKind } from './contracts.ts';
import { assertFinite, assertPositive, createId, getAsset, importAssets, resizePlacement, touch } from './project.ts';
import { MAX_EMBEDDED_IMAGE_CHARACTERS } from './limits.ts';
import { normalizeAngle, placementBounds, rotatePoint } from './rotation.ts';
import { expandGroupSelection } from './organization.ts';

export const FULL_IMAGE_CROP:NormalizedCrop={x:0,y:0,width:1,height:1};
export function validCrop(crop:NormalizedCrop):boolean{
  return [crop.x,crop.y,crop.width,crop.height].every(Number.isFinite)&&crop.x>=0&&crop.y>=0&&crop.width>0&&crop.height>0&&crop.x+crop.width<=1+1e-9&&crop.y+crop.height<=1+1e-9;
}
export function placementAspectRatio(asset:Asset,placement:Pick<Placement,'crop'>):number{
  const crop=placement.crop??FULL_IMAGE_CROP;
  return asset.pixelWidth*crop.width/(asset.pixelHeight*crop.height);
}
export function setWorkKind(project:Project,workKind:WorkKind):Project{
  if(!['decor','newspaper','display'].includes(workKind))throw new Error('作品类型无效');
  if(project.workKind===workKind)return project;
  return touch(project,{workKind,surface:{...project.surface,overflowMm:workKind==='decor'?0:50}});
}
export function setOverflow(project:Project,overflowMm:number):Project{
  if(!Number.isFinite(overflowMm)||overflowMm<0)throw new Error('外伸范围须为非负有效数值');
  return touch(project,{surface:{...project.surface,overflowMm}});
}
export function setReferenceImage(project:Project,image:ImportedImage|null):Project{
  if(!image)return touch(project,{referenceImage:undefined});
  if(!['image/png','image/jpeg'].includes(image.mime)||!image.dataUrl.startsWith(`data:${image.mime};base64,`))throw new Error('参考图必须是有效的 PNG/JPG');
  assertPositive(image.pixelWidth,'参考图像素宽度');assertPositive(image.pixelHeight,'参考图像素高度');
  if(project.assets.reduce((sum,a)=>sum+a.dataUrl.length,0)+image.dataUrl.length>MAX_EMBEDDED_IMAGE_CHARACTERS)throw new Error('参考图与素材合计超过 220 MB 保存容量');
  return touch(project,{referenceImage:{id:createId('reference'),name:image.name,mime:image.mime as 'image/png'|'image/jpeg',dataUrl:image.dataUrl,pixelWidth:image.pixelWidth,pixelHeight:image.pixelHeight}});
}

function selection(project:Project,ids:string[],rejectLocked=true):Placement[]{
  const expanded=expandGroupSelection(project,ids);
  const items=expanded.map(id=>project.placements.find(p=>p.id===id)!);
  if(rejectLocked&&items.some(p=>p.locked))throw new Error('选中组包含锁定素材，请先解锁；本次操作未改动任何对象');
  return items;
}
export function selectionBounds(project:Project,ids:string[]):{xMm:number;yMm:number;widthMm:number;heightMm:number}|null{
  const items=selection(project,ids,false);if(!items.length)return null;
  const bounds=items.map(placementBounds);
  const xMm=Math.min(...bounds.map(p=>p.xMm)),yMm=Math.min(...bounds.map(p=>p.yMm));
  return {xMm,yMm,widthMm:Math.max(...bounds.map(p=>p.xMm+p.widthMm))-xMm,heightMm:Math.max(...bounds.map(p=>p.yMm+p.heightMm))-yMm};
}
/** One immutable group gesture: rotate centres around the original group bounds centre. */
export function rotatePlacements(project:Project,ids:string[],deltaDeg:number,pivot?:PointMm):Project{
  const items=selection(project,ids),delta=normalizeAngle(deltaDeg);
  if(!items.length||delta===0)return project;
  const bounds=selectionBounds(project,ids)!;
  const origin=pivot??{xMm:bounds.xMm+bounds.widthMm/2,yMm:bounds.yMm+bounds.heightMm/2};
  assertFinite(origin.xMm,'旋转中心');assertFinite(origin.yMm,'旋转中心');
  const updates=new Map(items.map(item=>{
    const centre=rotatePoint({xMm:item.xMm+item.widthMm/2,yMm:item.yMm+item.heightMm/2},origin,delta);
    return [item.id,{...item,xMm:centre.xMm-item.widthMm/2,yMm:centre.yMm-item.heightMm/2,rotationDeg:normalizeAngle((item.rotationDeg??0)+delta)}];
  }));
  return touch(project,{placements:project.placements.map(item=>updates.get(item.id)??item)});
}
export function movePlacements(project:Project,ids:string[],delta:PointMm):Project{
  const items=selection(project,ids);assertFinite(delta.xMm,'移动距离');assertFinite(delta.yMm,'移动距离');
  const selected=new Set(items.map(p=>p.id));if(!ids.length)return project;
  return touch(project,{placements:project.placements.map(p=>selected.has(p.id)?{...p,xMm:p.xMm+delta.xMm,yMm:p.yMm+delta.yMm}:p)});
}
export function transformPlacements(project:Project,changes:Array<{id:string;xMm:number;yMm:number;widthMm:number;rotationDeg?:number}>):Project{
  const items=selection(project,changes.map(c=>c.id));
  if(items.length!==changes.length)throw new Error('固定组合需要整组变换，请先选择整组或取消组合');
  const updates=new Map<string,Placement>();
  for(const c of changes){
    assertFinite(c.xMm,'横向位置');assertFinite(c.yMm,'纵向位置');assertPositive(c.widthMm,'素材宽度');
    const original=project.placements.find(p=>p.id===c.id)!;
    const ratio=placementAspectRatio(getAsset(project,original.assetId),original);
    updates.set(c.id,{...original,xMm:c.xMm,yMm:c.yMm,widthMm:c.widthMm,heightMm:c.widthMm/ratio,
      ...(c.rotationDeg===undefined?{}:{rotationDeg:normalizeAngle(c.rotationDeg)}),
      dimensionSource:{kind:'user-input',label:original.crop?'用户调整的裁剪图案尺寸':'用户调整尺寸；按完整图片外框计，含透明边距'}});
  }
  return changes.length?touch(project,{placements:project.placements.map(p=>updates.get(p.id)??p)}):project;
}
export function scalePlacements(project:Project,ids:string[],factor:number):Project{
  const items=selection(project,ids);assertPositive(factor,'缩放比例');const box=selectionBounds(project,ids);if(!box)return project;
  return transformPlacements(project,items.map(p=>({id:p.id,xMm:box.xMm+(p.xMm-box.xMm)*factor,yMm:box.yMm+(p.yMm-box.yMm)*factor,widthMm:p.widthMm*factor})));
}
export function removePlacements(project:Project,ids:string[]):Project{
  const items=selection(project,ids),selected=new Set(items.map(p=>p.id));return ids.length?touch(project,{placements:project.placements.filter(p=>!selected.has(p.id))}):project;
}
export function duplicatePlacements(project:Project,ids:string[]):Project{
  const items=selection(project,ids,false);let nextZ=Math.max(-1,...project.placements.map(p=>p.zIndex))+1;
  const groups=new Map<string,string>();for(const p of items)if(p.groupId&&!groups.has(p.groupId))groups.set(p.groupId,createId('group'));
  const copies=items.map(p=>({...p,id:createId('placement'),xMm:p.xMm+10,yMm:p.yMm+10,zIndex:nextZ++,locked:false,isBackground:false,...(p.groupId?{groupId:groups.get(p.groupId)}:{})}));
  return copies.length?touch(project,{placements:[...project.placements,...copies]}):project;
}
export function reorderPlacements(project:Project,ids:string[],action:'up'|'down'|'front'|'back'):Project{
  const items=selection(project,ids);if(!ids.length)return project;
  const chosen=new Set(items.map(p=>p.id)),ordered=[...project.placements].sort((a,b)=>a.zIndex-b.zIndex);
  let next=ordered;
  if(action==='front'||action==='back'){
    const a=ordered.filter(p=>chosen.has(p.id)),b=ordered.filter(p=>!chosen.has(p.id));next=action==='front'?[...b,...a]:[...a,...b];
  }else if(action==='up'){
    for(let i=next.length-2;i>=0;i--)if(chosen.has(next[i].id)&&!chosen.has(next[i+1].id))[next[i],next[i+1]]=[next[i+1],next[i]];
  }else if(action==='down'){
    for(let i=1;i<next.length;i++)if(chosen.has(next[i].id)&&!chosen.has(next[i-1].id))[next[i],next[i-1]]=[next[i-1],next[i]];
  }else throw new Error('图层操作无效');
  return touch(project,{placements:next.map((p,zIndex)=>({...p,zIndex}))});
}

/** Programmatic/template crop only. No source pixels are modified. */
export function setPlacementCrop(project:Project,id:string,crop:NormalizedCrop|null):Project{
  const selected=selection(project,[id]);if(selected.length>1)throw new Error('请先取消组合，再调整单个素材裁剪');
  const original=selected[0],nextCrop=crop??FULL_IMAGE_CROP;
  if(!validCrop(nextCrop))throw new Error('裁剪区域必须处于原图范围内');
  const previous=original.crop??FULL_IMAGE_CROP,fullW=original.widthMm/previous.width,fullH=original.heightMm/previous.height;
  const shift=rotatePoint({xMm:(nextCrop.x+nextCrop.width/2-previous.x-previous.width/2)*fullW,
    yMm:(nextCrop.y+nextCrop.height/2-previous.y-previous.height/2)*fullH},{xMm:0,yMm:0},original.rotationDeg??0);
  const widthMm=fullW*nextCrop.width,heightMm=fullH*nextCrop.height;
  const next={...original,xMm:original.xMm+(original.widthMm-widthMm)/2+shift.xMm,yMm:original.yMm+(original.heightMm-heightMm)/2+shift.yMm,
    widthMm,heightMm,crop:crop?{...crop}:undefined};
  return touch(project,{placements:project.placements.map(p=>p.id===id?next:p)});
}
export function clearPlacementCrop(project:Project,id:string):Project{return setPlacementCrop(project,id,null)}

export type LibrarySwitchMode='keep'|'replace'|'cancel';
export function importLibrary(project:Project,images:ImportedImage[],name:string,mode:LibrarySwitchMode='keep'):ImportAssetsResult&{libraryId?:string}{
  if(mode==='cancel')return {project,addedAssetIds:[],rejected:[]};
  const libraryId=createId('library');
  const base={...project,libraries:[...project.libraries,{id:libraryId,name:name.trim()||'素材包',assetIds:[]}],activeLibraryId:libraryId};
  const imported=importAssets(base,images);
  if(!imported.addedAssetIds.length)return {...imported,project};
  return {...imported,project:mode==='replace'?touch(imported.project,{placements:[]}):imported.project,libraryId};
}
export function switchLibrary(project:Project,libraryId:string,mode:LibrarySwitchMode):Project{
  if(mode==='cancel')return project;
  const library=project.libraries.find(l=>l.id===libraryId);if(!library)throw new Error('素材包不存在');
  const next=touch(project,{activeLibraryId:libraryId});
  if(mode==='keep')return next;
  return library.defaultTemplate?applyLibraryTemplate(next,libraryId):touch(next,{placements:[]});
}
export function saveLibraryTemplate(project:Project,name='默认版式'):Project{
  const id=project.activeLibraryId;if(!id||!project.libraries.some(l=>l.id===id))throw new Error('请先导入一个素材包');
  return touch(project,{libraries:project.libraries.map(l=>l.id===id?{...l,defaultTemplate:{name,workKind:project.workKind,surface:{...project.surface},placements:project.placements.map(p=>({...p}))}}:l)});
}
export function applyLibraryTemplate(project:Project,libraryId=project.activeLibraryId):Project{
  const library=project.libraries.find(l=>l.id===libraryId),template=library?.defaultTemplate;
  if(!template)throw new Error('此素材包尚未保存默认版式');
  if(template.placements.some(p=>!project.assets.some(a=>a.id===p.assetId)))throw new Error('默认版式缺少素材，当前作品保持不变');
  return touch(project,{workKind:template.workKind,surface:{...template.surface},placements:template.placements.map(p=>({...p})),activeLibraryId:libraryId});
}
export function applyTemplateProject(current:Project,template:Project):Project{
  return {...template,id:current.id,createdAt:current.createdAt,updatedAt:new Date().toISOString()};
}
