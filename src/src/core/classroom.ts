import type { PointMm, Project } from './contracts.ts';
import {checkGeometry} from './geometry.ts';

export type ClassroomWall = 'front' | 'back' | 'left' | 'right';
export interface ClassroomPreviewSettings {
  room: { widthMm:number; depthMm:number; heightMm:number };
  wall:ClassroomWall;
  /** World X for front/back, world Z for left/right; never camera-relative. */
  offsetMm:number;
  bottomMm:number;
}
export interface VectorM { x:number; y:number; z:number }
export interface ClassroomFrame { center:VectorM; right:VectorM; up:VectorM; normal:VectorM }
export interface ClassroomObstacle { wall:ClassroomWall; offsetMm:number; bottomMm:number; widthMm:number; heightMm:number; label:string; kind:'board'|'window'|'door' }
const walls:ClassroomWall[] = ['front','back','left','right'];
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const finite=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;

export function defaultClassroomSettings(project:Pick<Project,'surface'>):ClassroomPreviewSettings {
  return {room:{widthMm:7200,depthMm:8600,heightMm:3400},wall:'back',offsetMm:0,
    bottomMm:Math.max(0,Math.min(1000,3400-project.surface.heightMm))};
}
export function readClassroomSettings(raw:unknown):ClassroomPreviewSettings {
  if(!record(raw)||!record(raw.room))throw new Error('教室预览设置不完整');
  const r=raw.room;
  if(!finite(r.widthMm,6000,20000)||!finite(r.depthMm,6000,30000)||!finite(r.heightMm,2800,6000))
    throw new Error('本示范模板支持宽度600–2000 cm，纵深600–3000 cm，净高280–600 cm');
  if(!walls.includes(raw.wall as ClassroomWall)||!finite(raw.offsetMm,-30000,30000)||!finite(raw.bottomMm,-6000,6000))
    throw new Error('请选择有效墙面；横向中心须在±3000 cm内，离地高度须在±600 cm内');
  return {room:{widthMm:r.widthMm,depthMm:r.depthMm,heightMm:r.heightMm},wall:raw.wall as ClassroomWall,offsetMm:raw.offsetMm,bottomMm:raw.bottomMm};
}
export function classroomFrame(project:Pick<Project,'surface'>,settings:ClassroomPreviewSettings):ClassroomFrame {
  const s=readClassroomSettings(settings),{widthMm:W,depthMm:D}=s.room;
  const y=(s.bottomMm+project.surface.heightMm/2)/1000,o=s.offsetMm/1000;
  const center:Record<ClassroomWall,VectorM>={front:{x:o,y,z:-D/2000},back:{x:o,y,z:D/2000},left:{x:-W/2000,y,z:o},right:{x:W/2000,y,z:o}};
  const right:Record<ClassroomWall,VectorM>={front:{x:1,y:0,z:0},back:{x:-1,y:0,z:0},left:{x:0,y:0,z:-1},right:{x:0,y:0,z:1}};
  const normal:Record<ClassroomWall,VectorM>={front:{x:0,y:0,z:1},back:{x:0,y:0,z:-1},left:{x:1,y:0,z:0},right:{x:-1,y:0,z:0}};
  return {center:center[s.wall],right:right[s.wall],up:{x:0,y:1,z:0},normal:normal[s.wall]};
}
export function classroomToWorld(project:Pick<Project,'surface'>,settings:ClassroomPreviewSettings,point:PointMm,normalOffsetMm=0):VectorM {
  const f=classroomFrame(project,settings),u=(point.xMm-project.surface.widthMm/2)/1000,v=(project.surface.heightMm/2-point.yMm)/1000,n=normalOffsetMm/1000;
  return {x:f.center.x+f.right.x*u+f.normal.x*n,y:f.center.y+v,z:f.center.z+f.right.z*u+f.normal.z*n};
}
export function classroomToSurface(project:Pick<Project,'surface'>,settings:ClassroomPreviewSettings,point:VectorM):PointMm {
  const f=classroomFrame(project,settings),dx=point.x-f.center.x,dz=point.z-f.center.z;
  return {xMm:(dx*f.right.x+dz*f.right.z)*1000+project.surface.widthMm/2,yMm:project.surface.heightMm/2-(point.y-f.center.y)*1000};
}
/** Demonstration occupancy only. These are not measured openings or construction dimensions. */
export function classroomObstacles(settings:ClassroomPreviewSettings):ClassroomObstacle[] {
  const s=readClassroomSettings(settings),D=s.room.depthMm;
  return [
    ...(['front','back'] as const).map(wall=>({wall,offsetMm:0,bottomMm:1100,widthMm:4000,heightMm:1300,label:wall==='front'?'教学黑板（示意）':'后墙黑板（示意）',kind:'board' as const})),
    ...[-1,1].map(sign=>({wall:'left' as const,offsetMm:sign*D*.23,bottomMm:1150,widthMm:Math.min(2400,D*.32),heightMm:1500,label:'外窗（示意）',kind:'window' as const})),
    ...[-1,1].map(sign=>({wall:'right' as const,offsetMm:sign*(D/2-650),bottomMm:0,widthMm:1100,heightMm:2200,label:'门前范围（示意）',kind:'door' as const})),
  ];
}
export function classroomWarnings(project:Project,settings:ClassroomPreviewSettings):string[] {
  const s=readClassroomSettings(settings),{widthMm:w,heightMm:h,overflowMm:o}=project.surface;
  const length=s.wall==='front'||s.wall==='back'?s.room.widthMm:s.room.depthMm;
  const warnings:string[]=[];
  if(s.offsetMm-w/2-o < -length/2 || s.offsetMm+w/2+o > length/2)warnings.push('作品（含外伸）超出墙面左右范围，请调整位置或确认实际尺寸');
  if(s.bottomMm-o<0)warnings.push('作品（含外伸）低于地面，请调整离地高度');
  if(s.bottomMm+h+o>s.room.heightMm)warnings.push('作品（含外伸）高于教室净高，请调整位置或确认实际尺寸');
  for(const b of classroomObstacles(s))if(b.wall===s.wall&&Math.abs(b.offsetMm-s.offsetMm)<(b.widthMm+w)/2+o&&s.bottomMm-o<b.bottomMm+b.heightMm&&s.bottomMm+h+o>b.bottomMm)
    warnings.push(`与${b.label}占位重叠；请现场确认可贴范围`);
  for(const issue of checkGeometry(project))if(issue.code==='outside-surface')warnings.push(`${issue.message}；素材超出作品显示范围，超出部分不会显示在三维预览中，请返回二维排版调整。素材和打印大小保持原值。`);
  if(!project.placements.length)warnings.push('当前作品没有素材；请返回二维排版添加图片');
  return warnings;
}
