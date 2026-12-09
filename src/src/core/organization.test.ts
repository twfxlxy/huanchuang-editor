import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addPlacement,commitHistory,createHistory,createProject,duplicatePlacements,expandGroupSelection,groupPlacements,importAssets,movePlacement,movePlacements,parseProject,planPrint,proposeAutoLayout,resizePlacement,rotatePlacements,selectAllEditable,serializeProject,setPlacementsBackground,setPlacementsLocked,setSurfaceSize,snapSelection,transformPlacements,undoHistory,ungroupPlacements} from './index.ts';
import type {Project} from './contracts.ts';
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1WQAAAAASUVORK5CYII=';
function sample():Project{
  let p=importAssets(setSurfaceSize(createProject(),600,800),[{id:'source',name:'square.png',relativePath:'square.png',mime:'image/png',dataUrl:PNG,pixelWidth:1,pixelHeight:1}]).project;
  for(let i=0;i<3;i++){p=addPlacement(p,p.assets[0].id,{xMm:50+i*140,yMm:50});p=resizePlacement(p,p.placements.at(-1)!.id,'width',100)}return p;
}
const near=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);

test('fixed groups expand member selection, move atomically, and ungroup in one undoable edit',()=>{
  const p=sample(),ids=p.placements.map(p=>p.id),grouped=groupPlacements(p,ids.slice(0,2));
  assert.deepEqual(expandGroupSelection(grouped,[ids[1]]),ids.slice(0,2));
  const moved=movePlacement(grouped,ids[1],{xMm:220,yMm:70});
  near(moved.placements[0].xMm-grouped.placements[0].xMm,30);near(moved.placements[1].xMm-grouped.placements[1].xMm,30);
  assert.equal(moved.placements[2],grouped.placements[2]);
  assert.throws(()=>transformPlacements(grouped,[{id:ids[0],xMm:0,yMm:0,widthMm:120}]),/整组/);
  const ungrouped=ungroupPlacements(moved,[ids[0]]);assert.ok(ungrouped.placements.slice(0,2).every(p=>!p.groupId));
  assert.equal(undoHistory(commitHistory(createHistory(moved),ungrouped)).present,moved);
});

test('duplicated groups get independent group ids and printing still handles each selected instance',()=>{
  const p=sample(),grouped=groupPlacements(p,p.placements.slice(0,2).map(p=>p.id)),copied=duplicatePlacements(grouped,[p.placements[0].id]);
  const clones=copied.placements.slice(3);assert.equal(clones.length,2);assert.equal(clones[0].groupId,clones[1].groupId);assert.notEqual(clones[0].groupId,grouped.placements[0].groupId);
  const print=planPrint(copied,{selectedPlacementIds:[clones[0].id]});assert.ok(print.ok);if(print.ok)assert.equal(print.plan.pages.flatMap(p=>p.items).length,1);
  const moved=movePlacements(copied,[clones[0].id],{xMm:10,yMm:20});assert.equal(moved.placements[0],copied.placements[0]);
});

test('background designation locks and lowers atomically; select-all excludes locked groups',()=>{
  const p=sample(),ids=p.placements.map(p=>p.id),background=setPlacementsBackground(p,[ids[2]],true);
  assert.equal(background.placements.find(p=>p.id===ids[2])!.zIndex,0);assert.equal(background.placements.find(p=>p.id===ids[2])!.locked,true);
  assert.deepEqual(new Set(selectAllEditable(background)),new Set(ids.slice(0,2)));assert.throws(()=>rotatePlacements(background,[ids[0],ids[2]],15),/锁定/);
  assert.equal(undoHistory(commitHistory(createHistory(p),background)).present,p);
  const cleared=setPlacementsBackground(background,[ids[2]],false);assert.equal(cleared.placements.find(p=>p.id===ids[2])!.locked,false);
  const grouped=groupPlacements(p,ids.slice(0,2)),locked=setPlacementsLocked(grouped,[ids[0]],true);assert.deepEqual(selectAllEditable(locked),[ids[2]]);
});

test('automatic layout preserves fixed group offsets and leaves locked background untouched',()=>{
  const p=sample(),ids=p.placements.map(p=>p.id),grouped=groupPlacements(p,ids.slice(0,2)),bg=setPlacementsBackground(grouped,[ids[2]],true);
  const result=proposeAutoLayout(bg);assert.ok(result.ok);if(!result.ok)return;
  const first=result.project.placements.find(p=>p.id===ids[0])!,second=result.project.placements.find(p=>p.id===ids[1])!;
  near(second.xMm-first.xMm,140);near(second.yMm-first.yMm,0);assert.equal(first.groupId,second.groupId);
  assert.equal(result.project.placements.find(p=>p.id===ids[2]),bg.placements.find(p=>p.id===ids[2]));
  const foregroundLocked=setPlacementsLocked(grouped,[ids[0]],true);assert.equal(proposeAutoLayout(foregroundLocked).ok,false);
});

test('alignment snaps occupied group bounds to surface and neighbors within the requested tolerance',()=>{
  const p=sample(),ids=p.placements.map(p=>p.id),before=JSON.stringify(p);
  const snapped=snapSelection(p,[ids[0]],{xMm:-47,yMm:203},{toleranceMm:4});
  near(snapped.delta.xMm,-50);near(snapped.delta.yMm,203);assert.ok(snapped.guides.some(g=>g.axis==='x'&&g.coordinateMm===0&&g.source==='surface'));
  const neighbor=snapSelection(p,[ids[0]],{xMm:138,yMm:200},{toleranceMm:3});near(neighbor.delta.xMm,140);assert.ok(neighbor.guides.some(g=>g.source==='placement'));
  const grid=snapSelection(p,[ids[0]],{xMm:8,yMm:12},{toleranceMm:0,gridMm:5});near(grid.delta.xMm,10);near(grid.delta.yMm,10);
  const gridOnly=snapSelection(p,[ids[0]],{xMm:-47,yMm:203},{toleranceMm:6,gridMm:5,guidesEnabled:false});near(gridOnly.delta.xMm,-45);assert.deepEqual(gridOnly.guides,[]);
  assert.equal(JSON.stringify(p),before);assert.throws(()=>snapSelection(p,[ids[0]],{xMm:0,yMm:0},{toleranceMm:NaN}),/距离/);
});

test('fixed groups and explicit backgrounds roundtrip while legacy absence and invalid fields are handled',()=>{
  const p=sample(),ids=p.placements.map(p=>p.id),next=setPlacementsBackground(groupPlacements(p,ids.slice(0,2)),[ids[2]],true);
  const restored=parseProject(serializeProject(next));assert.ok(restored.ok);if(restored.ok)assert.deepEqual(restored.project.placements,next.placements);
  const old=parseProject(serializeProject(p));assert.ok(old.ok);if(old.ok)assert.ok(old.project.placements.every(p=>p.groupId===undefined&&p.isBackground===undefined));
  const bad=JSON.parse(serializeProject(next));bad.placements[0].groupId='../bad';assert.equal(parseProject(JSON.stringify(bad)).ok,false);
  const badFlag=JSON.parse(serializeProject(next));badFlag.placements[0].isBackground='yes';assert.equal(parseProject(JSON.stringify(badFlag)).ok,false);
});
