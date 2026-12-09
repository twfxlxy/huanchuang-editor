import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkSession} from './session.ts';
import type {Project} from '../core/contracts.ts';
import type {WorkSummary} from './types.ts';
const project=(name:string)=>({name} as Project);
const summary=(id:string,name:string,revision=1):WorkSummary=>({id,name,revision,createdAt:'',updatedAt:'',thumbnailDataUrl:'',widthMm:1,heightMm:1,placementCount:0});
test('debounce writes latest state, creates independent entries, and serialises in-flight changes',async()=>{
  const saved:{name:string;id:string}[]=[],resolvers:(()=>void)[]=[];let ids=0,hold=true;
  const session=createWorkSession({delayMs:10000,library:{save:async(p,e)=>{if(hold)await new Promise<void>(resolve=>resolvers.push(resolve));const item=summary(e?.id||`entry-${++ids}`,p.name,(e?.revision||0)+1);saved.push({name:p.name,id:item.id});return item;}}});
  session.schedule(project('A1'));session.schedule(project('A2'));const flushing=session.flush();await new Promise(r=>setTimeout(r,0));session.schedule(project('A3'));hold=false;resolvers[0]();await flushing;
  assert.deepEqual(saved,[{name:'A2',id:'entry-1'},{name:'A3',id:'entry-1'}]);assert.equal(session.dirty,false);
  session.bind(undefined);session.schedule(project('B'));await session.flush();assert.equal(session.currentId,'entry-2');assert.equal(saved.at(-1)?.name,'B');
});
test('failed save reports error and retains dirty data; navigation binding refuses until retry succeeds',async()=>{
  let fail=true,errors=0;const session=createWorkSession({delayMs:10000,onError:()=>errors++,library:{save:async p=>{if(fail)throw Error('disk full');return summary('safe',p.name);}}});
  session.schedule(project('must survive'));await assert.rejects(session.flush(),/disk full/);assert.equal(errors,1);assert.equal(session.dirty,true);assert.throws(()=>session.bind(undefined),/尚未保存/);
  fail=false;const saved=await session.flush();assert.equal(saved?.name,'must survive');assert.equal(session.dirty,false);
});
test('concurrent flush calls do not create duplicate entries',async()=>{
  let calls=0;const session=createWorkSession({delayMs:10000,library:{save:async p=>{calls++;return summary('one',p.name);}}});session.schedule(project('A'));await Promise.all([session.flush(),session.flush(),session.flush()]);assert.equal(calls,1);assert.equal(session.currentId,'one');
});
