import * as T from 'three';
import {fixedBlocks,furniturePose} from './spatial';
import {makeEquipment} from './equipment';
import {surface} from './surfaces';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import RAPIER from '@dimforge/rapier3d-compat';
import {exteriorWindows,type Project,type Zone,type Wall} from './model';
import {human,combinePeople,sizeProfiles,loadStudents,animateStudent,type SeatPosition} from './humans';
import {disposeTree,materialsIn,modelUrl} from './assets';

type WallView={group:T.Group; zones:T.Group};
export class Classroom{
 renderer:T.WebGLRenderer; scene=new T.Scene(); root=new T.Group(); ortho:T.OrthographicCamera; fp=new T.PerspectiveCamera(68,1,.05,100); orbit:OrbitControls;
 mode:'sandbox'|'walk'='walk'; project:Project; world!:RAPIER.World; player!:RAPIER.RigidBody; playerCollider!:RAPIER.Collider; controller!:RAPIER.KinematicCharacterController;
 walls={} as Record<Wall,WallView>; zoneMeshes=new Map<string,T.Group>(); interactables:T.Object3D[]=[]; ceiling=new T.Group(); avatar=new T.Group(); eyeHeight=1.26; yaw=0; pitch=0; keys=new Set<string>(); labelsVisible=true; selected=''; disposed=false;
 detailed=true; samplePairs:{simple:T.Group;detail:T.Group}[]=[]; sampleStatus='正在加载精细样板';
 students=new T.Group(); scaleGuides=new T.Group(); scaleVisible=false; seats:SeatPosition[]=[]; seatedIndex=-1; bins:{x:number;z:number}[]=[];
 get profile(){return sizeProfiles[this.project.studentProfile]}
 private pointerTravel=0; private lockedOnDown=false; private previous=0; private held=false; private last={x:0,y:0}; private down={x:0,y:0}; private ray=new T.Raycaster(); private materials=new Map<string,T.MeshStandardMaterial>(); private textureGeneration=0;
 active=true; private raf=0; private events=new AbortController(); private resizeObserver:ResizeObserver; private humanTemplate?:T.Group; private templateMaterials=new Set<T.Material>(); private animatedHeads:{head:T.Object3D;x:number;y:number;phase:number}[]=[];
 private artworks=new Map<string,{canvas:HTMLCanvasElement;texture:T.CanvasTexture;width:number;height:number}>();
 private contextLost=false;
 private pointerId:number|undefined;private fans:T.Group[]=[];
 onSelect:(id:string)=>void=()=>{}; onFrame:()=>void=()=>{}; onError:(message:string)=>void=()=>{};
 constructor(private host:HTMLElement,p:Project){
  this.project=p;this.eyeHeight=Number((this.profile.height-.09*this.profile.height/1.35).toFixed(2)); this.renderer=new T.WebGLRenderer({antialias:true,alpha:false,preserveDrawingBuffer:false});
  this.renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));this.renderer.setClearColor('#eef0e9');this.renderer.shadowMap.enabled=true;this.renderer.shadowMap.type=T.PCFSoftShadowMap;this.renderer.outputColorSpace=T.SRGBColorSpace;this.renderer.toneMapping=T.ACESFilmicToneMapping;this.renderer.toneMappingExposure=1.10;host.append(this.renderer.domElement);
  this.ortho=new T.OrthographicCamera(-10,10,10,-10,.1,100);this.ortho.position.set(-11,11,-13);this.orbit=new OrbitControls(this.ortho,this.renderer.domElement);this.orbit.target.set(0,.6,0);this.orbit.enableDamping=true;this.orbit.minZoom=.6;this.orbit.maxZoom=3;this.orbit.maxPolarAngle=Math.PI*.46;this.orbit.minPolarAngle=.25;this.orbit.enablePan=true;this.orbit.update();
  this.scene.add(new T.HemisphereLight('#ffffff','#c4c5b6',1.65));const sun=new T.DirectionalLight('#fff3df',2.15);sun.position.set(-6,12,4);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);Object.assign(sun.shadow.camera,{left:-10,right:10,top:10,bottom:-10,near:.5,far:35});sun.shadow.normalBias=.012;sun.shadow.bias=-.0001;this.scene.add(sun);const fill=new T.DirectionalLight('#e4edf5',.45);fill.position.set(5,5,-5);this.scene.add(fill);this.scene.add(this.root);
  this.orbit.enabled=false;this.resizeObserver=new ResizeObserver(()=>this.resize());this.resizeObserver.observe(host);this.resize();
  const canvas=this.renderer.domElement;
  canvas.tabIndex=0;canvas.setAttribute('aria-label','教室空间：WASD行走，拖动环顾，点击区域进入排版');
  const options={signal:this.events.signal};
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();this.contextLost=true;this.suspendInput();cancelAnimationFrame(this.raf);this.raf=0;this.onError('图形上下文已暂停；请重新打开应用，已保存的作品不会丢失。')},options);
  canvas.addEventListener('webglcontextrestored',()=>{if(this.disposed)return;this.contextLost=false;this.resumeFrames()},options);
  canvas.addEventListener('pointerdown',e=>{if(!this.active||this.disposed)return;canvas.focus({preventScroll:true});this.pointerId=e.pointerId;this.pointerTravel=0;this.lockedOnDown=document.pointerLockElement===canvas;this.down={x:e.clientX,y:e.clientY};this.last={...this.down};this.held=true;if(!this.lockedOnDown)canvas.setPointerCapture(e.pointerId)},options);
  canvas.addEventListener('pointermove',e=>{if(!this.active||this.disposed)return;const dx=this.lockedOnDown?e.movementX:e.clientX-this.last.x,dy=this.lockedOnDown?e.movementY:e.clientY-this.last.y;if(this.held||document.pointerLockElement===canvas){this.pointerTravel+=Math.hypot(dx,dy);if(this.mode==='walk'){this.yaw-=dx*.003;this.pitch=T.MathUtils.clamp(this.pitch-dy*.003,-1.35,1.35);}}this.last={x:e.clientX,y:e.clientY}},options);
  canvas.addEventListener('pointerup',e=>{if(!this.active||this.disposed)return;const rect=canvas.getBoundingClientRect();this.held=false;if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);if(e.button===0&&this.pointerTravel<5&&Math.hypot(e.clientX-this.down.x,e.clientY-this.down.y)<5)this.pick(this.lockedOnDown?rect.left+rect.width/2:e.clientX,this.lockedOnDown?rect.top+rect.height/2:e.clientY)},options);
  canvas.addEventListener('pointercancel',()=>{this.held=false},options);
  window.addEventListener('keydown',e=>{if(!this.active||this.disposed||this.contextLost||document.hidden)return;const target=e.target instanceof Element?e.target:null;if(target?.closest('input,select,textarea,button,[contenteditable="true"]')||document.querySelector('dialog[open],.cp-overlay,.modal-backdrop,.print-overlay,.tour-root'))return;if(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)){e.preventDefault();this.keys.add(e.code)}},options);
  window.addEventListener('keyup',e=>{if(this.active)this.keys.delete(e.code)},options);window.addEventListener('blur',()=>this.suspendInput(),options);
  document.addEventListener('visibilitychange',()=>{if(document.hidden){this.suspendInput();cancelAnimationFrame(this.raf);this.raf=0;}else this.resumeFrames()},options);
  document.addEventListener('pointerlockchange',()=>{this.keys.clear();this.held=false},options);
 }
 async init(){await RAPIER.init();if(this.disposed)return;this.build();this.setMode('walk');this.resumeFrames();
  const generation=this.textureGeneration;
  void loadStudents().then(template=>{if(this.disposed||generation!==this.textureGeneration){disposeTree(template);return;}this.humanTemplate=template;this.templateMaterials=materialsIn(template);this.root.remove(this.avatar);disposeTree(this.avatar,this.retainedMaterials());this.avatar=human(this.profile.height,c=>this.material(c),0,undefined,template);this.root.add(this.avatar);this.rebuildStudents();}).catch(()=>{if(!this.disposed&&generation===this.textureGeneration)this.onError('学生精细模型未加载，已保留可用的卡通简模。')});
 }
 private retainedMaterials(){return new Set<T.Material>([...this.materials.values(),...this.templateMaterials]);}
 private suspendInput(){this.keys.clear();this.held=false;const canvas=this.renderer.domElement;if(this.pointerId!==undefined&&canvas.hasPointerCapture(this.pointerId))canvas.releasePointerCapture(this.pointerId);this.pointerId=undefined;if(document.pointerLockElement===canvas)void document.exitPointerLock();}
 private resumeFrames(){if(this.active&&!this.disposed&&!this.contextLost&&!document.hidden&&!this.raf){this.previous=performance.now();this.raf=requestAnimationFrame(t=>this.frame(t));}}
 setActive(active:boolean){if(this.disposed)return;this.active=active;this.orbit.enabled=active&&this.mode==='sandbox';this.suspendInput();if(active){this.resize();this.resumeFrames()}else{cancelAnimationFrame(this.raf);this.raf=0;}}
 get camera():T.Camera{return this.mode==='walk'?this.fp:this.ortho}
 private material(c:string){if(!this.materials.has(c))this.materials.set(c,new T.MeshStandardMaterial({color:c,roughness:.78}));return this.materials.get(c)!}
 private box(parent:T.Object3D,w:number,h:number,d:number,x:number,y:number,z:number,c:string,shadow=true){const key=c+'-'+w+'-'+h;const kind=c==='#e1e5dc'?'tile':c==='#b49368'||c==='#d0b382'?'wood':null;if(kind&&!this.materials.has(key))this.materials.set(key,surface(kind,w,h));const m=new T.Mesh(new T.BoxGeometry(w,h,d),kind?this.materials.get(key)!:this.material(c));m.position.set(x,y,z);m.castShadow=shadow;m.receiveShadow=true;parent.add(m);return m}
 private collider(w:number,h:number,d:number,x:number,y:number,z:number){this.world.createCollider(RAPIER.ColliderDesc.cuboid(w/2,h/2,d/2).setTranslation(x,y,z))}
 private text(text:string,w:number,h:number,bg:string,fg='#fff',size=60){const canvas=document.createElement('canvas');const scale=Math.max(220,256/w,128/h);canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);const c=canvas.getContext('2d')!;c.fillStyle=bg;c.fillRect(0,0,canvas.width,canvas.height);c.textAlign='center';c.textBaseline='middle';c.fillStyle=fg;c.font=`600 ${Math.round(size*scale/220)}px "Microsoft YaHei",sans-serif`;c.fillText(text,canvas.width/2,canvas.height/2,canvas.width*.9);const tex=new T.CanvasTexture(canvas);tex.colorSpace=T.SRGBColorSpace;return tex}
 private plane(parent:T.Object3D,w:number,h:number,x:number,y:number,z:number,texture:T.Texture){const m=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({map:texture,side:T.FrontSide}));m.position.set(x,y,z);parent.add(m);return m}
 build(){
  this.textureGeneration++;if(this.world){if(this.controller)this.world.removeCharacterController(this.controller);this.world.free();}this.world=new RAPIER.World({x:0,y:0,z:0});
  disposeTree(this.root,this.retainedMaterials());this.root.clear();this.samplePairs=[];this.sampleStatus='正在加载精细样板';this.seats=[];this.bins=[];this.seatedIndex=-1;this.zoneMeshes.clear();this.interactables=[];this.animatedHeads=[];this.fans=[];
  const {width:W,depth:D,height:H}=this.project.room;
  this.box(this.root,W+.34,.22,D+.34,0,-.14,0,'#c9d0c4');
  const floor=new T.Mesh(new T.PlaneGeometry(W,D),surface('floor',W,D));floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;this.root.add(floor);
  for(const wall of ['front','back','left','right'] as Wall[]){const g=new T.Group(),zg=new T.Group();if(wall==='front'){g.position.z=-D/2;g.rotation.y=0;}if(wall==='back'){g.position.z=D/2;g.rotation.y=Math.PI;}if(wall==='left'){g.position.x=-W/2;g.rotation.y=Math.PI/2;}if(wall==='right'){g.position.x=W/2;g.rotation.y=-Math.PI/2;}this.root.add(g);this.root.add(zg);this.walls[wall]={group:g,zones:zg};const len=wall==='front'||wall==='back'?W:D;
   if(wall==='front'||wall==='back'){this.box(g,len,H,.13,0,H/2,-.075,'#f2f0e7');this.box(g,len,1.1,.025,0,.55,.012,'#e1e5dc');this.box(g,len,.075,.035,0,.0375,.03,'#677267');this.box(g,len,.025,.04,0,1.10,.026,'#ced0c5');this.box(g,4.12,1.42,.08,0,1.75,.07,'#7c8373');this.box(g,4,1.3,.07,0,1.75,.13,'#2f5d52');this.box(g,4.14,.035,.15,0,1.055,.11,'#9ca39a');
    if(wall==='front'){this.box(g,2.25,1.23,.06,0,1.75,.19,'#273934');this.plane(g,2.2,1.17,0,1.75,.225,this.text('今天，也有新的发现',2.2,1.17,'#273934','#a5c4b2',30));}
    else{const tex=this.text('心 中 有 梦',4,1.3,'#2f5d52','#e7dca5',68);this.plane(g,3.98,1.28,0,1.75,.17,tex);}
    this.plane(g,4,.23,0,2.66,.015,this.text(wall==='front'?'海 棠 花 开    朵 朵 精 彩':'放 飞 梦 想    快 乐 成 长',4,.23,'#f2f0e7','#a9564c',31));
   }else if(wall==='left'){
    this.box(g,len,.075,.025,0,.0375,.015,'#677267');const windows=exteriorWindows(D),head=Math.min(2.85,H-.12),sill=1.15,openingHeight=head-sill,cy=(head+sill)/2;this.box(g,len,sill,.13,0,sill/2,-.075,'#e1e5dc');this.box(g,len,H-head,.13,0,(H+head)/2,-.075,'#f2f0e7');
    // Local wall x reverses world z on the left side.
    const openings=windows.map(({center,width})=>[-center-width/2,-center+width/2]).sort((a,b)=>a[0]-b[0]);let start=-len/2;
    for(const [a,b]of openings){if(a>start)this.box(g,a-start,openingHeight,.13,(a+start)/2,cy,-.075,'#f2f0e7');start=b;
     this.openWindow(g,a,b,sill,head);for(const x of [a,b])this.box(g,.045,openingHeight+.08,.07,x,cy,.015,'#eff4ec');for(const y of[sill-.02,head+.02])this.box(g,b-a+.08,.045,.08,(a+b)/2,y,.015,'#eff4ec');this.box(g,b-a+.15,.055,.22,(a+b)/2,sill-.02,.04,'#b5c7be');
    }if(start<len/2)this.box(g,len/2-start,openingHeight,.13,(start+len/2)/2,cy,-.075,'#f2f0e7');
   }else{
    const span=len-2.6,highWindow=fixedBlocks(this.project).find(b=>b.kind==='window')!,sill=highWindow.bottom,head=sill+highWindow.height,windowHeight=head-sill,cy=(head+sill)/2;this.box(g,span,sill,.13,0,sill/2,-.075,'#f2f0e7');if(H>head)this.box(g,span,H-head,.13,0,(H+head)/2,-.075,'#f2f0e7');for(const side of[-1,1])this.box(g,(span-2.3)/2,windowHeight,.13,side*(span/4+.575),cy,-.075,'#f2f0e7');this.box(g,len-2.6,1.1,.025,0,.55,.012,'#e1e5dc');this.box(g,len-2.6,.075,.035,0,.0375,.03,'#677267');this.box(g,len-2.6,.025,.04,0,1.1,.026,'#ced0c5');
    for(const sign of[-1,1]){const c=sign*(len/2-.65);this.box(g,1.3,H-2.25,.13,c,(H+2.25)/2,-.075,'#f2f0e7');this.box(g,.12,2.25,.13,sign*(len/2-.06),1.125,-.075,'#eeeae0');this.box(g,1.08,2.2,.07,c,1.1,-.04,'#9d7956');this.box(g,.54,.7,.02,c,1.57,.006,'#a9c6c2');this.box(g,.06,.06,.04,c-.38,.95,.04,'#e3d6a4');}
    this.box(g,2.3,windowHeight,.035,0,cy,.01,'#cee0dd');for(const x of[-1.15,0,1.15])this.box(g,.045,windowHeight+.05,.055,x,cy,.04,'#e9efea');
   }
  }
  this.collider(W+.2,H,.15,0,H/2,-D/2);this.collider(W+.2,H,.15,0,H/2,D/2);this.collider(.15,H,D,-W/2,H/2,0);this.collider(.15,H,D,W/2,H/2,0);
  // 3 paired desk groups, fixed 60cm desktops; demo arrangement, not inferred pupil count.
  const pairs=[-W*.275,0,W*.275];const rows=Math.max(3,Math.min(5,Math.floor((D-4.75)/.9)+1));const pitch=Math.max(.9,Math.min(1.02,(D-4.75)/(rows-1)));
  const deskParts:T.Object3D[]=[];
  for(let row=0;row<rows;row++)for(let col=0;col<6;col++){const x=pairs[Math.floor(col/2)]+(col%2?.32:-.32),z=-D/2+2.65+row*pitch;this.seats.push({x,z,row:row+1,column:col+1});const start=this.root.children.length;this.desk(x,z);deskParts.push(...this.root.children.slice(start));}
  this.installSample('classroom-desk-chair',0,0,deskParts);
  // Teaching side: 1.22m from the front wall, about 1m from the board surface.
  this.box(this.root,1,.96,.5,0,.48,-D/2+1.50,'#b49368');this.box(this.root,1.05,.08,.56,0,1,-D/2+1.50,'#d0b382');this.collider(1.05,1.04,.56,0,.52,-D/2+1.50);
  this.boundFurniture.clear();for(const id of ['reading','plants','clean'])this.buildBoundFurniture(id);
  this.buildFixedBlocks();

  this.ceiling=new T.Group();this.root.add(this.ceiling);this.box(this.ceiling,W,.1,D,0,H+.05,0,'#f1efe6',false);for(const x of[-W*.28,0,W*.28])for(const z of[-D*.27,D*.27]){this.box(this.ceiling,.035,.33,.035,x,H-.15,z,'#adb8b1',false);this.box(this.ceiling,.38,.035,.92,x,H-.34,z,'#fffbed',false);}
  for(const z of[-D*.22,D*.22]){
   this.box(this.ceiling,.055,.4,.055,0,H-.22,z,'#c6cbc0',false);const rotor=new T.Group();rotor.name='Slow ceiling fan';rotor.position.set(0,H-.46,z);this.ceiling.add(rotor);this.fans.push(rotor);
   const motor=new T.Mesh(new T.CylinderGeometry(.10,.12,.12,16),this.material('#d2d6cb'));rotor.add(motor);
   for(let i=0;i<3;i++){const blade=new T.Group();blade.rotation.y=i*Math.PI*2/3;rotor.add(blade);this.box(blade,.64,.025,.13,.39,-.035,0,'#e2e4d9',false);}
  }
  this.avatar=human(this.profile.height,c=>this.material(c),0,undefined,this.humanTemplate);this.root.add(this.avatar);this.rebuildStudents();this.makeScaleGuides();
  const aisleX=W*.1375;this.player=this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(aisleX,.6,D/2-.95));this.playerCollider=this.world.createCollider(RAPIER.ColliderDesc.capsule(.36,.19),this.player);this.controller=this.world.createCharacterController(.015);this.controller.setSlideEnabled(true);this.fp.position.set(aisleX,this.eyeHeight,D/2-.95);this.yaw=.12;this.pitch=-.04;
  for(const z of this.project.zones)this.addZone(z);this.equipmentGroups=makeEquipment(this.walls.front.group,this.ceiling,this.project.room);this.setEquipment();this.updateCutaway();
 }
 equipmentGroups:Record<string,T.Group>={};
 setEquipment(){for(const [key,group] of Object.entries(this.equipmentGroups))group.visible=this.project.equipment[(key==="projectionScreen"?"projector":key) as keyof typeof this.project.equipment]}
 setDetailed(value:boolean){this.detailed=value;for(const pair of this.samplePairs){pair.simple.visible=!value;pair.detail.visible=value}}
 private installSample(name:string,x:number,z:number,parts:T.Object3D[],owner:T.Group=this.root){
  const simple=new T.Group();for(const part of parts)simple.add(part);owner.add(simple);const generation=this.textureGeneration;
  new GLTFLoader().load(modelUrl(name),asset=>{
   let detail=asset.scene;
   if(this.disposed||generation!==this.textureGeneration||!owner.parent&&owner!==this.root){disposeTree(detail);return;}
   if(name==='desk-chair'||name==='classroom-desk-chair'){const desk=detail.getObjectByName('DeskParts'),chair=detail.getObjectByName('ChairParts');if(desk)desk.scale.y=this.profile.desk/.58;if(chair)chair.scale.y=this.profile.seat/.32;}
   if(name==='classroom-desk-chair'){
    detail.updateMatrixWorld(true);const repeated=new T.Group();
    detail.traverse(o=>{if(o instanceof T.Mesh){const batch=new T.InstancedMesh(o.geometry,o.material,this.seats.length);batch.name='Official classroom '+o.name;for(let i=0;i<this.seats.length;i++){const seat=this.seats[i];const transform=new T.Matrix4().makeTranslation(seat.x,0,seat.z).multiply(o.matrixWorld);batch.setMatrixAt(i,transform)}batch.instanceMatrix.needsUpdate=true;repeated.add(batch)}});detail=repeated;
   }
   detail.position.set(x,0,z);detail.traverse(o=>{if(o instanceof T.Mesh){o.castShadow=true;o.receiveShadow=true}});owner.add(detail);this.samplePairs.push({simple,detail});this.setDetailed(this.detailed);this.sampleStatus=this.samplePairs.length===2?'精细样板已就绪':'正在加载精细样板';
  },undefined,()=>{if(this.disposed||generation!==this.textureGeneration)return;this.sampleStatus='样板加载失败，已保留简模';this.onError(this.sampleStatus)});
 }
 private openWindow(g:T.Group,a:number,b:number,sill:number,head:number){
  const c=document.createElement('canvas');c.width=1024;c.height=512;const ctx=c.getContext('2d')!;
  const sky=ctx.createLinearGradient(0,0,0,512);sky.addColorStop(0,'#98cde8');sky.addColorStop(.75,'#e5f1ed');sky.addColorStop(1,'#a9c390');ctx.fillStyle=sky;ctx.fillRect(0,0,1024,512);
  ctx.fillStyle='#f9fcf9';for(const [x,y,r] of [[160,110,35],[215,105,47],[264,118,32],[750,70,32],[790,64,40],[831,78,28]]){ctx.beginPath();ctx.ellipse(x,y,r,r*.4,0,0,Math.PI*2);ctx.fill()}
  ctx.fillStyle='#d0dbd7';ctx.fillRect(440,315,300,130);ctx.fillStyle='#b4c6cb';for(let x=453;x<735;x+=34)for(let y=328;y<420;y+=30)ctx.fillRect(x,y,18,16);
  for(let i=0;i<17;i++){const x=i*67,y=430+Math.sin(i*2)*24;ctx.fillStyle=i%2?'#84a889':'#97b895';ctx.beginPath();ctx.ellipse(x,y,63,53,0,0,Math.PI*2);ctx.fill()}
  const h=head-sill,cy=(head+sill)/2;const tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace;const view=this.plane(g,b-a,h,(a+b)/2,cy,-.20,tex);view.name='Outdoor view — illustrative';
  // Both sliding sashes are stacked on the right, leaving the left half visibly open.
  const w=(b-a)/2;const glass=new T.Mesh(new T.PlaneGeometry(w-.05,h-.04),new T.MeshStandardMaterial({color:'#d8edf1',transparent:true,opacity:.12,roughness:.15,depthWrite:false,side:T.DoubleSide}));glass.position.set(b-w/2,cy,.025);g.add(glass);
  for(const x of [a+w,b-.035])this.box(g,.035,h,.04,x,cy,.045,'#eff4ec');
  for(const y of [sill+.01,head-.01])this.box(g,w,.028,.045,b-w/2,y,.045,'#eff4ec');
  this.box(g,.023,.14,.04,a+w+.055,cy-.05,.075,'#87928b');
 }
 private desk(x:number,z:number){
  const h=this.profile.desk,seat=this.profile.seat;
  this.box(this.root,.6,.035,.4,x,h-.0175,z,'#76a6c2');
  // Shallow storage and open knee space, instead of the old oversized solid drawer.
  this.box(this.root,.50,.018,.29,x,h-.11,z-.025,'#dce2da');for(const dx of[-.25,.25])this.box(this.root,.018,.095,.30,x+dx,h-.065,z-.025,'#dce2da');
  for(const dx of[-.235,.235])for(const dz of[-.14,.14])this.box(this.root,.025,h-.035,.025,x+dx,(h-.035)/2,z+dz,'#7b9291');
  this.box(this.root,.34,.028,.30,x,seat-.014,z+.37,'#83a8bd');this.box(this.root,.34,.16,.028,x,seat+.15,z+.53,'#83a8bd');
  for(const dx of[-.13,.13])for(const dz of[-.1,.1])this.box(this.root,.024,seat-.028,.024,x+dx,(seat-.028)/2,z+.37+dz,'#829692');
  this.collider(.62,Math.max(h,1.03),.86,x,.515,z+.2);
 }
 rebuildStudents(){
  if(this.students.parent){this.students.removeFromParent();disposeTree(this.students,this.retainedMaterials())}
  this.animatedHeads=[];const heads=new T.Group();
  const people=this.seats.filter((_,i)=>i!==this.seatedIndex).map((seat,i)=>{const g=human(this.profile.height,c=>this.material(c),i,{seat:this.profile.seat,desk:this.profile.desk},this.humanTemplate);g.position.set(seat.x,0,seat.z+.37);g.updateMatrixWorld(true);
   const head=g.children.find(o=>o.name.startsWith('Head'));if(head&&i%10===0){const world=head.matrixWorld.clone();head.removeFromParent();world.decompose(head.position,head.quaternion,head.scale);heads.add(head);this.animatedHeads.push({head,x:head.rotation.x,y:head.rotation.y,phase:i*1.71});}return g});
  this.students=combinePeople(people);this.students.add(heads);this.students.visible=this.project.occupied;this.root.add(this.students);
 }
 setOccupied(value:boolean){this.project.occupied=value;this.students.visible=value}
 setSeat(index:number){this.keys.clear();this.seatedIndex=index;this.yaw=0;this.pitch=0;this.rebuildStudents()}
 get seatedEye(){return this.profile.seat+.60*(this.profile.height/1.35)}
 makeScaleGuides(){
  this.scaleGuides=new T.Group();this.root.add(this.scaleGuides);const {width:W,depth:D}=this.project.room;
  // Keep the door approach clear; visual guide is not a collision obstacle.
  for(const sign of[-1,1]){const mesh=new T.Mesh(new T.PlaneGeometry(1.25,1.15),new T.MeshBasicMaterial({color:'#c9a96a',transparent:true,opacity:.24,depthWrite:false}));mesh.rotation.x=-Math.PI/2;mesh.position.set(W/2-.65,.013,sign*(D/2-.66));this.scaleGuides.add(mesh);}
  for(const height of[this.profile.seat,this.profile.desk,this.profile.height]){const line=new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(-W/2+.02,height,D/2-.8),new T.Vector3(-W/2+.02,height,D/2-1.6)]),new T.LineBasicMaterial({color:'#416f59'}));this.scaleGuides.add(line)}
  this.scaleGuides.visible=this.scaleVisible;
 }
 private shelf(x:number,z:number){const H=1.393;this.box(this.root,.82,H,.035,x,H/2,z-.15,'#83a8b8');for(const dx of[-.4,.4])this.box(this.root,.035,H,.32,x+dx,H/2,z,'#83a8b8');for(const y of[.08,.5,.94,H-.0225])this.box(this.root,.84,.045,.36,x,y,z+.025,'#f0e9d5');for(let i=0;i<12;i++){const xx=x-.35+i*.06;this.box(this.root,.04,.18+(i%3)*.035,.19,xx,.65,z+.04,['#b28470','#849a76','#d1bc84','#879fad'][i%4]);}this.collider(.86,H,.38,x,H/2,z)}
 private plants(x:number,z:number){this.box(this.root,1.18,.06,.47,x,.74,z,'#80a6ba');for(const dx of[-.5,.5])this.box(this.root,.035,.72,.035,x+dx,.36,z,'#7a9290');this.collider(1.2,.77,.52,x,.385,z);
  for(let i=0;i<5;i++){const px=x-.46+i*.23,py=.84;const pot=new T.Mesh(new T.CylinderGeometry(.085,.062,.16,12),this.material(i%2?'#e4e8dc':'#b69077'));pot.position.set(px,py,z);this.root.add(pot);for(let a=0;a<4;a++){const leaf=new T.Mesh(new T.SphereGeometry(.1,7,5),this.material(a%2?'#66865d':'#7c9a65'));leaf.scale.set(.6,1.7,.55);leaf.rotation.z=(a-1.5)*.5;leaf.position.set(px+Math.sin(a*2)*.055,py+.15+(i%2)*.06,z+Math.cos(a*2)*.055);this.root.add(leaf);}}
 }

 boundFurniture=new Map<string,{group:T.Group;colliders:{collider:RAPIER.Collider;position:T.Vector3;rotation:T.Quaternion}[]}>();
 private buildBoundFurniture(id:string){
  const before=new Set(this.root.children),existing=new Set<number>();this.world.forEachCollider(c=>existing.add(c.handle));const group=new T.Group();group.name='Furniture-'+id;
  if(id==='reading')this.shelf(0,0);else if(id==='plants')this.plants(0,0);else for(const x of[-.2,.2]){this.box(this.root,.34,.44,.30,x,.22,0,x<0?'#6c8582':'#6999b3');this.box(this.root,.37,.04,.33,x,.46,0,'#596e6a');this.collider(.38,.50,.35,x,.25,0)}
  const parts=this.root.children.filter(o=>!before.has(o));if(id==='reading')this.installSample('reading-shelf',0,0,parts,group);else for(const o of parts)group.add(o);this.root.add(group);
  group.userData.zoneId=id;this.interactables.push(group);
  const colliders:{collider:RAPIER.Collider;position:T.Vector3;rotation:T.Quaternion}[]=[];this.world.forEachCollider(c=>{if(!existing.has(c.handle)){const p=c.translation(),q=c.rotation();colliders.push({collider:c,position:new T.Vector3(p.x,p.y,p.z),rotation:new T.Quaternion(q.x,q.y,q.z,q.w)})}});this.boundFurniture.set(id,{group,colliders});this.moveBoundFurniture(this.project.zones.find(z=>z.id===id)!);
 }
 private moveBoundFurniture(z:Zone){const bound=this.boundFurniture.get(z.id),pose=furniturePose(z,this.project);if(!bound||!pose)return;bound.group.position.set(pose.x,0,pose.z);bound.group.rotation.y=pose.yaw;bound.group.updateMatrixWorld(true);const q=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),pose.yaw);for(const c of bound.colliders){const p=c.position.clone().applyQuaternion(q).add(bound.group.position);c.collider.setTranslation(p);c.collider.setRotation(q.clone().multiply(c.rotation))}if(z.id==='clean')this.bins=[-.2,.2].map(x=>{const p=new T.Vector3(x,0,0).applyQuaternion(q).add(bound.group.position);return{x:p.x,z:p.z}});}
 private buildFixedBlocks(){for(const b of fixedBlocks(this.project)){if(b.kind==='window'||b.kind==='door')continue;const g=new T.Group();this.placement(g,{...b,id:'fixed',name:b.name,color:'#aaa',source:'',observed:true});g.position.add(new T.Vector3(0,0,.09).applyQuaternion(g.quaternion));this.walls[b.wall].zones.add(g);this.box(g,b.width,b.height,.065,0,0,0,b.kind==='box'?'#d6d6c7':'#edeade');if(b.kind==='box'){this.box(g,b.width*.8,.008,.009,0,b.height*.25,.038,'#8d958b')}else for(let i=0;i<3;i++)this.box(g,.028,b.height*.48,.012,(i-1)*b.width*.27,0,.041,'#99a296');g.name=b.name;}}

 private placement(g:T.Group,z:Zone){const {width:W,depth:D}=this.project.room;g.position.set(0,z.bottom+z.height/2,0);if(z.wall==='front'){g.position.x=z.offset;g.position.z=-D/2+.095;g.rotation.y=0;}if(z.wall==='back'){g.position.x=z.offset;g.position.z=D/2-.095;g.rotation.y=Math.PI;}if(z.wall==='left'){g.position.x=-W/2+.095;g.position.z=z.offset;g.rotation.y=Math.PI/2;}if(z.wall==='right'){g.position.x=W/2-.095;g.position.z=z.offset;g.rotation.y=-Math.PI/2;}}
 private addZone(z:Zone){
  const g=new T.Group();this.placement(g,z);g.userData.zoneId=z.id;this.walls[z.wall].zones.add(g);this.zoneMeshes.set(z.id,g);
  const art=this.artworks.get(z.id);
  if(art){
   art.texture.needsUpdate=true;
   const pic=new T.Mesh(new T.PlaneGeometry(art.width,art.height),new T.MeshBasicMaterial({map:art.texture,transparent:true,depthWrite:false,toneMapped:false,side:T.FrontSide}));pic.userData.zoneId=z.id;pic.position.z=.002;g.add(pic);this.interactables.push(pic);
  }else{
   const tex=this.zoneDesign(z),plane=this.plane(g,z.width,z.height,0,0,.011,tex);(plane.material as T.MeshBasicMaterial).transparent=true;(plane.material as T.MeshBasicMaterial).depthWrite=false;(plane.material as T.MeshBasicMaterial).toneMapped=false;plane.userData.zoneId=z.id;this.interactables.push(plane);
  }
  const source=new T.BoxGeometry(z.width+.055,z.height+.055,.03),outline=new T.LineSegments(new T.EdgesGeometry(source),new T.LineBasicMaterial({color:'#315d50'}));source.dispose();outline.name='selection';outline.visible=z.id===this.selected;g.add(outline);
 }
 private zoneDesign(z:Zone){
  const c=document.createElement('canvas');c.width=640;c.height=Math.max(180,Math.min(1024,Math.round(640*z.height/z.width)));const ctx=c.getContext('2d')!,w=c.width,h=c.height;
  ctx.fillStyle=z.color;ctx.beginPath();ctx.roundRect(w*.08,h*.05,w*.84,h*.22,18);ctx.fill();ctx.fillStyle='#fffdf5';ctx.textAlign='center';ctx.textBaseline='middle';ctx.font=`600 ${Math.min(54,h*.12)}px Microsoft YaHei,sans-serif`;ctx.fillText(z.id==='english'?'English Corner':z.name,w/2,h*.16,w*.8);
  const words=z.id==='english'?['Hello!','Read & share','Try today']:z.id==='reading'?['好书推荐','一起阅读','读书记录']:z.id==='plants'?['观察','发现','照顾']:z.id==='clean'?['分类投放','保持整洁','轮值记录']:['发现美好','一起成长','我的分享'];
  for(let i=0;i<3;i++){const x=w*(.075+i*.30),y=h*.36,cw=w*.25,ch=h*.49;ctx.fillStyle='#fffaf0';ctx.beginPath();ctx.roundRect(x,y,cw,ch,8);ctx.fill();ctx.strokeStyle=z.color;ctx.lineWidth=3;ctx.stroke();ctx.fillStyle=z.color;ctx.beginPath();ctx.arc(x+cw/2,y+ch*.23,Math.min(cw*.13,ch*.12),0,Math.PI*2);ctx.fill();ctx.font=`${Math.min(25,h*.065)}px Microsoft YaHei,sans-serif`;ctx.fillText(words[i],x+cw/2,y+ch*.54,cw*.9);ctx.strokeStyle='#d6d8c9';ctx.lineWidth=2;for(let row=0;row<2;row++){ctx.beginPath();ctx.moveTo(x+cw*.15,y+ch*(.72+row*.12));ctx.lineTo(x+cw*.85,y+ch*(.72+row*.12));ctx.stroke();}}
  const texture=new T.CanvasTexture(c);texture.colorSpace=T.SRGBColorSpace;return texture;
 }
 setArtwork(id:string,canvas:HTMLCanvasElement,widthMm:number,heightMm:number){
  if(this.disposed)throw new Error('教室已经关闭');const z=this.project.zones.find(z=>z.id===id);if(!z)throw new Error('教室区域不存在：'+id);
  if(![widthMm,heightMm].every(v=>Number.isFinite(v)&&v>0)||!canvas.width||!canvas.height)throw new Error('作品尺寸或图片无效');
  const copy=document.createElement('canvas'),cap=Math.min(2048,this.renderer.capabilities.maxTextureSize),scale=Math.min(1,cap/Math.max(canvas.width,canvas.height));copy.width=Math.max(1,Math.round(canvas.width*scale));copy.height=Math.max(1,Math.round(canvas.height*scale));
  const ctx=copy.getContext('2d');if(!ctx)throw new Error('无法读取作品图片');ctx.drawImage(canvas,0,0,copy.width,copy.height);
  const previous=this.artworks.get(id),texture=new T.CanvasTexture(copy);texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=Math.min(4,this.renderer.capabilities.getMaxAnisotropy());
  this.artworks.set(id,{canvas:copy,texture,width:widthMm/1000,height:heightMm/1000});z.width=widthMm/1000;z.height=heightMm/1000;delete z.image;delete z.preset;
  // Preserve original metre dimensions, bottom and world offset. Never normalize/contain.
  this.updateZone(z);if(previous){previous.texture.dispose();previous.canvas.width=previous.canvas.height=1;}
 }
 updateZone(z:Zone){this.moveBoundFurniture(z);const old=this.zoneMeshes.get(z.id);if(old){this.interactables=this.interactables.filter(m=>m.userData.zoneId!==z.id||m===this.boundFurniture.get(z.id)?.group);old.removeFromParent();disposeTree(old,this.retainedMaterials());}this.addZone(z);this.updateCutaway();}
 select(id:string){this.selected=id;for(const [key,g]of this.zoneMeshes){const s=g.getObjectByName('selection');if(s)s.visible=key===id;}}
 focus(id:string){const z=this.project.zones.find(x=>x.id===id);if(!z)return;if(this.mode==='walk'){this.setMode('sandbox')}this.select(id);const pos:Record<Wall,number[]>={front:[10,9,12],back:[-10,9,-12],left:[12,9,6],right:[-12,9,-6]};this.ortho.position.set(...pos[z.wall] as [number,number,number]);this.orbit.target.set(0,.8,0);this.ortho.zoom=1;this.ortho.updateProjectionMatrix();this.orbit.update();this.updateCutaway();}
 resetCamera(){this.ortho.position.set(-11,11,-13);this.orbit.target.set(0,.6,0);this.ortho.zoom=1;this.ortho.updateProjectionMatrix();this.orbit.update()}
 setMode(mode:'sandbox'|'walk'){this.mode=mode;this.keys.clear();if(this.seatedIndex>=0)this.setSeat(-1);this.orbit.enabled=this.active&&mode==='sandbox';this.suspendInput();this.updateCutaway()}
 private updateCutaway(){const p=this.ortho.position;for(const wall of['front','back','left','right'] as Wall[]){const visible=this.mode==='walk'||(wall==='front'?p.z>0:wall==='back'?p.z<0:wall==='left'?p.x>0:p.x<0);this.walls[wall].group.visible=visible;this.walls[wall].zones.visible=visible;}this.ceiling.visible=this.mode==='walk';this.avatar.visible=this.mode==='sandbox';}
 private pick(x:number,y:number){
  if(!this.active||this.disposed)return;const rect=this.renderer.domElement.getBoundingClientRect();if(!rect.width||!rect.height)return;
  this.ray.setFromCamera(new T.Vector2((x-rect.left)/rect.width*2-1,1-(y-rect.top)/rect.height*2),this.camera);
  const hits=this.ray.intersectObjects(this.root.children,true).filter(h=>{if(!(h.object instanceof T.Mesh))return false;let o:T.Object3D|null=h.object;while(o){if(!o.visible)return false;o=o.parent}return true});
  if(hits.length){let o:T.Object3D|null=hits[0].object;while(o){if(o.userData.zoneId){this.onSelect(o.userData.zoneId);return;}o=o.parent}}
 }
 projected(id:string){const z=this.project.zones.find(x=>x.id===id),g=this.zoneMeshes.get(id);if(!z||!g||!this.walls[z.wall].zones.visible)return null;const v=new T.Vector3(0,z.height/2+.12,0);g.localToWorld(v);v.project(this.camera);if(v.z>1||v.z< -1)return null;const rect=this.renderer.domElement.getBoundingClientRect();return{x:rect.left+(v.x+1)/2*rect.width,y:rect.top+(1-v.y)/2*rect.height};}
 resize(){if(this.disposed)return;const w=Math.max(1,this.host.clientWidth),h=Math.max(1,this.host.clientHeight),a=w/h,vertical=w<650?15.5:7.5;this.ortho.left=-vertical*a;this.ortho.right=vertical*a;this.ortho.top=vertical;this.ortho.bottom=-vertical;this.ortho.updateProjectionMatrix();this.fp.aspect=a;this.fp.updateProjectionMatrix();this.renderer.setSize(w,h);}
 dispose(){
  if(this.disposed)return;this.disposed=true;this.active=false;this.textureGeneration++;cancelAnimationFrame(this.raf);this.raf=0;this.suspendInput();this.events.abort();this.resizeObserver.disconnect();this.orbit.dispose();
  if(this.world){if(this.controller)this.world.removeCharacterController(this.controller);this.world.free();}
  this.scene.traverse(o=>{if(o instanceof T.DirectionalLight)o.shadow.dispose()});disposeTree(this.scene,this.retainedMaterials());this.scene.clear();if(this.humanTemplate)disposeTree(this.humanTemplate);
  for(const material of this.materials.values()){for(const value of Object.values(material))if(value instanceof T.Texture)value.dispose();material.dispose();}this.materials.clear();this.templateMaterials.clear();
  for(const art of this.artworks.values()){art.texture.dispose();art.canvas.width=art.canvas.height=1;}this.artworks.clear();this.animatedHeads=[];this.zoneMeshes.clear();this.boundFurniture.clear();this.interactables=[];
  this.renderer.dispose();this.renderer.forceContextLoss();this.renderer.domElement.remove();this.onFrame=()=>{};this.onSelect=()=>{};
 }
 private frame(t:number){
  this.raf=0;if(this.disposed||!this.active||this.contextLost||document.hidden)return;
  const dt=Math.min((t-this.previous)/1000,.04);this.previous=t;
  if(this.mode==='sandbox')this.orbit.update();
  if(this.mode==='walk'&&this.seatedIndex>=0){
   const seat=this.seats[this.seatedIndex];this.fp.position.set(seat.x,this.seatedEye,seat.z+.37);this.fp.rotation.set(this.pitch,this.yaw,0,'YXZ');
  }else{
   let x=0,z=0;
   if(this.keys.has('KeyW')||this.keys.has('ArrowUp'))z-=1;
   if(this.keys.has('KeyS')||this.keys.has('ArrowDown'))z+=1;
   if(this.keys.has('KeyA')||this.keys.has('ArrowLeft'))x-=1;
   if(this.keys.has('KeyD')||this.keys.has('ArrowRight'))x+=1;
   const length=Math.hypot(x,z)||1;x=x/length*dt*1.9;z=z/length*dt*1.9;
   // Sandbox uses the current camera's horizontal axes; first-person uses the look direction.
   const basis=this.mode==='sandbox'?this.orbit.getAzimuthalAngle():this.yaw;
   const movement={x:x*Math.cos(basis)+z*Math.sin(basis),y:0,z:-x*Math.sin(basis)+z*Math.cos(basis)};
   if(this.mode==='sandbox'&&Math.hypot(movement.x,movement.z)>.0001)this.yaw=Math.atan2(-movement.x,-movement.z);
   this.controller.computeColliderMovement(this.playerCollider,movement);
   const m=this.controller.computedMovement(),p=this.player.translation();
   this.player.setNextKinematicTranslation({x:p.x+m.x,y:.6,z:p.z+m.z});
   this.world.timestep=Math.max(dt,.001);this.world.step();
   const now=this.player.translation();this.fp.position.set(now.x,this.eyeHeight,now.z);this.fp.rotation.set(this.pitch,this.yaw,0,'YXZ');
  }
  const p=this.player.translation();this.avatar.position.set(p.x,0,p.z);this.avatar.rotation.y=this.yaw;animateStudent(this.avatar,t,this.keys.size>0&&this.seatedIndex<0);
  for(const a of this.animatedHeads){a.head.rotation.y=a.y+Math.sin(t*.00055+a.phase)*.045;a.head.rotation.x=a.x+Math.sin(t*.0007+a.phase)*.018;}
  for(let i=0;i<this.fans.length;i++)this.fans[i].rotation.y=t*.00065+i;
  this.updateCutaway();this.renderer.render(this.scene,this.camera);this.onFrame();if(this.active&&!this.disposed)this.raf=requestAnimationFrame(time=>this.frame(time));
 }
}


