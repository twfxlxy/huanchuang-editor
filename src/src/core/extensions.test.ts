import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addPlacement,applyLibraryTemplate,applyTemplateProject,checkGeometry,clearPlacementCrop,commitHistory,createHistory,createProject,duplicatePlacement,importAssets,importLibrary,movePlacement,movePlacements,parseProject,planPrint,PRINT_FOOTER_MM,resizePlacement,saveLibraryTemplate,scalePlacements,serializeProject,setOverflow,setPlacementCrop,setPlacementLocked,setReferenceImage,setSurfaceSize,setWorkKind,switchLibrary,transformPlacements,undoHistory} from './index.ts';
import type {ImportedImage,Project} from './contracts.ts';
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1WQAAAAASUVORK5CYII=';
const image=(id='one',w=1,h=1):ImportedImage=>({id,name:id+'.png',relativePath:id+'.png',mime:'image/png',dataUrl:PNG,pixelWidth:w,pixelHeight:h});
function sample(count=1,w=1,h=1):Project{
  let p=importAssets(setSurfaceSize(createProject(),600,800),[image('one',w,h)]).project;
  p=addPlacement(p,p.assets[0].id,{xMm:30,yMm:40});p=resizePlacement(p,p.placements[0].id,'width',100);
  for(let i=1;i<count;i++)p=duplicatePlacement(p,p.placements[0].id);
  return p;
}
test('schema1 self-contained files migrate without changing geometry or pixels',()=>{
  const original=sample(2),old=JSON.parse(JSON.stringify(original));old.schemaVersion=1;
  delete old.workKind;delete old.printSettings;delete old.libraries;delete old.activeLibraryId;delete old.surface.overflowMm;
  for(const asset of old.assets)delete asset.libraryId;
  const parsed=parseProject(JSON.stringify(old));assert.ok(parsed.ok);if(!parsed.ok)return;
  assert.equal(parsed.project.schemaVersion,2);assert.deepEqual(parsed.project.placements,original.placements);
  assert.equal(parsed.project.assets[0].dataUrl,PNG);assert.equal(parsed.project.surface.overflowMm,0);
  assert.equal(parsed.project.printSettings.paperId,'a4');assert.equal(parsed.project.libraries.length,1);
});
test('multi-page printing includes every chosen instance exactly once without resizing',()=>{
  const p=sample(19),before=JSON.stringify(p),result=planPrint(p);assert.ok(result.ok);if(!result.ok)return;
  assert.ok(result.plan.pages.length>1);assert.equal(result.plan.adjustments.length,0);
  const output=result.plan.pages.flatMap(page=>page.items);assert.equal(output.length,19);
  assert.equal(new Set(output.map(item=>item.placementId)).size,19);
  for(const item of output){assert.equal(item.widthMm,100);assert.equal(item.heightMm,100);assert.equal(item.scale,1)}
  assert.equal(JSON.stringify(p),before);assert.deepEqual(planPrint(p),result);
});
test('printing uses 90-degree packing and keeps the footer clear',()=>{
  let p=sample(1,250,180);p=resizePlacement(p,p.placements[0].id,'width',250);
  const result=planPrint(p);assert.ok(result.ok);if(!result.ok)return;
  const item=result.plan.pages[0].items[0];assert.equal(item.rotation,90);assert.equal(item.widthMm,250);assert.equal(item.heightMm,180);
  assert.ok(item.xMm+item.heightMm<=205+1e-6);assert.ok(item.yMm+item.widthMm<=297-5-PRINT_FOOTER_MM+1e-6);
  const noRotation=planPrint(p,{settings:{allowRotation:false}});assert.equal(noRotation.ok,false);
});
test('oversized printing requires explicit approval and scales only oversized items',()=>{
  let p=sample(2);p=resizePlacement(p,p.placements[0].id,'width',500);const before=JSON.stringify(p);
  const denied=planPrint(p);assert.equal(denied.ok,false);if(!denied.ok){assert.equal(denied.reason,'oversized');assert.equal(denied.oversized.length,1)}
  const allowed=planPrint(p,{shrinkOversized:true});assert.ok(allowed.ok);if(!allowed.ok)return;
  assert.equal(allowed.plan.adjustments.length,1);assert.ok(allowed.plan.adjustments[0].scale<1);
  const regular=allowed.plan.pages.flatMap(page=>page.items).find(item=>item.placementId===p.placements[1].id)!;
  assert.equal(regular.widthMm,100);assert.equal(regular.scale,1);assert.equal(JSON.stringify(p),before);
});
test('printing rejects empty, missing and duplicate selections rather than dropping items',()=>{
  const p=sample(2);
  const empty=planPrint(p,{selectedPlacementIds:[]});assert.equal(empty.ok,false);if(!empty.ok)assert.equal(empty.reason,'empty');
  assert.equal(planPrint(p,{selectedPlacementIds:['missing']}).ok,false);
  assert.equal(planPrint(p,{selectedPlacementIds:[p.placements[0].id,p.placements[0].id]}).ok,false);
  const malformed=JSON.parse(serializeProject(p));malformed.printSettings.paperLabel={unexpected:'object'};
  assert.equal(parseProject(JSON.stringify(malformed)).ok,false);
  const one=planPrint(p,{selectedPlacementIds:[p.placements[1].id]});assert.ok(one.ok);if(one.ok)assert.equal(one.plan.pages.flatMap(page=>page.items).length,1);
});
test('reference image persists independently and never appears in printing',()=>{
  const p=setReferenceImage(sample(),image('reference'));
  const restored=parseProject(serializeProject(p));assert.ok(restored.ok);if(restored.ok)assert.equal(restored.project.referenceImage?.dataUrl,PNG);
  assert.equal(p.assets.length,1);const printed=planPrint(p);assert.ok(printed.ok);if(printed.ok)assert.equal(printed.plan.pages.flatMap(page=>page.items).length,1);
});
test('group edits are atomic, undoable once, and reject a group containing a locked item',()=>{
  const p=sample(2),ids=p.placements.map(item=>item.id),moved=movePlacements(p,ids,{xMm:12,yMm:-8});
  assert.deepEqual(moved.placements.map(item=>item.xMm),p.placements.map(item=>item.xMm+12));
  const scaled=scalePlacements(p,ids,1.5);assert.ok(scaled.placements.every(item=>item.widthMm===150));
  const restored=undoHistory(commitHistory(createHistory(p),scaled));assert.equal(restored.present,p);
  const locked=setPlacementLocked(p,ids[1],true),snapshot=JSON.stringify(locked);
  assert.throws(()=>movePlacements(locked,ids,{xMm:10,yMm:10}),/锁定/);
  assert.throws(()=>transformPlacements(locked,ids.map(id=>({id,xMm:0,yMm:0,widthMm:20}))),/锁定/);
  assert.equal(JSON.stringify(locked),snapshot);
});
test('decor starts with no overflow; newspaper permits 50mm without changing artwork size',()=>{
  let p=sample();p=movePlacement(p,p.placements[0].id,{xMm:-20,yMm:-30});assert.ok(checkGeometry(p).length);
  const newspaper=setWorkKind(p,'newspaper');assert.equal(newspaper.surface.overflowMm,50);assert.equal(checkGeometry(newspaper).length,0);
  assert.equal(newspaper.surface.widthMm,p.surface.widthMm);assert.equal(newspaper.printSettings,p.printSettings);
  assert.ok(checkGeometry(setOverflow(newspaper,10)).length);
});
test('non-destructive template crop keeps source scale and restores its original frame',()=>{
  const p=sample(),id=p.placements[0].id,cropped=setPlacementCrop(p,id,{x:.1,y:.2,width:.5,height:.25});
  assert.equal(cropped.placements[0].widthMm,50);assert.equal(cropped.placements[0].heightMm,25);
  assert.equal(cropped.placements[0].xMm,40);assert.equal(cropped.placements[0].yMm,60);assert.equal(checkGeometry(cropped).length,0);
  const restored=clearPlacementCrop(cropped,id);assert.equal(restored.placements[0].widthMm,100);assert.equal(restored.placements[0].xMm,30);
  const parsed=parseProject(serializeProject(cropped));assert.ok(parsed.ok);if(parsed.ok)assert.deepEqual(parsed.project.placements[0].crop,cropped.placements[0].crop);
  const print=planPrint(cropped);assert.ok(print.ok);if(print.ok)assert.deepEqual(print.plan.pages[0].items[0].crop,cropped.placements[0].crop);
  assert.equal(cropped.assets[0].dataUrl,PNG);
});
test('library keep/replace/cancel and self-contained default templates preserve recovery',()=>{
  const p=sample(),imported=importLibrary(p,[image('second')],'第二素材包','keep');
  assert.equal(imported.project.placements.length,1);assert.equal(imported.project.libraries.length,2);
  assert.equal(importLibrary(p,[image('second')],'第二素材包','cancel').project,p);
  const replaced=switchLibrary(imported.project,imported.libraryId!,'replace');assert.equal(replaced.placements.length,0);
  const saved=saveLibraryTemplate(p),modified=movePlacement(saved,saved.placements[0].id,{xMm:300,yMm:300});
  const reset=applyLibraryTemplate(modified);assert.deepEqual(reset.placements,p.placements);
  const parsed=parseProject(serializeProject(saved));assert.ok(parsed.ok);if(parsed.ok){const applied=applyTemplateProject(imported.project,parsed.project);assert.equal(applied.id,imported.project.id);assert.equal(applied.assets[0].dataUrl,PNG)}
  const broken=JSON.parse(serializeProject(saved));broken.libraries[0].defaultTemplate.placements[0].assetId='missing';assert.equal(parseProject(JSON.stringify(broken)).ok,false);
});
