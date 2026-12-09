import * as T from 'three';
export function makeEquipment(front:T.Group,ceiling:T.Group,room:{width:number;depth:number;height:number}){
 const projector=new T.Group(),screen=new T.Group(),speaker=new T.Group();ceiling.add(projector);front.add(screen,speaker);
 const box=(g:T.Group,w:number,h:number,d:number,x:number,y:number,z:number,color:string)=>{const o=new T.Mesh(new T.BoxGeometry(w,h,d),new T.MeshStandardMaterial({color,roughness:.65}));o.position.set(x,y,z);o.castShadow=true;g.add(o);return o};
 box(projector,.035,.3,.035,0,room.height-.15,-room.depth/2+2.8,'#859292');box(projector,.34,.13,.26,0,room.height-.35,-room.depth/2+2.8,'#e6e6df');box(projector,.09,.07,.025,.09,room.height-.35,-room.depth/2+2.66,'#39515c');
 box(screen,2.55,.09,.13,0,2.56,.34,'#d6d9d5');box(screen,2.45,1.38,.018,0,1.83,.35,'#faf6df');box(screen,2.5,.035,.04,0,1.14,.35,'#515d63');
 const c=document.createElement('canvas');c.width=1024;c.height=576;const ctx=c.getContext('2d')!;ctx.fillStyle='#eaf2e8';ctx.fillRect(0,0,1024,576);ctx.fillStyle='#365a54';ctx.textAlign='center';ctx.font='bold 68px Microsoft YaHei';ctx.fillText('今天，也有新的发现',512,260);ctx.font='28px Microsoft YaHei';ctx.fillText('天行者 · 课堂投影示意',512,335);const tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace;const plane=new T.Mesh(new T.PlaneGeometry(2.38,1.32),new T.MeshBasicMaterial({map:tex}));plane.position.set(0,1.83,.362);screen.add(plane);
 box(speaker,.34,.46,.18,room.width/2-.52,room.height-.58,.14,'#353d40');for(let i=0;i<12;i++)box(speaker,.285,.012,.008,room.width/2-.52,room.height-.77+i*.033,.235,'#69736f');
 return {projector,projectionScreen:screen,speaker};
}
