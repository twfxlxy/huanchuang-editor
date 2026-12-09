import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addPlacement,createProject,importAssets,resizePlacement,serializeProject,parseProject,setSurfaceSize,movePlacements,rotatePlacements,planPrint,createManualPrintHistory,movePrintItem,addPrintPage,deleteEmptyPrintPage,commitPrintLayout,undoPrintLayout,redoPrintLayout,resetPrintLayout,isPrintLayoutCompatible,validateManualPrintLayout,validatePrintPlan,toPrintPlan,setManualPrintLayout,isSavedPrintLayoutCurrent} from './index.ts';
import type {Project,PrintPlan} from './contracts.ts';
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1WQAAAAASUVORK5CYII=';
function sample(count=3){let p=importAssets(createProject(),[{id:'original',name:'transparent-square.png',relativePath:'square.png',mime:'image/png',dataUrl:PNG,pixelWidth:1,pixelHeight:1}]).project;for(let n=0;n<count;n++){p=addPlacement(p,p.assets[0].id);p=resizePlacement(p,p.placements.at(-1)!.id,'width',165)}return p}
function auto(p:Project,options:Parameters<typeof planPrint>[1]={}):PrintPlan{const result=planPrint(p,options);assert.ok(result.ok);return result.plan}

test('cross-page manual move keeps every instance and true size, clamps safety zone, and removes only empty pages',()=>{
  const p=sample(),before=serializeProject(p),h=createManualPrintHistory(auto(p));assert.equal(h.present.pages.length,3);
  const source=h.present.pages[0],target=h.present.pages[2],item=source.items[0];
  const moved=movePrintItem(h.present,item.instanceId,target.pageId,{xMm:10000,yMm:-10});
  assert.equal(moved.pages.length,2);assert.equal(moved.pages[1].pageId,target.pageId);assert.equal(moved.pages[1].index,1);
  const actual=moved.pages[1].items.at(-1)!;assert.equal(actual.instanceId,item.instanceId);assert.equal(actual.xMm,40);assert.equal(actual.yMm,5);assert.equal(actual.widthMm,165);assert.equal(actual.heightMm,165);assert.equal(actual.scale,item.scale);
  assert.equal(new Set(moved.pages.flatMap(p=>p.items.map(i=>i.instanceId))).size,3);assert.equal(serializeProject(p),before);
  assert.deepEqual(toPrintPlan(moved,p).pages.flatMap(p=>p.items).map(i=>i.placementId).sort(),p.placements.map(p=>p.id).sort());
});
test('transparent image outer-box overlap is advisory and moved item order is the PDF drawing order',()=>{
  const p=sample(2),h=createManualPrintHistory(auto(p)),a=h.present.pages[0],b=h.present.pages[1],item=a.items[0];
  const joined=movePrintItem(h.present,item.instanceId,b.pageId,{xMm:5,yMm:5}),v=validateManualPrintLayout(joined,p);
  assert.ok(v.valid);assert.equal(v.errors.length,0);assert.equal(v.warnings.length,1);assert.equal(joined.pages.length,1);
  assert.equal(joined.pages[0].items.at(-1)!.instanceId,item.instanceId);assert.deepEqual(toPrintPlan(joined,p).pages[0].items.map(i=>i.placementId),joined.pages[0].items.map(i=>i.instanceId));
});
test('manual page edits preserve stable ids, refuse nonempty deletion and are individually undoable',()=>{
  let h=createManualPrintHistory(auto(sample(2)));const original=h.present,added=addPrintPage(original),pageId=added.pages.at(-1)!.pageId;
  assert.equal(added.pages[0].pageId,original.pages[0].pageId);assert.throws(()=>deleteEmptyPrintPage(added,added.pages[0].pageId),/仍有素材/);
  h=commitPrintLayout(h,added);h=commitPrintLayout(h,deleteEmptyPrintPage(h.present,pageId));assert.equal(h.present.pages.length,2);
  h=undoPrintLayout(h);assert.equal(h.present.pages.at(-1)!.pageId,pageId);h=redoPrintLayout(h);assert.equal(h.present.pages.length,2);
  const moved=movePrintItem(h.present,h.present.pages[0].items[0].instanceId,h.present.pages[1].pageId,{xMm:10,yMm:20});h=commitPrintLayout(h,moved);const manual=h.present;
  h=resetPrintLayout(h);assert.deepEqual(h.present,original);assert.equal(h.present.manual,false);h=undoPrintLayout(h);assert.equal(h.present,manual);
  assert.equal(toPrintPlan(addPrintPage(original)).pages.length,2);
});
test('paper, selection, gap and explicit print scaling changes require clear reset while compatible layouts restore',()=>{
  const p=sample(2),plan=auto(p),h=createManualPrintHistory(plan),saved=movePrintItem(h.present,h.present.pages[0].items[0].instanceId,h.present.pages[1].pageId,{xMm:8,yMm:9});
  assert.ok(isPrintLayoutCompatible(saved,plan));assert.deepEqual(createManualPrintHistory(plan,saved).present,saved);
  const persisted=setManualPrintLayout(p,saved);
  for(const edited of [setSurfaceSize(persisted,300,600),movePlacements(persisted,[p.placements[0].id],{xMm:20,yMm:30}),rotatePlacements(persisted,[p.placements[0].id],37)]){assert.ok(isSavedPrintLayoutCurrent(edited));assert.ok(isPrintLayoutCompatible(saved,auto(edited)))}
  for(const next of [auto(p,{settings:{gapMm:4}}),auto(p,{settings:{widthMm:297,heightMm:420,paperId:'a3',paperLabel:'A3'}}),auto(p,{selectedPlacementIds:[p.placements[0].id]})]){assert.equal(isPrintLayoutCompatible(saved,next),false);assert.throws(()=>createManualPrintHistory(next,saved),/重新自动排纸/)}
});
test('rotated printable boxes clamp by occupied bounds without changing pre-rotation dimensions',()=>{
  const p=sample(1),base=auto(p),item={...base.pages[0].items[0],widthMm:180,heightMm:100,rotation:90 as const};
  const plan:PrintPlan={...base,settings:{...base.settings,widthMm:110,heightMm:210},pages:[{index:0,widthMm:110,heightMm:210,items:[{...item,xMm:5,yMm:5}]}]};
  const layout=createManualPrintHistory(plan).present,next=movePrintItem(layout,layout.pages[0].items[0].instanceId,layout.pages[0].pageId,{xMm:999,yMm:999}),m=next.pages[0].items[0];
  assert.equal(m.xMm,5);assert.equal(m.yMm,15);assert.equal(m.widthMm,180);assert.equal(m.heightMm,100);assert.equal(m.rotation,90);
});
test('manual layout persists without copied images/history; old files stay compatible and stale geometry warns without data loss',()=>{
  const p=sample(2),h=createManualPrintHistory(auto(p)),layout=movePrintItem(h.present,h.present.pages[0].items[0].instanceId,h.present.pages[1].pageId,{xMm:20,yMm:30});
  const saved=setManualPrintLayout(p,layout),restored=parseProject(serializeProject(saved));assert.ok(restored.ok);assert.deepEqual(restored.project.manualPrintLayout,layout);assert.ok(isSavedPrintLayoutCurrent(restored.project));
  assert.ok(!JSON.stringify(layout).includes('base64'));assert.ok(!('past' in layout));assert.equal(parseProject(serializeProject(p)).ok,true);
  const changed=resizePlacement(saved,p.placements[0].id,'width',150),stale=parseProject(serializeProject(changed));assert.ok(stale.ok);assert.deepEqual(stale.project.manualPrintLayout,layout);assert.ok(stale.warnings.some(w=>w.includes('手动排纸')));assert.equal(isSavedPrintLayoutCurrent(stale.project),false);assert.throws(()=>toPrintPlan(layout,changed),/实际尺寸已变化/);
});
test('invalid persisted/export layouts reject overflow, missing/duplicate items, modified sizes, ids and malformed scale records',()=>{
  const p=sample(2),layout=createManualPrintHistory(auto(p)).present;
  for(const mutate of [
    (l:typeof layout)=>{l.pages[0].items[0].xMm=-1},
    (l:typeof layout)=>{l.pages[0].items[0].widthMm=160},
    (l:typeof layout)=>{l.pages[0].items=[]},
    (l:typeof layout)=>{l.pages[1].items.push({...l.pages[0].items[0]})},
    (l:typeof layout)=>{l.pages[1].pageId=l.pages[0].pageId},
    (l:typeof layout)=>{l.pages[0].items[0].instanceId='wrong'},
  ]){const bad=structuredClone(layout);mutate(bad);assert.equal(validateManualPrintLayout(bad).valid,false);assert.throws(()=>toPrintPlan(bad));assert.equal(parseProject(JSON.stringify({...p,manualPrintLayout:bad})).ok,false)}
  assert.equal(validatePrintPlan({...layout,adjustments:[null]}).valid,false);
  const bad=structuredClone(layout);bad.pages[0].items[0].xMm=NaN;assert.equal(validateManualPrintLayout(bad).valid,false);
});
test('explicit oversized printing scale survives manual moves and cannot modify artwork dimensions',()=>{
  let p=sample(1);p=resizePlacement(p,p.placements[0].id,'width',400);const before=serializeProject(p),plan=auto(p,{shrinkOversized:true}),h=createManualPrintHistory(plan),a=h.present.pages[0].items[0],withEmpty=addPrintPage(h.present);
  const moved=movePrintItem(withEmpty,a.instanceId,withEmpty.pages[1].pageId,{xMm:20,yMm:20});assert.equal(moved.pages[0].items[0].scale,.5);assert.equal(moved.pages[0].items[0].widthMm,200);assert.ok(validatePrintPlan(toPrintPlan(moved),p).valid);assert.equal(serializeProject(p),before);
  const almost=resizePlacement(p,p.placements[0].id,'width',200.00001);assert.ok(validatePrintPlan(auto(almost,{shrinkOversized:true}),almost).valid);
});
