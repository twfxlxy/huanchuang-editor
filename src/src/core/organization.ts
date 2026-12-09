import type { Placement, Project } from './contracts.ts';
import { createId, touch } from './project.ts';
import { compactGroups, pruneGroupNames } from './layers.ts';

export function expandGroupSelection(project:Project,ids:string[]):string[]{
  if(new Set(ids).size!==ids.length)throw new Error('选择中有重复对象');
  const chosen=new Set(ids),groups=new Set<string>();
  for(const id of ids){const item=project.placements.find(p=>p.id===id);if(!item)throw new Error('所选对象已不存在');if(item.groupId)groups.add(item.groupId)}
  return project.placements.filter(p=>chosen.has(p.id)||!!p.groupId&&groups.has(p.groupId)).map(p=>p.id);
}
export function selectAllEditable(project:Project):string[]{
  const lockedGroups=new Set(project.placements.filter(p=>p.locked&&p.groupId).map(p=>p.groupId!));
  return project.placements.filter(p=>!p.locked&&!p.hidden&&(!p.groupId||!lockedGroups.has(p.groupId))).map(p=>p.id);
}
function itemsFor(project:Project,ids:string[]):Placement[]{const selected=new Set(expandGroupSelection(project,ids));return project.placements.filter(p=>selected.has(p.id))}
export function groupPlacements(project:Project,ids:string[]):Project{
  const items=itemsFor(project,ids);if(items.length<2)throw new Error('至少选中两个素材才能组合');
  if(items.some(p=>p.locked))throw new Error('选中组包含锁定素材，请先解锁');
  if(items[0].groupId&&items.every(p=>p.groupId===items[0].groupId))return project;
  const groupId=createId('group'),chosen=new Set(items.map(p=>p.id));
  // 1.3.0: the new group gets a name and its members become neighbours in the layer order (like Ctrl+G in AI/PS).
  const placements=project.placements.map(p=>chosen.has(p.id)?{...p,groupId}:p);
  const used=new Set(Object.values(project.groupNames||{}));let n=new Set(placements.map(p=>p.groupId).filter(Boolean)).size,name=`组合 ${n}`;while(used.has(name))name=`组合 ${++n}`;
  return compactGroups(touch(project,{placements,...pruneGroupNames({...(project.groupNames||{}),[groupId]:name},placements)}));
}
export function ungroupPlacements(project:Project,ids:string[]):Project{
  const items=itemsFor(project,ids);if(items.some(p=>p.locked))throw new Error('选中组包含锁定素材，请先解锁');
  const chosen=new Set(items.filter(p=>p.groupId).map(p=>p.id));if(!chosen.size)return project;
  const placements=project.placements.map(p=>{if(!chosen.has(p.id))return p;const {groupId,...rest}=p;return rest});
  return touch(project,{placements,...pruneGroupNames(project.groupNames,placements)});
}
export function setPlacementsLocked(project:Project,ids:string[],locked:boolean):Project{
  if(typeof locked!=='boolean')throw new Error('锁定状态无效');const chosen=new Set(expandGroupSelection(project,ids));
  return chosen.size?touch(project,{placements:project.placements.map(p=>chosen.has(p.id)?{...p,locked}:p)}):project;
}
/** A single undo restores flag, lock and layer order. Clearing designation also unlocks. */
export function setPlacementsBackground(project:Project,ids:string[],enabled:boolean):Project{
  if(typeof enabled!=='boolean')throw new Error('背景状态无效');const chosen=new Set(expandGroupSelection(project,ids));if(!chosen.size)return project;
  const placements=project.placements.map(p=>chosen.has(p.id)?{...p,isBackground:enabled,locked:enabled}:p);
  if(!enabled)return touch(project,{placements});
  const sorted=[...placements].sort((a,b)=>a.zIndex-b.zIndex);
  const ordered=[...sorted.filter(p=>chosen.has(p.id)),...sorted.filter(p=>!chosen.has(p.id))];
  return touch(project,{placements:ordered.map((p,zIndex)=>({...p,zIndex}))});
}
