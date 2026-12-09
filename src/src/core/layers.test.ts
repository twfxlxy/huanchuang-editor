import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addPlacement,createProject,groupPlacements,importAssets,layerTree,panelOrder,parseProject,reorderLayers,serializeProject,setGroupName,setPlacementLabel,setPlacementsHidden,setSurfaceSize,ungroupPlacements,layerLabel,selectAllEditable,hiddenCount} from './index.ts';
import type {Project} from './contracts.ts';
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1WQAAAAASUVORK5CYII=';
function four():Project{let p=importAssets(setSurfaceSize(createProject(),3000,1000),[{id:'s',name:'云朵.png',relativePath:'云朵.png',mime:'image/png',dataUrl:PNG,pixelWidth:1,pixelHeight:1}]).project;for(const x of [0,500,1000,1500])p=addPlacement(p,p.assets[0].id,{xMm:x,yMm:100});return p}
const ids=(p:Project)=>[...p.placements].sort((a,b)=>b.zIndex-a.zIndex).map(v=>v.id);
test('grouping names the group and makes members neighbours in the layer order',()=>{
  let p=four();const [a,b,c,d]=p.placements.map(v=>v.id); // z: a0 b1 c2 d3 → top d
  p=groupPlacements(p,[a,c]);
  const tree=layerTree(p);assert.deepEqual(tree.map(n=>n.type),['item','group','item']);
  const g=tree[1];assert.ok(g.type==='group'&&g.name==='组合 1'&&g.members.map(m=>m.id).join()===[c,a].join());
  assert.deepEqual(ids(p),[d,c,a,b]);
  p=setGroupName(p,g.type==='group'?g.groupId:'','标题区');assert.equal(layerTree(p)[1].type==='group'&&(layerTree(p)[1] as {name:string}).name,'标题区');
  p=ungroupPlacements(p,[a]);assert.equal(p.groupNames,undefined);assert.ok(p.placements.every(v=>!v.groupId));
});
test('hide, rename, select-all skips hidden; round trip keeps the new fields',()=>{
  let p=four();const [a,b]=p.placements.map(v=>v.id);
  p=setPlacementsHidden(p,[a],true);assert.equal(hiddenCount(p),1);assert.ok(!selectAllEditable(p).includes(a));
  p=setPlacementLabel(p,b,'  左边的云 ');assert.equal(layerLabel(p,p.placements[1]),'左边的云');
  p=setPlacementLabel(p,b,'云朵');assert.equal(p.placements[1].label,undefined,'same as asset name → back to default');
  p=setPlacementLabel(p,b,'右云');p=groupPlacements(p,[p.placements[2].id,p.placements[3].id]);
  const again=parseProject(serializeProject(p));assert.ok(again.ok);
  const q=again.ok?again.project:p;assert.equal(q.placements.find(v=>v.id===a)!.hidden,true);assert.equal(q.placements.find(v=>v.id===b)!.label,'右云');assert.ok(q.groupNames&&Object.values(q.groupNames)[0]==='组合 1');
  p=setPlacementsHidden(p,[a],false);assert.equal(p.placements[0].hidden,undefined);
});
test('drag reorder: into a group, out of a group, a group of one dissolves, unknown order rejected',()=>{
  let p=four();const [a,b,c,d]=p.placements.map(v=>v.id);p=groupPlacements(p,[c,d]);const gid=p.placements.find(v=>v.id===c)!.groupId!;
  // move a into the group (between d and c), b stays bottom
  p=reorderLayers(p,[{id:d,groupId:gid},{id:a,groupId:gid},{id:c,groupId:gid},{id:b}]);
  assert.deepEqual(ids(p),[d,a,c,b]);assert.equal(p.placements.find(v=>v.id===a)!.groupId,gid);
  // take c and d out → only a left → group dissolves, name dropped
  p=reorderLayers(p,[{id:d},{id:c},{id:a,groupId:gid},{id:b}]);
  assert.ok(p.placements.every(v=>!v.groupId));assert.equal(p.groupNames,undefined);
  assert.deepEqual(panelOrder(p).map(o=>o.id),[d,c,a,b]);
  assert.throws(()=>reorderLayers(p,[{id:a}]),/图层顺序无效/);
  assert.equal(reorderLayers(p,panelOrder(p)),p,'same order → same project (no extra undo step)');
});
test('older files without the new fields still open; bad hidden flag is rejected clearly',()=>{
  const p=four();const raw=JSON.parse(serializeProject(p));raw.placements[0].hidden='yes';
  const r=parseProject(JSON.stringify(raw));assert.equal(r.ok,false);assert.match(r.ok?'':r.errors.join(),/隐藏标记无效/);
  raw.placements[0].hidden=undefined;raw.groupNames={'不存在':'x'};const r2=parseProject(JSON.stringify(raw));assert.ok(r2.ok&&!r2.project.groupNames);
});
