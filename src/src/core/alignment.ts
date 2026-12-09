import type { PointMm, Project } from './contracts.ts';
import { expandGroupSelection } from './organization.ts';
import { placementBounds } from './rotation.ts';

export interface AlignmentGuide {axis:'x'|'y';coordinateMm:number;fromMm:number;toMm:number;source:'surface'|'placement'}
export interface SnapOptions {toleranceMm:number;gridMm?:number;guidesEnabled?:boolean}
type Bounds=ReturnType<typeof placementBounds>;
export function snapSelection(project:Project,ids:string[],delta:PointMm,options:SnapOptions):{delta:PointMm;guides:AlignmentGuide[]}{
  if(![delta.xMm,delta.yMm,options.toleranceMm].every(Number.isFinite)||options.toleranceMm<0
    ||options.gridMm!==undefined&&(!Number.isFinite(options.gridMm)||options.gridMm<=0))throw new Error('对齐距离或网格尺寸无效');
  const chosen=new Set(expandGroupSelection(project,ids));if(!chosen.size)return {delta:{...delta},guides:[]};
  const items=project.placements.filter(p=>chosen.has(p.id));if(items.some(p=>p.locked))throw new Error('选中组包含锁定素材，请先解锁');
  const bounds=items.map(placementBounds),left=Math.min(...bounds.map(b=>b.xMm)),top=Math.min(...bounds.map(b=>b.yMm));
  const moving:Bounds={xMm:left,yMm:top,widthMm:Math.max(...bounds.map(b=>b.xMm+b.widthMm))-left,heightMm:Math.max(...bounds.map(b=>b.yMm+b.heightMm))-top};
  const adjusted={...delta};if(options.gridMm){adjusted.xMm=Math.round((left+delta.xMm)/options.gridMm)*options.gridMm-left;adjusted.yMm=Math.round((top+delta.yMm)/options.gridMm)*options.gridMm-top}
  if(options.guidesEnabled===false)return {delta:adjusted,guides:[]};
  const targets:Array<{bounds:Bounds;source:'surface'|'placement'}>=[{bounds:{xMm:0,yMm:0,widthMm:project.surface.widthMm,heightMm:project.surface.heightMm},source:'surface'},
    ...project.placements.filter(p=>!chosen.has(p.id)).map(p=>({bounds:placementBounds(p),source:'placement' as const}))];
  const guides:AlignmentGuide[]=[];
  for(const axis of ['x','y'] as const){
    const position=axis==='x'?'xMm':'yMm',size=axis==='x'?'widthMm':'heightMm';
    let best:{distance:number;target:number;bounds:Bounds;source:'surface'|'placement'}|undefined;
    for(const target of targets)for(const fraction of [0,.5,1])for(const own of [0,.5,1]){
      const coordinate=target.bounds[position]+target.bounds[size]*fraction;
      const distance=coordinate-(moving[position]+adjusted[position]+moving[size]*own);
      if(Math.abs(distance)<=options.toleranceMm&&(!best||Math.abs(distance)<Math.abs(best.distance)-1e-9))best={distance,target:coordinate,...target};
    }
    if(best){adjusted[position]+=best.distance;const cross=axis==='x'?'yMm':'xMm',crossSize=axis==='x'?'heightMm':'widthMm';
      guides.push({axis,coordinateMm:best.target,fromMm:Math.min(moving[cross]+adjusted[cross],best.bounds[cross]),toMm:Math.max(moving[cross]+adjusted[cross]+moving[crossSize],best.bounds[cross]+best.bounds[crossSize]),source:best.source});}
  }
  return {delta:adjusted,guides};
}
