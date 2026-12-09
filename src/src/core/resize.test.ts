import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addPlacement,checkGeometry,createProject,groupPlacements,importAssets,parseProject,resizePlacement,resizeSummary,resizeSurfaceKeepingLayout,serializeProject,setPlacementsBackground,setSurfaceSize,undoHistory,commitHistory,createHistory} from './index.ts';
import type {Project} from './contracts.ts';
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1WQAAAAASUVORK5CYII=';
const near=(a:number,b:number,msg='')=>assert.ok(Math.abs(a-b)<1e-6,`${msg} ${a} != ${b}`);
/** 3 m × 1 m board: left edge piece, centre piece, right edge piece. */
function board():Project{
  let p=importAssets(setSurfaceSize(createProject(),3000,1000),[{id:'s',name:'sq.png',relativePath:'sq.png',mime:'image/png',dataUrl:PNG,pixelWidth:1,pixelHeight:1}]).project;
  for(const x of [0,1400,2800]){p=addPlacement(p,p.assets[0].id,{xMm:x,yMm:300});p=resizePlacement(p,p.placements.at(-1)!.id,'width',200)}
  return p;
}
test('keep: sizes unchanged, layout centred in the bigger board, undoable',()=>{
  const p=board(),r=resizeSurfaceKeepingLayout(p,4000,1200,'keep',{x:0.5,y:0.5});
  assert.equal(r.surface.widthMm,4000);assert.equal(r.surface.heightMm,1200);
  r.placements.forEach((q,i)=>{near(q.widthMm,200);near(q.xMm,p.placements[i].xMm+500);near(q.yMm,400)});
  const top=resizeSurfaceKeepingLayout(p,4000,1200,'keep',{x:0,y:0});near(top.placements[2].xMm,2800);
  assert.equal(undoHistory(commitHistory(createHistory(p),r)).present,p);
  assert.equal(resizeSummary(p,2000,1000,'keep').overflowCount,3);
});
test('scale: whole layout fits the new board uniformly',()=>{
  const r=resizeSurfaceKeepingLayout(board(),4000,1200,'scale');
  r.placements.forEach(q=>near(q.widthMm,240));near(r.placements[0].xMm,(4000-3600)/2);
  assert.deepEqual(checkGeometry(r),[]);
});
test('spread: spacing follows the new ratio, edge pieces stay on edges, no distortion',()=>{
  const r=resizeSurfaceKeepingLayout(board(),4000,1000,'spread');
  r.placements.forEach(q=>{near(q.widthMm,200);near(q.heightMm,200)});
  near(r.placements[0].xMm,0,'left');near(r.placements[2].xMm+200,4000,'right');near(r.placements[1].xMm+100,2000,'centre');
  assert.deepEqual(checkGeometry(r),[]);
  const s=resizeSummary(board(),4000,1000,'spread');near(s.spacingX,4000/3000);near(s.pieceScale,1);
});
test('spread keeps a fixed group rigid; background covers the new board',()=>{
  let p=board();const ids=p.placements.map(q=>q.id);p=groupPlacements(p,ids.slice(0,2));
  let bgp=addPlacement(p,p.assets[0].id,{xMm:0,yMm:0});bgp=resizePlacement(bgp,bgp.placements.at(-1)!.id,'width',3000);
  bgp=setPlacementsBackground(bgp,[bgp.placements.at(-1)!.id],true);
  const r=resizeSurfaceKeepingLayout(bgp,4500,1000,'spread');
  const by=(id:string)=>r.placements.find(q=>q.id===id)!;near(by(ids[1]).xMm-by(ids[0]).xMm,1400,'group gap');
  const bg=r.placements.find(q=>q.isBackground)!;near(bg.widthMm,4500);near(bg.heightMm,1000);assert.ok(bg.isBackground&&bg.locked&&bg.crop);
  assert.deepEqual(checkGeometry(r),[]);
  const again=parseProject(serializeProject(r));assert.ok(again.ok);
});
test('shrinking with spread keeps pieces inside and aspect exact',()=>{
  const r=resizeSurfaceKeepingLayout(board(),2400,800,'spread');
  assert.deepEqual(checkGeometry(r),[]);r.placements.forEach(q=>near(q.widthMm,q.heightMm));
});
