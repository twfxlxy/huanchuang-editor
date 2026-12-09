import { test } from 'node:test';
import assert from 'node:assert/strict';
import {classroomFrame,classroomToWorld,classroomToSurface,classroomWarnings,defaultClassroomSettings,readClassroomSettings} from './classroom.ts';
import type {ClassroomWall} from './classroom.ts';
import {createProject,setSurfaceSize} from './project.ts';

test('millimetre wall mapping keeps all four orientations and reverses exactly',()=>{
  const p=setSurfaceSize(createProject(),800,1300);
  for(const wall of ['front','back','left','right'] as ClassroomWall[]){
    const s={...defaultClassroomSettings(p),wall,offsetMm:1000,bottomMm:500};
    const f=classroomFrame(p,s);
    const cross={x:f.right.y*f.up.z-f.right.z*f.up.y,y:f.right.z*f.up.x-f.right.x*f.up.z,z:f.right.x*f.up.y-f.right.y*f.up.x};
    for(const k of ['x','y','z'] as const)assert.ok(Math.abs(cross[k]-f.normal[k])<1e-12);
    for(const point of [{xMm:0,yMm:0},{xMm:800,yMm:1300},{xMm:-50,yMm:1350},{xMm:137.25,yMm:84.125}]){
      const back=classroomToSurface(p,s,classroomToWorld(p,s,point,1));
      assert.ok(Math.abs(back.xMm-point.xMm)<1e-9);assert.ok(Math.abs(back.yMm-point.yMm)<1e-9);
    }
  }
  const s={...defaultClassroomSettings(p),wall:'front' as const,offsetMm:1000,bottomMm:500};
  const topLeft=classroomToWorld(p,s,{xMm:0,yMm:0});
  assert.ok(Math.abs(topLeft.x-.6)<1e-12);assert.ok(Math.abs(topLeft.y-1.8)<1e-12);assert.equal(topLeft.z,-4.3);
});
test('settings validation does not coerce or clamp invalid user values',()=>{
  const p=createProject(),s=defaultClassroomSettings(p);
  assert.deepEqual(readClassroomSettings({...s,extra:true}),s);
  for(const raw of [null,[],{}, {...s,wall:'ceiling'}, {...s,offsetMm:NaN},{...s,bottomMm:'500'}, {...s,room:{...s.room,widthMm:3000}}, {...s,room:{...s.room,depthMm:5999}}, {...s,room:{...s.room,heightMm:2799}}, {...s,room:{...s.room,heightMm:Infinity}}])assert.throws(()=>readClassroomSettings(raw));
  assert.deepEqual(readClassroomSettings({...s,room:{widthMm:6000,depthMm:6000,heightMm:2800}}).room,{widthMm:6000,depthMm:6000,heightMm:2800});
  assert.equal(readClassroomSettings({...s,bottomMm:-50}).bottomMm,-50);
});
test('boundary and occupancy warnings never mutate geometry or print layout',()=>{
  const p=setSurfaceSize(createProject(),8000,4000),before=structuredClone(p),s={...defaultClassroomSettings(p),bottomMm:-20};
  const warnings=classroomWarnings(p,s);
  assert.ok(warnings.some(w=>w.includes('左右')));assert.ok(warnings.some(w=>w.includes('地面')));assert.ok(warnings.some(w=>w.includes('净高')));assert.ok(warnings.some(w=>w.includes('黑板')));
  assert.deepEqual(p,before);assert.equal(s.bottomMm,-20);
});
test('artwork beyond the full surface plus overflow is reported without changing data',()=>{
  const p=setSurfaceSize(createProject(),800,1300);p.surface.overflowMm=50;
  p.assets=[{id:'a',name:'越界素材',mime:'image/png',dataUrl:'unused',pixelWidth:2,pixelHeight:1,sizeBasis:'full-image',suggestedWidthMm:200,dimensionSource:{kind:'user-input',label:'测试'}}];
  p.placements=[{id:'p',assetId:'a',xMm:760,yMm:100,widthMm:200,heightMm:100,rotationDeg:37,zIndex:0,locked:false,aspectLocked:true,dimensionSource:{kind:'user-input',label:'测试'}}];
  const before=structuredClone(p),warnings=classroomWarnings(p,defaultClassroomSettings(p));
  assert.ok(warnings.some(w=>w.includes('超出作品显示范围')&&w.includes('返回二维')));assert.deepEqual(p,before);
});
