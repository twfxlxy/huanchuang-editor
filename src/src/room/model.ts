import {spatialWarnings} from './spatial';
import type {SizeProfile} from './humans';
export type Wall = 'front'|'back'|'left'|'right';
export interface Zone { id:string; name:string; wall:Wall; offset:number; bottom:number; width:number; height:number; color:string; source:string; observed:boolean; image?:string; preset?:boolean; }
export type Equipment = {projector:boolean;speaker:boolean};
export interface Project { equipment:Equipment; version:4; studentProfile:SizeProfile; occupied:boolean; room:{width:number;depth:number;height:number}; zones:Zone[]; }
export const wallNames:Record<Wall,string>={front:'前墙 · 教学黑板',back:'后墙 · 黑板报',left:'左墙 · 外窗侧',right:'右墙 · 门 / 走廊侧'};
// Front window starts 1.05m from the teaching wall to retain the photographed return wall.
export const exteriorWindows=(depth:number)=>{const width=Math.min(2.5,(depth-1.9)/2);return [{center:-depth/2+.9+width/2,width},{center:depth/2-.5-width/2,width}];};
export const initial:Project={version:4,equipment:{projector:false,speaker:false},studentProfile:'small',occupied:true,room:{width:7.2,depth:8.6,height:3.4},zones:[
 {id:'plants',name:'植物角',wall:'back',offset:-2.68,bottom:1.05,width:1.05,height:1.32,color:'#659681',source:'图1、7确认角落；本版移开上方书法，试配整套植物角。',observed:true},
 {id:'clean',name:'卫生角',wall:'back',offset:2.65,bottom:1.30,width:1.02,height:.76,color:'#80a5b9',source:'图1、2：卫生角下方放双桶，靠后墙、在门旁。桶与牌同一横向范围；尺寸为推测。',observed:true},
 {id:'reading',name:'阅读角',wall:'front',offset:-2.72,bottom:1.3,width:1.05,height:1.05,color:'#bfa16b',source:'图8、11、12：柜背靠前墙、开口朝学生，柜上为信息栏及班训；左侧转角墙另作阅读规则区。',observed:true},
 {id:'reading-side',name:'阅读角 · 转角墙',wall:'left',offset:-3.79,bottom:.35,width:.76,height:1.95,color:'#b49b73',source:'图8、11：外窗与前墙之间有实体墙，贴图书角、阅读规则和上方海报。位置确认；净墙宽及尺寸估算。',observed:true},
 {id:'admin',name:'班务栏',wall:'front',offset:2.65,bottom:1.32,width:.74,height:1.02,color:'#a18baa',source:'图3、12：教学黑板右侧，注意旁边开关及配电盒。',observed:true},
 {id:'art',name:'美术 / 情绪墙',wall:'right',offset:0,bottom:.35,width:2.2,height:.65,color:'#be8a77',source:'图5确认作品展；与英语角分层示范，纵向位置待现场确认。',observed:false},
 {id:'english',name:'英语角',wall:'right',offset:0,bottom:1.45,width:2.2,height:.86,color:'#7299ad',source:'小学英语主题候选区域；位置、尺寸为示范参数，待现场确认。',observed:false},
 {id:'squad',name:'中队角',wall:'right',offset:-2.05,bottom:1.25,width:1.35,height:1.05,color:'#bb7270',source:'新增小学场景提案：走廊侧前段。需实际确认门洞及净墙宽。',observed:false},
 {id:'culture',name:'文化 / 节日墙',wall:'right',offset:2.10,bottom:1.25,width:1.5,height:1.05,color:'#9e9671',source:'新增小学场景提案：走廊侧后段，用于非遗、节日主题。',observed:false},
 {id:'honor',name:'荣誉 / 成长角',wall:'left',offset:0,bottom:1.35,width:.68,height:1.1,color:'#819cad',source:'新增提案：利用两扇外窗之间的窄墙，避免挡住采光。',observed:false}
]};
export function fresh():Project{return structuredClone(initial)}
export function normalize(p:Project){
 for(const z of p.zones){const len=z.wall==='front'||z.wall==='back'?p.room.width:p.room.depth;
  z.width=Math.max(.2,Math.min(z.width,len-.2)); z.height=Math.max(.2,Math.min(z.height,p.room.height-.1));
  z.bottom=Math.max(.05,Math.min(z.bottom,p.room.height-z.height-.05));
  z.offset=Math.max(-len/2+z.width/2+.05,Math.min(z.offset,len/2-z.width/2-.05));
 }return p;
}
export function validate(data:unknown):Project{
 if(!data||typeof data!=='object')throw Error('方案格式不正确');
 const raw=structuredClone(data) as Record<string,unknown>;
 // One-way migration keeps every other existing region and uploaded asset.
 if(raw.version===1&&Array.isArray(raw.zones)){raw.zones=raw.zones.filter((z:any)=>z?.id!=='display');raw.version=2;raw.studentProfile='middle';raw.occupied=false;}
 if(raw.version===2&&Array.isArray(raw.zones)){
  if(!raw.zones.some((z:any)=>z?.id==='reading-side'))raw.zones.push(structuredClone(initial.zones.find(z=>z.id==='reading-side')));
  raw.version=3;
 }
 if(raw.version===3){raw.version=4;raw.studentProfile='small';}
 if(raw.equipment===undefined)raw.equipment={projector:false,speaker:false};
 const e=raw.equipment as Record<string,unknown>;if(!e||['projector','speaker'].some(k=>typeof e[k]!=='boolean'))throw Error('设备配置不正确');
 delete e.computer;
 const p=raw as unknown as Project;
 const finite=(v:unknown,a:number,b:number)=>typeof v==='number'&&Number.isFinite(v)&&v>=a&&v<=b;
 if(!p||p.version!==4||!p.room||!Object.hasOwn({small:1,middle:1,large:1},p.studentProfile)||typeof p.occupied!=='boolean'||!finite(p.room.width,6,10)||!finite(p.room.depth,7,12)||!finite(p.room.height,2.8,4.5)||!Array.isArray(p.zones)||p.zones.length!==initial.zones.length)throw Error('方案格式或教室尺寸不正确');
 const ids=new Set<string>();
 for(const z of p.zones){if(!z||!initial.zones.some(x=>x.id===z.id)||ids.has(z.id)||typeof z.name!=='string'||z.name.length>30||!Object.hasOwn(wallNames,z.wall)||!finite(z.width,.2,12)||!finite(z.height,.2,4.5)||!finite(z.bottom,0,4.5)||!finite(z.offset,-12,12)||typeof z.source!=='string'||z.source.length>500||typeof z.observed!=='boolean'||!/^#[0-9a-f]{6}$/i.test(z.color)||z.preset!==undefined&&typeof z.preset!=='boolean')throw Error('区域数据不正确');
 if(z.image&&(!/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(z.image)||z.image.length>5_000_000))throw Error('素材必须为不超过5MB的内嵌PNG/JPG/WebP');ids.add(z.id);}
 return normalize(structuredClone(p));
}
export function conflicts(z:Zone,p:Project):string[]{
 const notes:string[]=spatialWarnings(z,p);
 for(const other of p.zones)if(other.id!==z.id&&other.wall===z.wall&&Math.abs(z.offset-other.offset)<(z.width+other.width)/2&&z.bottom<other.bottom+other.height&&z.bottom+z.height>other.bottom)notes.push(`与「${other.name}」占位重叠`);
 if((z.wall==='front'||z.wall==='back')&&Math.abs(z.offset)<z.width/2+2&&z.bottom<2.4&&z.bottom+z.height>1.1)notes.push('覆盖黑板范围');
 if(z.wall==='left'&&z.bottom<2.85&&z.bottom+z.height>1.15){for(const {center,width} of exteriorWindows(p.room.depth))if(Math.abs(z.offset-center)<z.width/2+width/2)notes.push('与外窗范围重叠，请检查采光');}
 if(z.wall==='right'&&z.bottom<2.25&&Math.abs(z.offset)>p.room.depth/2-1.3-z.width/2)notes.push('可能占用门洞范围');
 if(z.id==='plants'&&z.wall==='back'&&z.bottom<1.18)notes.push('下部可能被盆栽遮挡，可在漫游中查看');
 return [...new Set(notes)];
}
