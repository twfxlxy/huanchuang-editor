import type {Project,Zone,Wall} from './model';
export const evidence:Record<string,{label:string;note:string}>={plants:{label:'改造试配',note:'图1、7确认植物桌；上方原为书法展示，整套植物主题为改造。'},clean:{label:'照片已有',note:'图1、2确认后墙门旁卫生角；具体尺寸与门扇净空待测。'},reading:{label:'照片已有',note:'图8、11、12确认书柜；柜上原是信息栏、班训及设备。'},'reading-side':{label:'照片已有',note:'图8、11确认转角墙；原图为上下分散贴纸，并非整幅大海报。'},admin:{label:'照片已有',note:'图3、12确认班务栏；需避让开关和设备盒。'},art:{label:'位置待定',note:'图4、5确认作品与低位情绪贴纸，侧墙纵向坐标待定。'},squad:{label:'候选位置',note:'中队角为新增方案，照片不能确认这段墙。'},culture:{label:'候选位置',note:'图10支持节日悬挂形式，不能确认这段连续墙面。'},honor:{label:'候选位置',note:'图9支持窗旁作品展示，不能确认是中间窗间墙。'}};
export interface Block{wall:Wall;offset:number;bottom:number;width:number;height:number;name:string;kind:'box'|'switch'|'hook'|'window'|'door'}
export function fixedBlocks(p:Project):Block[]{const D=p.room.depth,H=p.room.height,windowTop=Math.min(3.155,H-.12),windowBottom=Math.min(2.505,windowTop-.45);return [
 {wall:'front',offset:-2.17,bottom:1.32,width:.30,height:.40,name:'柜上设备箱（估位）',kind:'box'},
 {wall:'front',offset:2.92,bottom:1.86,width:.20,height:.25,name:'班务栏设备盒（估位）',kind:'box'},
 {wall:'front',offset:2.92,bottom:1.14,width:.32,height:.12,name:'班务栏开关（估位）',kind:'switch'},
 {wall:'right',offset:.95,bottom:1.08,width:.28,height:.12,name:'作品墙开关（估位）',kind:'switch'},
 {wall:'left',offset:D/2-.45,bottom:.88,width:.62,height:.10,name:'植物角侧墙挂钩（估位）',kind:'hook'},
 {wall:'right',offset:0,bottom:windowBottom,width:2.3,height:windowTop-windowBottom,name:'走廊侧高窗（模拟开口）',kind:'window'},
 ...[-1,1].map(sign=>({wall:'right' as Wall,offset:sign*(D/2-.65),bottom:0,width:1.3,height:2.25,name:'门洞及门套预留',kind:'door' as const}))]}
export const furnitureSpec:Record<string,{width:number;depth:number;height:number;label:string}>={reading:{width:.86,depth:.38,height:1.393,label:'阅读柜'},plants:{width:1.2,depth:.52,height:1.18,label:'植物桌'},clean:{width:.78,depth:.35,height:.50,label:'双垃圾桶'}};
export function furniturePose(z:Zone,p:Project){const spec=furnitureSpec[z.id];if(!spec)return null;const inset=spec.depth/2+.08,W=p.room.width,D=p.room.depth;return {...spec,x:z.wall==='left'?-W/2+inset:z.wall==='right'?W/2-inset:z.offset,z:z.wall==='front'?-D/2+inset:z.wall==='back'?D/2-inset:z.offset,yaw:({front:0,back:Math.PI,left:Math.PI/2,right:-Math.PI/2})[z.wall],halfX:(z.wall==='front'||z.wall==='back'?spec.width:spec.depth)/2,halfZ:(z.wall==='front'||z.wall==='back'?spec.depth:spec.width)/2}}
export function spatialWarnings(z:Zone,p:Project){const notes:string[]=[];for(const b of fixedBlocks(p))if(b.wall===z.wall&&Math.abs(b.offset-z.offset)<(b.width+z.width)/2&&z.bottom<b.bottom+b.height&&z.bottom+z.height>b.bottom)notes.push('不可贴范围：'+b.name);
 const f=furniturePose(z,p);if(f){if(Math.abs(f.x)+f.halfX>p.room.width/2-.075||Math.abs(f.z)+f.halfZ>p.room.depth/2-.075)notes.push(f.label+'超出墙角净空，请将区域中心向内移');if(z.bottom<f.height)notes.push('墙面下部可能被'+f.label+'遮挡');
 const rows=Math.max(3,Math.min(5,Math.floor((p.room.depth-4.75)/.9)+1)),pitch=Math.max(.9,Math.min(1.02,(p.room.depth-4.75)/(rows-1)));let desks=false;for(let row=0;row<rows;row++)for(let col=0;col<6;col++){const x=[-p.room.width*.275,0,p.room.width*.275][Math.floor(col/2)]+(col%2?.32:-.32),zz=-p.room.depth/2+2.65+row*pitch+.2;if(Math.abs(f.x-x)<f.halfX+.31&&Math.abs(f.z-zz)<f.halfZ+.43)desks=true}if(desks)notes.push(f.label+'与桌椅占位重叠，请移到空墙段');
 if(Math.abs(f.x)<f.halfX+.525&&Math.abs(f.z-(-p.room.depth/2+1.5))<f.halfZ+.28)notes.push(f.label+'与讲桌重叠');
 for(const other of p.zones){if(other.id===z.id)continue;const o=furniturePose(other,p);if(o&&Math.abs(f.x-o.x)<f.halfX+o.halfX&&Math.abs(f.z-o.z)<f.halfZ+o.halfZ)notes.push(f.label+'与'+o.label+'重叠')}
 for(const sign of [-1,1])if(Math.abs(f.x-(p.room.width/2-.65))<f.halfX+.625&&Math.abs(f.z-sign*(p.room.depth/2-.66))<f.halfZ+.575)notes.push(f.label+'进入门前预留区；门扇开启仍需现场确认');
 }return [...new Set(notes)]}
