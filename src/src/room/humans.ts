import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {modelUrl} from './assets';
export async function loadStudents(){return (await new GLTFLoader().loadAsync(modelUrl('pupils-smooth'))).scene;}
export function animateStudent(g:T.Group,time:number,moving:boolean){const swing=moving?Math.sin(time*.009)*.28:0;for(const name of ['ArmL','ArmR','LegL','LegR']){const part=g.userData[name] as T.Object3D|undefined;if(part)part.rotation.x=swing*(name==='ArmL'||name==='LegR'?1:-1)}}
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

export const sizeProfiles={
 small:{label:'127.5 cm · 桌55 / 椅30',height:1.275,desk:.55,seat:.30,range:'120–134 cm'},
 middle:{label:'135 cm · 桌58 / 椅32',height:1.35,desk:.58,seat:.32,range:'128–142 cm'},
 large:{label:'150 cm · 桌64 / 椅36',height:1.50,desk:.64,seat:.36,range:'143–157 cm'}
};
export type SizeProfile=keyof typeof sizeProfiles;
export interface SeatPosition{x:number;z:number;row:number;column:number}
// Height and desk/seat heights are calibrated. Individual limb and face shapes remain illustrative.
export function human(height:number,material:(color:string)=>T.Material,index=0,seat?:{seat:number;desk:number},toys?:T.Group){
 const template=toys?.getObjectByName((seat?'Sit':'Stand')+(index%3));
 if(template){const toy=template.clone(true);toy.traverse(o=>{if(o instanceof T.Mesh){o.geometry=o.geometry.clone();o.castShadow=true;o.receiveShadow=true;}else for(const name of ['ArmL','ArmR','LegL','LegR'])if(new RegExp('^'+name+'(?:[._]?\\d+)?$').test(o.name))toy.userData[name]=o});toy.scale.setScalar(height/1.35);toy.userData.height=height;toy.userData.seated=!!seat;toy.userData.style='smooth-pupil';return toy as T.Group;}
 const g=new T.Group(),s=height/1.35;const skin=['#deb38e','#d8ad88','#e6c19e'][index%3],shirt=['#dde8e7','#d5e1ed','#eee8dc'][index%3],pants='#465c73',hair=['#37352f','#403930','#292e2c'][index%3];
 function oval(x:number,y:number,z:number,rx:number,ry:number,rz:number,c:string){const m=new T.Mesh(new T.SphereGeometry(1,12,8),material(c));m.position.set(x,y,z);m.scale.set(rx,ry,rz);m.castShadow=true;g.add(m);return m}
 function box(x:number,y:number,z:number,w:number,h:number,d:number,c:string){const m=new T.Mesh(new T.BoxGeometry(w,h,d),material(c));m.position.set(x,y,z);m.castShadow=true;g.add(m)}
 function limb(a:number[],b:number[],radius:number,c:string){const va=new T.Vector3(...a as [number,number,number]),vb=new T.Vector3(...b as [number,number,number]);const m=new T.Mesh(new T.CylinderGeometry(radius,radius*.9,va.distanceTo(vb),8),material(c));m.position.copy(va).add(vb).multiplyScalar(.5);m.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),vb.sub(va).normalize());m.castShadow=true;g.add(m)}
 const base=seat?seat.seat/s:0,headY=seat?base+.576:1.231,shoulder=seat?base+.435:1.075,hip=seat?base+.055:.67;
 const torso=new T.Mesh(new T.CylinderGeometry(.147,.115,.40,8),material(shirt));torso.scale.z=.56;torso.position.set(0,seat?base+.255:.895,0);torso.castShadow=true;g.add(torso);oval(0,hip,0,.119,.075,.074,pants);
 limb([0,shoulder+.015,0],[0,headY-.07,0],.034,skin);
 oval(0,headY,0,.094,.118,.09,skin);const cap=new T.Mesh(new T.SphereGeometry(1,12,8,0,Math.PI*2,0,index%2?Math.PI*.57:Math.PI*.50),material(hair));cap.position.set(0,headY,0);cap.scale.set(.095,.119,.091);cap.castShadow=true;g.add(cap);
 for(const sign of[-1,1]){oval(sign*.091,headY-.006,0,.012,.02,.014,skin);oval(sign*.029,headY+.01,-.086,.0055,.006,.003,'#343631');
  if(seat){const knee=[sign*.075,base+.035,-.28];limb([sign*.075,hip,0],knee,.046,pants);limb(knee,[sign*.075,.075,-.28],.034,pants);box(sign*.075,.025,-.32,.079,.05,.16,'#343f4a');limb([sign*.147,shoulder,0],[sign*.17,seat.desk/s+.015,-.12],.032,shirt);limb([sign*.17,seat.desk/s+.015,-.12],[sign*.095,seat.desk/s+.023,-.29],.026,skin);oval(sign*.095,seat.desk/s+.023,-.29,.027,.018,.042,skin);
  }else{limb([sign*.077,hip,0],[sign*.082,.355,0],.042,pants);limb([sign*.082,.355,0],[sign*.082,.075,0],.032,pants);box(sign*.082,.025,-.035,.08,.05,.17,'#343f4a');limb([sign*.15,shoulder,0],[sign*.18,.82,0],.032,shirt);limb([sign*.18,.82,0],[sign*.19,.66,-.018],.025,skin);oval(sign*.19,.64,-.018,.026,.042,.023,skin);}
 }
 oval(0,headY-.022,-.089,.012,.017,.015,skin);
 // Blue collar and a small scarf give the proxy a school-uniform silhouette.
 box(0,shoulder-.018,-.086,.095,.025,.015,'#5a788f');const scarf=new T.Mesh(new T.ConeGeometry(.032,.115,3),material('#b65d51'));scarf.rotation.z=Math.PI;scarf.position.set(0,shoulder-.08,-.087);g.add(scarf);
 g.scale.setScalar(s);g.userData.height=height;g.userData.seated=!!seat;return g;
}
export function combinePeople(people:T.Group[]){
 const out=new T.Group();const batches=new Map<T.Material,T.BufferGeometry[]>();
 for(const person of people){person.updateMatrixWorld(true);person.traverse(o=>{if(o instanceof T.Mesh){const geometry=o.geometry.clone().applyMatrix4(o.matrixWorld);const m=o.material as T.Material;if(!batches.has(m))batches.set(m,[]);batches.get(m)!.push(geometry);o.geometry.dispose();}})}
 for(const [material,geos]of batches){
  // Analytic lofts may have no UVs while rounded details do. Missing UVs must
  // never cause mergeGeometries to silently omit an entire skin/cloth batch.
  if(geos.some(g=>g.hasAttribute('uv')))for(const g of geos)if(!g.hasAttribute('uv'))g.setAttribute('uv',new T.BufferAttribute(new Float32Array(g.getAttribute('position').count*2),2));
  const geometry=mergeGeometries(geos);
  const ready=geometry?[geometry]:geos;
  for(const g of ready){const mesh=new T.Mesh(g,material);mesh.castShadow=true;mesh.receiveShadow=true;out.add(mesh)}
  if(geometry)for(const g of geos)g.dispose();
 }
 return out;
}
