import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addPlacement,checkGeometry,clearPlacementCrop,commitHistory,createHistory,createProject,duplicatePlacement,importAssets,movePlacement,normalizeAngle,parseProject,placementBounds,planPrint,proposeAutoLayout,resizePlacement,rotatePlacements,saveLibraryTemplate,selectionBounds,serializeProject,setPlacementCrop,setPlacementLocked,setSurfaceSize,transformPlacements,undoHistory} from './index.ts';
import type {Project} from './contracts.ts';
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1WQAAAAASUVORK5CYII=';
function sample(ratio=2):Project{
  let p=importAssets(setSurfaceSize(createProject(),600,600),[{id:'source',name:'source.png',relativePath:'source.png',mime:'image/png',dataUrl:PNG,pixelWidth:ratio,pixelHeight:1}]).project;
  p=addPlacement(p,p.assets[0].id,{xMm:100,yMm:100});
  return resizePlacement(p,p.placements[0].id,'width',100);
}
const near=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);

test('single rotation keeps the physical frame and its centre, normalizes angle and preserves source bytes',()=>{
  const p=sample(),before=p.placements[0],rotated=rotatePlacements(p,[before.id],-315),after=rotated.placements[0];
  assert.equal(after.rotationDeg,45);assert.equal(after.widthMm,before.widthMm);assert.equal(after.heightMm,before.heightMm);
  near(after.xMm+after.widthMm/2,before.xMm+before.widthMm/2);near(after.yMm+after.heightMm/2,before.yMm+before.heightMm/2);
  assert.equal(rotated.assets,p.assets);assert.equal(rotated.assets[0].dataUrl,PNG);assert.equal(before.rotationDeg,undefined);
  assert.equal(rotatePlacements(rotated,[before.id],360),rotated);assert.equal(normalizeAngle(735),15);
  assert.throws(()=>rotatePlacements(p,[before.id],NaN),/角度/);
});

test('group rotation orbits the shared bounds centre in one undo and refuses any locked item',()=>{
  let p=sample();p=duplicatePlacement(p,p.placements[0].id);p=movePlacement(p,p.placements[1].id,{xMm:300,yMm:200});
  const ids=p.placements.map(v=>v.id),rotated=rotatePlacements(p,ids,90);
  near(rotated.placements[0].xMm,250);near(rotated.placements[0].yMm,50);
  near(rotated.placements[1].xMm,150);near(rotated.placements[1].yMm,250);
  for(const item of rotated.placements){assert.equal(item.rotationDeg,90);assert.equal(item.widthMm,100);assert.equal(item.heightMm,50)}
  const history=commitHistory(createHistory(p),rotated);assert.equal(history.past.length,1);assert.equal(undoHistory(history).present,p);
  const locked=setPlacementLocked(p,ids[1],true);assert.throws(()=>rotatePlacements(locked,ids,15),/锁定/);assert.equal(locked.placements[0].rotationDeg,undefined);
});

test('rotated bounds drive surface warnings and automatic layout without changing sizes or angles',()=>{
  let p=sample();p=movePlacement(p,p.placements[0].id,{xMm:0,yMm:0});p=rotatePlacements(p,[p.placements[0].id],90);
  const bounds=placementBounds(p.placements[0]);near(bounds.xMm,25);near(bounds.yMm,-25);near(bounds.widthMm,50);near(bounds.heightMm,100);
  const warning=checkGeometry(p).find(v=>v.code==='outside-surface');assert.ok(warning);near(warning!.overflowMm!.top,25);
  const groupBounds=selectionBounds(p,[p.placements[0].id])!;near(groupBounds.xMm,bounds.xMm);near(groupBounds.yMm,bounds.yMm);near(groupBounds.widthMm,bounds.widthMm);near(groupBounds.heightMm,bounds.heightMm);
  let narrow=sample(10);narrow=setSurfaceSize(narrow,100,250);narrow=resizePlacement(narrow,narrow.placements[0].id,'width',200);narrow=rotatePlacements(narrow,[narrow.placements[0].id],90);
  const layout=proposeAutoLayout(narrow);assert.ok(layout.ok);if(!layout.ok)return;
  assert.equal(layout.project.placements[0].widthMm,200);assert.equal(layout.project.placements[0].heightMm,20);assert.equal(layout.project.placements[0].rotationDeg,90);assert.equal(checkGeometry(layout.project).length,0);
});

test('rotation survives project/default-template save, legacy absence means zero, and malformed angles are rejected',()=>{
  const old=sample(1),legacy=parseProject(serializeProject(old));assert.ok(legacy.ok);if(legacy.ok)assert.equal(legacy.project.placements[0].rotationDeg??0,0);
  const id=old.placements[0].id,rotated=rotatePlacements(old,[id],37.5),saved=saveLibraryTemplate(rotated),restored=parseProject(serializeProject(saved));
  assert.ok(restored.ok);if(restored.ok){assert.equal(restored.project.placements[0].rotationDeg,37.5);assert.equal(restored.project.libraries[0].defaultTemplate!.placements[0].rotationDeg,37.5)}
  const malformed=JSON.parse(serializeProject(saved));malformed.placements[0].rotationDeg='90';assert.equal(parseProject(JSON.stringify(malformed)).ok,false);
  const gesture=transformPlacements(old,[{id,xMm:90,yMm:80,widthMm:100,rotationDeg:405}]);assert.equal(gesture.placements[0].rotationDeg,45);assert.equal(gesture.placements[0].heightMm,100);
});

test('rotation and non-destructive template crop retain source scale; material printing stays independent',()=>{
  const p=sample(),id=p.placements[0].id,rotated=rotatePlacements(p,[id],90);
  const cropped=setPlacementCrop(rotated,id,{x:.25,y:0,width:.5,height:1});
  assert.equal(cropped.placements[0].widthMm,50);assert.equal(cropped.placements[0].heightMm,50);assert.equal(cropped.placements[0].rotationDeg,90);
  const restored=clearPlacementCrop(cropped,id);near(restored.placements[0].xMm,p.placements[0].xMm);near(restored.placements[0].yMm,p.placements[0].yMm);
  const normalPrint=planPrint(p),rotatedPrint=planPrint(rotated);assert.ok(normalPrint.ok&&rotatedPrint.ok);
  if(normalPrint.ok&&rotatedPrint.ok)assert.deepEqual(rotatedPrint.plan,normalPrint.plan);
  assert.equal(cropped.assets[0].dataUrl,p.assets[0].dataUrl);
});
