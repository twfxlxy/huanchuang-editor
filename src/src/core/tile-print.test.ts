import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addPlacement,createProject,importAssets,resizePlacement,parseProject,serializeProject,setPrintSettings,setManualPrintLayout,planPrint,planTileGrid,printInstanceId,createManualPrintHistory,movePrintItem,commitPrintLayout,validateManualPrintLayout,readManualPrintLayout,toPrintPlan,printLayoutBasisKey,isSavedPrintLayoutCurrent,TILE_OVERLAP_MM} from './index.ts';
import type {PrintPageItem,PrintPlan,Project} from './contracts.ts';
import {deflateSync} from 'node:zlib';
/** Minimal valid grey PNG of the given pixel size, so saved projects pass the embedded-image check. */
function png(w:number,h:number):string{
  const crcTable=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0});
  const crc=(b:Buffer)=>{let c=0xffffffff;for(const x of b)c=crcTable[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0};
  const chunk=(type:string,data:Buffer)=>{const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const td=Buffer.concat([Buffer.from(type),data]);const c=Buffer.alloc(4);c.writeUInt32BE(crc(td));return Buffer.concat([len,td,c])};
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=0;
  const raw=Buffer.alloc((w+1)*h,128);for(let y=0;y<h;y++)raw[y*(w+1)]=0;
  return 'data:image/png;base64,'+Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]).toString('base64');
}
const A4={paperId:'a4',paperLabel:'A4',widthMm:210,heightMm:297};
const A3={paperId:'a3',paperLabel:'A3',widthMm:297,heightMm:420};
/** Items are [widthMm, heightMm]; each gets its own 1:1-ratio-free asset so the size can be set exactly. */
function project(sizes:Array<[number,number]>):Project{
  let p=createProject();
  for(const [n,[w,h]] of sizes.entries()){
    const imported=importAssets(p,[{id:`img-${n}`,name:`part-${n+1}.png`,relativePath:`part-${n+1}.png`,mime:'image/png',dataUrl:png(w/10,h/10),pixelWidth:w/10,pixelHeight:h/10}]);
    p=addPlacement(imported.project,imported.addedAssetIds[0],{xMm:0,yMm:0});
    p=resizePlacement(p,p.placements.at(-1)!.id,'width',w);
  }
  return p;
}
function plan(p:Project,paper:typeof A4,options:Parameters<typeof planPrint>[1]={}):PrintPlan{const r=planPrint(p,{settings:paper,splitOversized:true,...options});assert.ok(r.ok,r.ok?'':r.message);return r.plan}
const items=(plan:PrintPlan)=>plan.pages.flatMap(p=>p.items);
/** Rebuild the full item from its blocks: outer extent must equal the original and neighbours must share exactly the overlap. */
function reassemble(blocks:PrintPageItem[]){
  const t=blocks[0].tile!;
  const right=Math.max(...blocks.map(b=>b.tile!.offsetXMm+b.widthMm)),bottom=Math.max(...blocks.map(b=>b.tile!.offsetYMm+b.heightMm));
  for(const b of blocks)for(const c of blocks){
    if(c.tile!.row===b.tile!.row&&c.tile!.col===b.tile!.col+1)assert.ok(Math.abs(b.tile!.offsetXMm+b.widthMm-c.tile!.offsetXMm-TILE_OVERLAP_MM)<1e-6);
    if(c.tile!.col===b.tile!.col&&c.tile!.row===b.tile!.row+1)assert.ok(Math.abs(b.tile!.offsetYMm+b.heightMm-c.tile!.offsetYMm-TILE_OVERLAP_MM)<1e-6);
  }
  return {width:right-Math.min(...blocks.map(b=>b.tile!.offsetXMm)),height:bottom-Math.min(...blocks.map(b=>b.tile!.offsetYMm)),full:[t.fullWidthMm,t.fullHeightMm]};
}

test('270 x 390 mm splits into exactly two A4 blocks with 10 mm overlap, labelled 01-1 / 01-2, and is not split on A3',()=>{
  const p=project([[270,390]]);
  const a4=plan(p,A4),blocks=items(a4);
  assert.equal(blocks.length,2);assert.equal(a4.pages.length,2);
  assert.deepEqual(blocks.map(b=>`${b.tile!.label}-${b.tile!.part}`).sort(),['01-1','01-2']);
  for(const page of a4.pages){assert.equal(page.widthMm,210);assert.equal(page.heightMm,297)}
  const whole=reassemble(blocks);assert.ok(Math.abs(whole.width-270)<=1);assert.ok(Math.abs(whole.height-390)<=1);
  for(const b of blocks)assert.equal(b.scale,1);
  assert.equal(a4.adjustments.length,0);
  const a3=items(plan(p,A3));assert.equal(a3.length,1);assert.equal(a3[0].tile,undefined);assert.equal(a3[0].widthMm,270);
});

test('300 x 400 mm needs four A4 blocks and two A3 blocks (A3 usable area is 287 x 400 mm)',()=>{
  const p=project([[300,400]]);
  assert.equal(items(plan(p,A4)).length,4);
  const a3=items(plan(p,A3));assert.equal(a3.length,2);
  const whole=reassemble(a3);assert.ok(Math.abs(whole.width-300)<=1&&Math.abs(whole.height-400)<=1);
  assert.equal(planTileGrid(300,400,200,277,true)!.count,4);
});

test('fitting items keep normal layout next to split items; a 50 x 70 cm background splits on A4',()=>{
  const p=project([[500,700],[120,80],[90,90]]);
  const result=plan(p,A4),all=items(result);
  const bg=all.filter(i=>i.placementId===p.placements[0].id);assert.equal(bg.length,bg[0].tile!.count);assert.ok(bg.length>=6&&bg.length<=12);
  for(const other of p.placements.slice(1)){const found=all.filter(i=>i.placementId===other.id);assert.equal(found.length,1);assert.equal(found[0].tile,undefined)}
  const whole=reassemble(bg);assert.ok(Math.abs(whole.width-500)<=1&&Math.abs(whole.height-700)<=1);
  assert.equal(new Set(all.map(printInstanceId)).size,all.length);
});

test('without the split option the 1.0.0 oversized flow is unchanged',()=>{
  const p=project([[270,390]]);
  const r=planPrint(p,{settings:A4});assert.equal(r.ok,false);assert.equal(!r.ok&&r.reason,'oversized');
  const shrunk=planPrint(p,{settings:A4,shrinkOversized:true,splitOversized:true});assert.ok(shrunk.ok);assert.equal(items(shrunk.plan).length,1);assert.ok(items(shrunk.plan)[0].scale<1);
});

test('split layouts validate, survive manual moves, save/reopen and detect a missing block',()=>{
  let p=project([[270,390],[100,100]]);p=setPrintSettings(p,{...A4});
  let h=createManualPrintHistory(plan(p,A4));
  const ids=h.present.pages.flatMap(pg=>pg.items.map(i=>i.instanceId));
  assert.ok(ids.includes(`${p.placements[0].id}#1`)&&ids.includes(`${p.placements[0].id}#2`));
  assert.ok(validateManualPrintLayout(h.present,p).valid);
  const block=h.present.pages.flatMap(pg=>pg.items).find(i=>i.tile?.part===2)!;
  const target=h.present.pages.find(pg=>!pg.items.includes(block))!;
  h=commitPrintLayout(h,movePrintItem(h.present,block.instanceId,target.pageId,{xMm:5,yMm:5}));
  p=setManualPrintLayout(p,h.present);
  const text=serializeProject(p),json=JSON.parse(text);
  // Stored under a separate key so 1.0.0, which drops unknown keys, still opens the work.
  assert.equal(json.manualPrintLayout,undefined);assert.ok(json.manualPrintLayoutTiled);
  const reopened=parseProject(text);assert.ok(reopened.ok);
  if(!reopened.ok)return;
  assert.ok(isSavedPrintLayoutCurrent(reopened.project));
  assert.deepEqual(readManualPrintLayout(reopened.project.manualPrintLayout),readManualPrintLayout(h.present));
  assert.equal(toPrintPlan(reopened.project.manualPrintLayout!,reopened.project).pages.flatMap(pg=>pg.items).filter(i=>i.tile).length,2);
  const broken=structuredClone(h.present);for(const pg of broken.pages)pg.items=pg.items.filter(i=>i.tile?.part!==2);broken.pages=broken.pages.filter(pg=>pg.items.length);
  const v=validateManualPrintLayout(broken,p);assert.equal(v.valid,false);
});

test('resizing a split item invalidates the saved split layout',()=>{
  let p=project([[270,390]]);p=setPrintSettings(p,{...A4});
  p=setManualPrintLayout(p,createManualPrintHistory(plan(p,A4)).present);
  assert.ok(isSavedPrintLayoutCurrent(p));
  p=resizePlacement(p,p.placements[0].id,'width',260);
  assert.equal(isSavedPrintLayoutCurrent(p),false);
});

test('basis key of an unsplit plan is byte-identical to the 1.0.0 formula, so 1.0.0 saved layouts stay current',()=>{
  const p=project([[100,80],[60,60]]),pl=plan(p,A4),s=pl.settings;
  const crop=(i:PrintPageItem)=>i.crop?[i.crop.x,i.crop.y,i.crop.width,i.crop.height]:null;
  const legacy=JSON.stringify({settings:[s.paperId,s.paperLabel,s.widthMm,s.heightMm,s.marginMm,s.gapMm,s.allowRotation],selected:[...pl.selectedPlacementIds].sort(),items:pl.pages.flatMap(x=>x.items).map(i=>[i.placementId,i.assetId,i.widthMm,i.heightMm,i.rotation,i.scale,crop(i)]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))),adjustments:[]});
  assert.equal(printLayoutBasisKey(pl),legacy);
});
