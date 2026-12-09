import type { Project } from '../core/contracts';
import type { ClassroomPreviewSettings, ClassroomWall } from '../core/classroom';
import {classroomFrame,classroomObstacles,classroomWarnings,defaultClassroomSettings,readClassroomSettings} from '../core/classroom';
import {buildClassroomArtwork} from './classroom-artwork';
import type {ClassroomArtwork} from './classroom-artwork';
import type * as Three from 'three';

let closeActive:(()=>void)|undefined;
const wallLabels:Record<ClassroomWall,string>={front:'前墙 · 教学黑板',back:'后墙 · 黑板报',left:'左墙 · 外窗侧',right:'右墙 · 门 / 走廊侧'};

/** Loaded through the workbench's dynamic import; no Three runtime in the 2D entry. */
export async function openClassroomPreview(project:Project,onSave:(settings:ClassroomPreviewSettings)=>void):Promise<void>{
  closeActive?.();
  let settings=project.classroomPreview?readClassroomSettings(project.classroomPreview):defaultClassroomSettings(project);
  const previousFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;
  const overlay=document.createElement('div');overlay.className='cp-overlay';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','教室空间预览');overlay.tabIndex=-1;
  overlay.innerHTML=`<header class="cp-header"><div><h2>教室空间预览</h2><p class="cp-note">按作品实尺寸试贴 · 示范教室，现场尺寸待确认</p></div><button class="cp-close" type="button" aria-label="关闭空间预览" title="关闭空间预览">×</button></header>
    <div class="cp-body"><section class="cp-stage" aria-label="三维教室，拖动旋转，滚轮缩放"></section><aside class="cp-panel">
    <h3>把作品放到墙上</h3><p class="cp-note">作品 <strong data-size></strong>。素材尺寸沿用二维排版；此处调整位置不会改变打印大小。</p>
    <form><label class="cp-field">选择墙面<select name="wall">${Object.entries(wallLabels).map(([k,label])=>`<option value="${k}">${label}</option>`).join('')}</select></label>
    <h3>示范教室尺寸</h3><div class="cp-fields">${[['widthMm','宽度',600,2000],['depthMm','纵深',600,3000],['heightMm','净高',280,600]].map(([name,label,min,max])=>`<label class="cp-field">${label}（cm）<input name="${name}" type="number" required min="${min}" max="${max}" step="0.1"></label>`).join('')}</div>
    <h3>作品位置</h3><div class="cp-fields"><label class="cp-field">横向中心偏移（cm）<input name="offsetMm" type="number" required min="-3000" max="3000" step="0.1"></label><label class="cp-field">作品底边离地（cm）<input name="bottomMm" type="number" required min="-600" max="600" step="0.1"></label></div>
    <p class="cp-note" data-offset-help></p><div class="cp-actions"><button type="submit" class="primary">应用并保存设置</button></div></form>
    <div class="cp-actions"><button type="button" data-view="wall">正对墙面</button><button type="button" data-view="room">全景查看</button></div>
    <p class="cp-status" role="status" aria-live="polite">正在准备空间预览…</p><div class="cp-warning" role="status" aria-live="polite" hidden></div>
    <p class="cp-note">拖动画面旋转，滚轮缩放。门窗、黑板、桌椅是比例占位示意；遮挡或重叠提示需要现场核对。透明区域露出墙面，图案仍按完整图片外框计尺寸。</p>
    <p class="cp-note">预览中的细字清晰度受纹理分辨率限制。实际打印请关闭此窗口，使用「打印分配」导出原图 PDF。</p></aside></div>`;
  overlay.querySelector('[data-size]')!.textContent=`${project.surface.widthMm/10} × ${project.surface.heightMm/10} cm`;
  const background=Array.from(document.body.children).filter((e):e is HTMLElement=>e instanceof HTMLElement).map(el=>({el,inert:el.inert}));
  for(const {el} of background)el.inert=true;
  document.body.append(overlay);
  const stage=overlay.querySelector<HTMLElement>('.cp-stage')!,status=overlay.querySelector<HTMLElement>('.cp-status')!,warning=overlay.querySelector<HTMLElement>('.cp-warning')!,form=overlay.querySelector('form')!;
  const abort=new AbortController();let closed=false,raf=0;
  let renderer:Three.WebGLRenderer|undefined,scene:Three.Scene|undefined,camera:Three.PerspectiveCamera|undefined,controls:import('three/addons/controls/OrbitControls.js').OrbitControls|undefined;
  let observer:ResizeObserver|undefined,artwork:ClassroomArtwork|undefined,texture:Three.CanvasTexture|undefined;
  let rebuild:(()=>void)|undefined,view:((mode:'wall'|'room')=>void)|undefined;
  const artworkWarnings:string[]=[];
  function showWarnings(){
    const notes=[...classroomWarnings(project,settings),...artworkWarnings];warning.replaceChildren();warning.hidden=!notes.length;
    for(const note of notes){const p=document.createElement('p');p.textContent=note;warning.append(p);}
  }
  function fill(){
    (form.elements.namedItem('wall') as HTMLSelectElement).value=settings.wall;
    for(const k of ['widthMm','depthMm','heightMm'] as const)(form.elements.namedItem(k) as HTMLInputElement).value=String(settings.room[k]/10);
    for(const k of ['offsetMm','bottomMm'] as const)(form.elements.namedItem(k) as HTMLInputElement).value=String(settings[k]/10);
    overlay.querySelector('[data-offset-help]')!.textContent=settings.wall==='front'||settings.wall==='back'?'以教室中心为0；正值朝教室右侧，负值朝左侧。':'以教室中心为0；正值靠后墙，负值靠教学前墙。';
    showWarnings();
  }
  const disposeScene=()=>{
    if(!scene)return;
    const geos=new Set<Three.BufferGeometry>(),mats=new Set<Three.Material>();
    scene.traverse(o=>{if('geometry' in o&&o.geometry)geos.add(o.geometry as Three.BufferGeometry);if('material' in o){const m=o.material as Three.Material|Three.Material[];for(const x of Array.isArray(m)?m:[m])if(x)mats.add(x);}});
    for(const g of geos)g.dispose();for(const m of mats)m.dispose();scene.clear();
  };
  function close(){
    if(closed)return;closed=true;abort.abort();cancelAnimationFrame(raf);raf=0;observer?.disconnect();controls?.dispose();disposeScene();texture?.dispose();artwork?.dispose();renderer?.dispose();renderer?.forceContextLoss();overlay.remove();
    for(const {el,inert} of background)if(el.isConnected)el.inert=inert;
    if(closeActive===close)closeActive=undefined;
    if(previousFocus?.isConnected)previousFocus.focus();
  }
  closeActive=close;
  overlay.querySelector<HTMLButtonElement>('.cp-close')!.onclick=close;
  // Modal Escape also works if an older workbench tour intercepts propagation.
  window.addEventListener('keydown',e=>{if(e.key==='Escape'&&!closed){e.preventDefault();e.stopImmediatePropagation();close();}},{capture:true,signal:abort.signal});
  overlay.addEventListener('keydown',e=>{
    e.stopPropagation();
    if(e.key==='Escape'){e.preventDefault();close();return;}
    if(e.key==='Tab'){
      const buttons=Array.from(overlay.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]')).filter(el=>el.getClientRects().length);
      const first=buttons[0],last=buttons.at(-1);if(!first)return;
      if(e.shiftKey&&(document.activeElement===first||document.activeElement===overlay)){e.preventDefault();last?.focus();}
      else if(!e.shiftKey&&(document.activeElement===last||document.activeElement===overlay)){e.preventDefault();first.focus();}
    }
  },{signal:abort.signal});
  form.onsubmit=e=>{
    e.preventDefault();
    try{
      const n=(name:string)=>Number((form.elements.namedItem(name) as HTMLInputElement).value)*10;
      const next=readClassroomSettings({room:{widthMm:n('widthMm'),depthMm:n('depthMm'),heightMm:n('heightMm')},wall:(form.elements.namedItem('wall') as HTMLSelectElement).value,offsetMm:n('offsetMm'),bottomMm:n('bottomMm')});
      onSave(structuredClone(next));settings=next;fill();rebuild?.();view?.('wall');status.textContent=renderer?'设置已应用并交给作品保存；素材与打印尺寸保持原值。':'设置已交给作品保存；当前设备未能显示三维预览。';
    }catch(error){status.textContent=error instanceof Error?error.message:String(error);}
  };
  overlay.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(button=>button.onclick=()=>view?.(button.dataset.view as 'wall'|'room'));
  fill();overlay.querySelector<HTMLButtonElement>('.cp-close')!.focus();
  try{
    const [T,{OrbitControls}]=await Promise.all([import('three'),import('three/addons/controls/OrbitControls.js')]);
    if(closed)return;
    renderer=new T.WebGLRenderer({antialias:true,alpha:false,preserveDrawingBuffer:false});
    renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));renderer.outputColorSpace=T.SRGBColorSpace;renderer.setClearColor('#eef1ed');
    renderer.domElement.setAttribute('aria-label','三维教室预览');stage.append(renderer.domElement);
    scene=new T.Scene();camera=new T.PerspectiveCamera(45,1,.05,200);controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.dampingFactor=.12;controls.minDistance=.3;controls.maxDistance=80;controls.maxPolarAngle=Math.PI*.49;
    const wallGroups:{group:Three.Group;normal:Three.Vector3;center:Three.Vector3;wall:ClassroomWall}[]=[];
    const invalidate=()=>{if(!closed&&!document.hidden&&!raf)raf=requestAnimationFrame(render);};
    const render=()=>{
      raf=0;if(closed||!renderer||!camera||!scene)return;
      controls?.update();
      for(const w of wallGroups)w.group.visible=w.wall===settings.wall||camera.position.clone().sub(w.center).dot(w.normal)>0;
      renderer.render(scene,camera);
    };
    controls.addEventListener('change',invalidate);
    document.addEventListener('visibilitychange',()=>{if(document.hidden){cancelAnimationFrame(raf);raf=0;}else invalidate();},{signal:abort.signal});
    renderer.domElement.addEventListener('webglcontextlost',e=>{if(closed)return;e.preventDefault();cancelAnimationFrame(raf);raf=0;status.textContent='图形预览已暂停，请关闭后重新打开。二维排版和打印仍可使用。';},{signal:abort.signal});
    const vector=(v:{x:number;y:number;z:number})=>new T.Vector3(v.x,v.y,v.z);
    const face=(parent:Three.Object3D,w:number,h:number,color:string)=>{const mesh=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({color,side:T.DoubleSide}));parent.add(mesh);return mesh;};
    const box=(parent:Three.Object3D,w:number,h:number,d:number,x:number,y:number,z:number,color:string)=>{const mesh=new T.Mesh(new T.BoxGeometry(w,h,d),new T.MeshBasicMaterial({color}));mesh.position.set(x,y,z);parent.add(mesh);return mesh;};
    view=(mode)=>{
      if(!camera||!controls)return;
      const f=classroomFrame(project,settings),target=vector(f.center),normal=vector(f.normal),right=vector(f.right);
      if(mode==='wall'){
        // Fit the actual physical artwork without scaling it, even if it extends past the wall.
        const aspect=Math.max(.1,camera.aspect),w=(project.surface.widthMm+2*project.surface.overflowMm)/1000,h=(project.surface.heightMm+2*project.surface.overflowMm)/1000;
        const distance=Math.max(2,Math.max(h,w/aspect)/(2*Math.tan(Math.PI/8))*1.35);
        camera.position.copy(target).addScaledVector(normal,distance);controls.target.copy(target);
      }else{
        const distance=Math.max(settings.room.widthMm,settings.room.depthMm)/1000;
        const targetRoom=new T.Vector3(0,Math.min(settings.room.heightMm/2500,1.5),0);
        camera.position.copy(targetRoom).addScaledVector(normal,distance*1.05).addScaledVector(right,distance*.65);camera.position.y=distance*.8;controls.target.copy(targetRoom);
      }
      controls.update();invalidate();
    };
    rebuild=()=>{
      if(!scene)return;disposeScene();wallGroups.length=0;
      const {widthMm,depthMm,heightMm}=settings.room,W=widthMm/1000,D=depthMm/1000,H=heightMm/1000;
      const floor=face(scene,W,D,'#d9d5c7');floor.rotation.x=-Math.PI/2;floor.position.y=-.015;
      for(const wall of ['front','back','left','right'] as ClassroomWall[]){
        const empty={surface:{...project.surface,widthMm:wall==='front'||wall==='back'?widthMm:depthMm,heightMm}};
        const f=classroomFrame(empty,{...settings,wall,offsetMm:0,bottomMm:0}),g=new T.Group();g.position.copy(vector(f.center));g.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(vector(f.right),vector(f.up),vector(f.normal)));scene.add(g);
        wallGroups.push({group:g,wall,normal:vector(f.normal),center:vector(f.center)});
        face(g,wall==='front'||wall==='back'?W:D,H,'#f4f1e8');
        const skirting=face(g,wall==='front'||wall==='back'?W:D,.075,'#849385');skirting.position.set(0,-H/2+.0375,.005);
        for(const o of classroomObstacles(settings).filter(o=>o.wall===wall)){
          const panel=face(g,o.widthMm/1000,o.heightMm/1000,o.kind==='board'?'#436b5b':o.kind==='window'?'#bed9dd':'#b39b7b');
          // Offset in legacy model uses world axes, hence back/left reverse local-right.
          panel.position.set(o.offsetMm/1000*(wall==='back'||wall==='left'?-1:1),(o.bottomMm+o.heightMm/2)/1000-H/2,.008);
        }
      }
      // Low-detail scale cues only: desktop 60x40cm at 55cm high, seat at 30cm.
      const rows=Math.max(0,Math.min(5,Math.floor((D-2.6)/1.05))),cols=6;
      for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
        const x=(col-2.5)*Math.min(.85,(W-1.6)/6),z=-D/2+2.2+row*1.05;
        box(scene,.60,.04,.40,x,.53,z,'#9bb8bd');box(scene,.06,.51,.06,x-.23,.255,z,'#a0a7a2');box(scene,.06,.51,.06,x+.23,.255,z,'#a0a7a2');
        box(scene,.34,.035,.30,x,.2825,z+.42,'#9bb8bd');box(scene,.05,.27,.20,x,.135,z+.42,'#a0a7a2');
      }
      if(texture&&artwork){
        const f=classroomFrame(project,settings),g=new T.Group();g.position.copy(vector(f.center)).addScaledVector(vector(f.normal),.015);g.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(vector(f.right),vector(f.up),vector(f.normal)));
        const mesh=new T.Mesh(new T.PlaneGeometry(artwork.widthMm/1000,artwork.heightMm/1000),new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,toneMapped:false,side:T.FrontSide}));g.add(mesh);scene.add(g);
        // Extent is a guide only. It is never part of artwork or printing.
        const outlinePlane=new T.PlaneGeometry(project.surface.widthMm/1000,project.surface.heightMm/1000),outlineGeometry=new T.EdgesGeometry(outlinePlane);outlinePlane.dispose();
        const edge=new T.LineSegments(outlineGeometry,new T.LineBasicMaterial({color:'#b57843',transparent:true,opacity:.7}));edge.position.z=.001;g.add(edge);
      }
      invalidate();
    };
    const resize=()=>{if(closed||!renderer||!camera)return;const w=Math.max(1,stage.clientWidth),h=Math.max(1,stage.clientHeight);renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();invalidate();};
    observer=new ResizeObserver(resize);observer.observe(stage);resize();rebuild();view('wall');
    status.textContent='教室已显示，正在按实尺寸放入素材…';
    artwork=await buildClassroomArtwork(project,Math.min(2048,renderer.capabilities.maxTextureSize),abort.signal);
    if(closed){artwork.dispose();return;}
    texture=new T.CanvasTexture(artwork.canvas);texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
    artworkWarnings.push(...artwork.warnings);showWarnings();rebuild();
    status.textContent=artwork.warnings.length?'部分素材读取失败，已显示可用内容。请查看下方提示。':'已按作品实尺寸贴墙。设置修改后，点击「应用并保存设置」。';
  }catch(error){
    if(closed)return;
    observer?.disconnect();controls?.dispose();disposeScene();texture?.dispose();artwork?.dispose();renderer?.dispose();renderer?.forceContextLoss();renderer=undefined;stage.replaceChildren();
    const note=document.createElement('p');note.className='cp-warning';note.textContent='当前设备暂时无法显示三维教室。可关闭预览，继续二维排版与打印。';stage.append(note);
    status.textContent=`预览未能完成：${error instanceof Error?error.message:String(error)}`;
  }
}
