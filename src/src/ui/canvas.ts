import Konva from 'konva';
import { APP_VARIANT } from '../config/app-variant';
import type { Project, PointMm } from '../core/contracts';
import { selectionBounds, normalizeAngle, expandGroupSelection, snapSelection, snapDeltaToHome } from '../core/index';
import { activeVariant, placementMatchesVariant } from '../core/variants.ts';
import type { HandcopyVariant } from '../core/contracts.ts';

export type ItemTransform = {id:string;xMm:number;yMm:number;widthMm:number;rotationDeg:number};
type Callbacks = {
  select:(id:string|null,extend?:boolean)=>void;
  /** 1.3.0：双击组里的一件 → 只调整这一件（像 AI 的隔离模式）。 */
  isolate:(id:string)=>void;
  /** 框选：一次选中多件（Shift 时追加）。 */
  selectMany:(ids:string[],extend:boolean)=>void;
  move:(ids:string[],delta:PointMm)=>void;
  transform:(items:ItemTransform[])=>void;
  rotate:(ids:string[],deltaDegrees:number)=>void;
  drop:(id:string,point:PointMm)=>void;
  context:(id:string,event:MouseEvent)=>void;
  /** 右键点在空白处、选框上或锁定的背景上：给当前选中的素材出菜单（没选中时出画布菜单）。 */
  contextCanvas:(event:MouseEvent)=>void;
  /** 点在锁定的素材上（它点不中）：告诉老师怎么解锁。 */
  lockedHit:(id:string)=>void;
  /** 第一次因为长按变成框选时，告诉老师这是怎么回事。 */
  longPressMarquee:()=>void;
  previewRotation:(degrees:number,group:boolean)=>void;
  zoom:(percent:number)=>void;
};
const imageCache=new Map<string,Promise<HTMLImageElement>>();
export function loadImage(src:string):Promise<HTMLImageElement>{
  let promise=imageCache.get(src);
  if(!promise){promise=new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error('图片无法读取'));img.src=src});imageCache.set(src,promise)}
  return promise;
}
const cm=(mm:number)=>String(Math.round(mm)/10);

export class EditorCanvas {
  private stage:Konva.Stage;
  private layer:Konva.Layer;
  private resizeObserver:ResizeObserver;
  private project:Project|null=null;
  private selection:string[]=[];
  private zoomFactor=1;
  private fitScale=1;
  private grid=false;
  private version=0;
  private transforming=false;
  private panX=0;private panY=0;private panMode=false;private spaceDown=false;
  private panDrag:{id:number;x:number;y:number;panX:number;panY:number}|null=null;
  private snap=true;private snapGrid=false;private largeHandles=false;private viewportUpdate=()=>{};
  private referenceOverlayDataUrl:string|null=null;private referenceOverlayVisible=false;private referenceOverlayOpacity=.4;
  private suppressClick=false;
  /** 框选：在空白处或锁定的背景上按住拖动；在素材上长按约半秒再拖也会变成框选。 */
  private marquee:{x:number;y:number;extend:boolean;rect:Konva.Rect}|null=null;
  private marqueeEnded=false;
  private longPress:number|undefined;
  /** 正在单独调整的组：其他素材变淡，拖组员只动这一件。 */
  private isolatedGroup:string|null=null;
  constructor(private host:HTMLElement,private callbacks:Callbacks){
    this.stage=new Konva.Stage({container:host as HTMLDivElement,width:host.clientWidth,height:host.clientHeight});
    this.layer=new Konva.Layer();this.stage.add(this.layer);
    this.resizeObserver=new ResizeObserver(()=>{this.stage.size({width:host.clientWidth,height:host.clientHeight});this.updateFitScale();this.viewportUpdate()});this.resizeObserver.observe(host);
    this.stage.on('click tap',event=>{if('button' in event.evt&&(event.evt as MouseEvent).button!==0)return;if(this.marquee||this.marqueeEnded){this.marqueeEnded=false;return}if(event.target===this.stage||event.target.name()==='surface'){const locked=this.lockedAt();if(locked)callbacks.lockedHit(locked);callbacks.select(null)}});
    this.stage.on('pointerdown',event=>{const e=event.evt as PointerEvent;if(e.button!==0||this.panMode||this.spaceDown||this.transforming)return;const t=event.target;const onItem=t instanceof Konva.Image&&t.draggable();const onHandle=!!t.findAncestor?.('Transformer');if(onItem||onHandle)return;this.beginMarquee(e.shiftKey)});
    this.stage.on('pointermove',()=>this.updateMarquee());
    this.stage.on('contextmenu',event=>{event.evt.preventDefault();if(this.marquee)return;this.callbacks.contextCanvas(event.evt as MouseEvent)});
    host.addEventListener('contextmenu',e=>e.preventDefault());
    window.addEventListener('pointerup',this.endMarquee);
    this.stage.on('wheel',event=>{event.evt.preventDefault();if(!this.transforming){const pointer=this.stage.getPointerPosition();this.zoomAt(event.evt.deltaY>0?.9:1.1,pointer?.x??this.stage.width()/2,pointer?.y??this.stage.height()/2)}});
    host.addEventListener('dragover',this.dragOver);host.addEventListener('dragleave',this.dragLeave);host.addEventListener('drop',this.onDrop);
    host.addEventListener('pointerdown',this.startPan,true);host.addEventListener('pointermove',this.movePan,true);host.addEventListener('pointerup',this.endPan,true);host.addEventListener('pointercancel',this.endPan,true);host.addEventListener('click',this.panClick,true);
    document.addEventListener('keydown',this.spaceKeyDown);document.addEventListener('keyup',this.spaceKeyUp);window.addEventListener('blur',this.cancelPan);
  }
  private view(){const scale=this.fitScale*this.zoomFactor;return {scale,ox:(this.stage.width()-(this.project?.surface.widthMm||0)*scale)/2+this.panX,oy:(this.stage.height()-(this.project?.surface.heightMm||0)*scale)/2+this.panY}}
  private updateFitScale(){if(!this.project)return;const s=this.project.surface;const padding=APP_VARIANT==='handcopy'?28:120;this.fitScale=Math.max(.01,Math.min((this.stage.width()-padding)/(s.widthMm+s.overflowMm*2),(this.stage.height()-padding)/(s.heightMm+s.overflowMm*2)))}
  private startPan=(e:PointerEvent)=>{if(!(e.button===1||this.panMode||this.spaceDown)||this.transforming)return;e.preventDefault();e.stopImmediatePropagation();this.panDrag={id:e.pointerId,x:e.clientX,y:e.clientY,panX:this.panX,panY:this.panY};this.host.setPointerCapture(e.pointerId);this.host.style.cursor='grabbing';this.suppressClick=true};
  private movePan=(e:PointerEvent)=>{if(!this.panDrag||e.pointerId!==this.panDrag.id)return;e.preventDefault();e.stopImmediatePropagation();this.panX=this.panDrag.panX+e.clientX-this.panDrag.x;this.panY=this.panDrag.panY+e.clientY-this.panDrag.y;this.viewportUpdate()};
  private endPan=(e:PointerEvent)=>{if(!this.panDrag||e.pointerId!==this.panDrag.id)return;e.preventDefault();e.stopImmediatePropagation();if(this.host.hasPointerCapture(e.pointerId))this.host.releasePointerCapture(e.pointerId);this.panDrag=null;this.host.style.cursor=this.panMode||this.spaceDown?'grab':'default'};
  private panClick=(e:MouseEvent)=>{if(this.suppressClick){e.preventDefault();e.stopImmediatePropagation();this.suppressClick=false}};
  private spaceKeyDown=(e:KeyboardEvent)=>{const tag=(e.target as HTMLElement)?.tagName;if(e.code==='Space'&&!['INPUT','TEXTAREA','SELECT','BUTTON'].includes(tag)&&!document.querySelector('.modal-backdrop,.print-overlay,.tour-root')){e.preventDefault();this.spaceDown=true;this.host.style.cursor='grab'}};
  private spaceKeyUp=(e:KeyboardEvent)=>{if(e.code==='Space'){this.spaceDown=false;if(!this.panDrag)this.host.style.cursor=this.panMode?'grab':'default'}};
  private cancelPan=()=>{this.panDrag=null;this.spaceDown=false;this.host.style.cursor=this.panMode?'grab':'default'};
  private dragOver=(e:DragEvent)=>{if(e.dataTransfer?.types.includes('application/x-decor-asset')){e.preventDefault();e.dataTransfer.dropEffect='copy';this.host.parentElement?.classList.add('canvas-drop-active')}};
  private dragLeave=()=>this.host.parentElement?.classList.remove('canvas-drop-active');
  private onDrop=(e:DragEvent)=>{const id=e.dataTransfer?.getData('application/x-decor-asset');if(!id||!this.project)return;e.preventDefault();e.stopPropagation();this.dragLeave();const rect=this.host.getBoundingClientRect(),{scale,ox,oy}=this.view();this.callbacks.drop(id,{xMm:(e.clientX-rect.left-ox)/scale,yMm:(e.clientY-rect.top-oy)/scale})};
  private beginMarquee(extend:boolean){const pos=this.stage.getPointerPosition();if(!pos||!this.project)return;this.marquee?.rect.destroy();const rect=new Konva.Rect({x:pos.x,y:pos.y,width:0,height:0,fill:'rgba(49,134,124,0.08)',stroke:'#31867c',strokeWidth:1,dash:[5,4],listening:false});this.layer.add(rect);this.marquee={x:pos.x,y:pos.y,extend,rect};this.layer.batchDraw()}
  private updateMarquee(){if(!this.marquee)return;const pos=this.stage.getPointerPosition();if(!pos)return;const m=this.marquee;m.rect.setAttrs({x:Math.min(m.x,pos.x),y:Math.min(m.y,pos.y),width:Math.abs(pos.x-m.x),height:Math.abs(pos.y-m.y)});m.rect.moveToTop();this.layer.batchDraw()}
  private endMarquee=()=>{window.clearTimeout(this.longPress);const m=this.marquee;if(!m)return;this.marquee=null;const box={x:m.rect.x(),y:m.rect.y(),w:m.rect.width(),h:m.rect.height()};m.rect.destroy();this.layer.batchDraw();const project=this.project;if(!project||(box.w<5&&box.h<5))return;
    // 选中框住六成以上面积、没锁定的素材：透明边多框一点少框一点都行，铺满的大背景不会被顺带选中
    const {scale,ox,oy}=this.view(),x1=(box.x-ox)/scale,y1=(box.y-oy)/scale,x2=(box.x+box.w-ox)/scale,y2=(box.y+box.h-oy)/scale;
    const ids=project.placements.filter(p=>placementMatchesVariant(p,activeVariant(project))&&!p.locked&&!p.hidden).filter(p=>{const b=selectionBounds(project,[p.id]);if(!b||b.widthMm<=0||b.heightMm<=0)return false;const w=Math.min(x2,b.xMm+b.widthMm)-Math.max(x1,b.xMm),h=Math.min(y2,b.yMm+b.heightMm)-Math.max(y1,b.yMm);return w>0&&h>0&&w*h>=.6*b.widthMm*b.heightMm}).map(p=>p.id);
    this.marqueeEnded=true;window.setTimeout(()=>{this.marqueeEnded=false},0);this.callbacks.selectMany(ids,m.extend)};
  /** Topmost locked (not background, not hidden) piece under the pointer — those pieces do not listen to clicks. */
  private lockedAt():string|null{const pos=this.stage.getPointerPosition(),project=this.project;if(!pos||!project)return null;const {scale,ox,oy}=this.view(),x=(pos.x-ox)/scale,y=(pos.y-oy)/scale;const active=project.placements.filter(p=>placementMatchesVariant(p,activeVariant(project))),lockedGroups=new Set(active.filter(p=>p.locked&&p.groupId).map(p=>p.groupId));const hit=[...active].filter(p=>!p.hidden&&!p.isBackground&&(p.locked||(!!p.groupId&&lockedGroups.has(p.groupId)))).sort((a,b)=>b.zIndex-a.zIndex).find(p=>{const b=selectionBounds(project,[p.id]);return !!b&&x>=b.xMm&&x<=b.xMm+b.widthMm&&y>=b.yMm&&y<=b.yMm+b.heightMm});return hit?hit.id:null}
  update(project:Project,selection:string[]){this.project=project;this.selection=selection;this.render()}
  setIsolatedGroup(groupId:string|null){this.isolatedGroup=groupId}
  fit(){this.zoomFactor=1;this.panX=0;this.panY=0;this.updateFitScale();this.viewportUpdate()}
  zoom(multiplier:number){this.zoomAt(multiplier,this.stage.width()/2,this.stage.height()/2)}
  private zoomAt(multiplier:number,x:number,y:number){const old=this.view(),wx=(x-old.ox)/old.scale,wy=(y-old.oy)/old.scale;this.zoomFactor=Math.max(.15,Math.min(12,this.zoomFactor*multiplier));const s=this.fitScale*this.zoomFactor;this.panX=x-wx*s-(this.stage.width()-(this.project?.surface.widthMm||0)*s)/2;this.panY=y-wy*s-(this.stage.height()-(this.project?.surface.heightMm||0)*s)/2;this.viewportUpdate()}
  setPanMode(enabled:boolean){this.panMode=enabled;this.host.style.cursor=enabled?'grab':'default'}
  setSnapping(enabled:boolean){this.snap=enabled}
  setGridSnapping(enabled:boolean){this.snapGrid=enabled}
  setLargeHandles(enabled:boolean){this.largeHandles=enabled;this.render()}
  setReferenceOverlay(dataUrl:string|undefined,visible:boolean,opacity:number){this.referenceOverlayDataUrl=dataUrl||null;this.referenceOverlayVisible=visible;this.referenceOverlayOpacity=Math.max(0,Math.min(1,opacity));this.render()}
  toggleGrid(){this.grid=!this.grid;this.render();return this.grid}
  destroy(){this.version++;this.resizeObserver.disconnect();this.host.removeEventListener('dragover',this.dragOver);this.host.removeEventListener('dragleave',this.dragLeave);this.host.removeEventListener('drop',this.onDrop);this.host.removeEventListener('pointerdown',this.startPan,true);this.host.removeEventListener('pointermove',this.movePan,true);this.host.removeEventListener('pointerup',this.endPan,true);this.host.removeEventListener('pointercancel',this.endPan,true);this.host.removeEventListener('click',this.panClick,true);document.removeEventListener('keydown',this.spaceKeyDown);document.removeEventListener('keyup',this.spaceKeyUp);window.removeEventListener('blur',this.cancelPan);window.removeEventListener('pointerup',this.endMarquee);window.clearTimeout(this.longPress);this.stage.destroy()}
  private render(){
    if(this.transforming)return;
    const project=this.project;if(!project)return;const version=++this.version,sw=this.stage.width(),sh=this.stage.height();if(!sw||!sh)return;
    const {widthMm,heightMm}=project.surface;
    const overflow=project.surface.overflowMm||0;
    const handcopy=APP_VARIANT==='handcopy'&&project.workKind==='newspaper';
    this.updateFitScale();
    const {scale,ox,oy}=this.view();
    this.layer.destroyChildren();
    const world=new Konva.Group({x:ox,y:oy,scaleX:scale,scaleY:scale});this.layer.add(world);
    if(overflow)world.add(new Konva.Rect({x:-overflow,y:-overflow,width:widthMm+overflow*2,height:heightMm+overflow*2,fill:handcopy?'#f7f9f8':'#f6f4ed',stroke:handcopy?'#e0e6e3':'#c6c7bd',dash:[5/scale,5/scale],strokeWidth:1/scale,listening:false}));
    world.add(new Konva.Rect({name:'surface',width:widthMm,height:heightMm,fill:'#ffffff',stroke:'#d8e1df',strokeWidth:1/scale,shadowColor:'#294d47',shadowBlur:20/scale,shadowOpacity:.08,shadowOffsetY:4/scale}));
    if(this.grid){const step=scale*100<23?500:100;for(let x=step;x<widthMm;x+=step)world.add(new Konva.Line({points:[x,0,x,heightMm],stroke:'#edf3f0',strokeWidth:.7/scale,listening:false}));for(let y=step;y<heightMm;y+=step)world.add(new Konva.Line({points:[0,y,widthMm,y],stroke:'#edf3f0',strokeWidth:.7/scale,listening:false}))}
    const widthLabel=new Konva.Text({text:handcopy?(widthMm===210&&heightMm===297?'打印范围 A4':'打印范围'):`${cm(widthMm)} cm`,x:ox,y:handcopy?oy-19:oy-overflow*scale-30,width:widthMm*scale,align:'center',fontSize:12,fill:'#789187',fontFamily:'Microsoft YaHei'});
    const heightLabel=new Konva.Text({text:`${cm(heightMm)} cm`,x:ox-overflow*scale-34,y:oy+heightMm*scale/2+26,rotation:-90,width:52,align:'center',fontSize:12,fill:'#789187',fontFamily:'Microsoft YaHei'});this.layer.add(widthLabel,heightLabel);
    let selectionLabel:Konva.Group|undefined,selectionPosition:{x:number;y:number}|undefined,currentTransformer:Konva.Transformer|undefined;
    this.viewportUpdate=()=>{const v=this.view();world.position({x:v.ox,y:v.oy});world.scale({x:v.scale,y:v.scale});for(const shape of world.getChildren()){if(shape instanceof Konva.Line||shape instanceof Konva.Rect)shape.strokeWidth(1/v.scale)}widthLabel.setAttrs({x:v.ox,y:handcopy?v.oy-19:v.oy-overflow*v.scale-30,width:widthMm*v.scale});heightLabel.setAttrs({x:v.ox-overflow*v.scale-34,y:v.oy+heightMm*v.scale/2+26});if(selectionLabel&&selectionPosition)selectionLabel.position({x:v.ox+selectionPosition.x*v.scale,y:v.oy+selectionPosition.y*v.scale+10});currentTransformer?.forceUpdate();this.callbacks.zoom(Math.round(this.zoomFactor*100));this.layer.batchDraw()};
    const draw=async()=>{
      const active=project.placements.filter(p=>placementMatchesVariant(p,activeVariant(project)));
      const sorted=[...active].sort((a,b)=>a.zIndex-b.zIndex),assets=new Map(project.assets.map(a=>[a.id,a]));
      const loaded=await Promise.all(sorted.map(async p=>{const asset=assets.get(p.assetId);if(!asset)return null;try{return {p,image:await loadImage(asset.dataUrl)}}catch{return null}}));
      let referenceImage:HTMLImageElement|null=null;if(this.referenceOverlayVisible&&this.referenceOverlayDataUrl)try{referenceImage=await loadImage(this.referenceOverlayDataUrl)}catch{}
      if(version!==this.version)return;
      if(referenceImage)world.add(new Konva.Image({image:referenceImage,x:0,y:0,width:widthMm,height:heightMm,opacity:this.referenceOverlayOpacity,listening:false,perfectDrawEnabled:false}));
      const nodes=new Map<string,Konva.Image>(),selected=active.filter(p=>this.selection.includes(p.id));
      const guides=new Konva.Group({listening:false});
      const locked=selected.some(p=>p.locked),multi=selected.length>1;
      for(const entry of loaded){
        if(!entry)continue;const {p,image}=entry;if(p.hidden)continue;
        const activeIds=new Set(active.map(item=>item.id)),groupIds=expandGroupSelection(project,[p.id]).filter(id=>activeIds.has(id)),groupLocked=project.placements.some(v=>groupIds.includes(v.id)&&v.locked);
        const node=new Konva.Image({id:p.id,image,x:p.xMm+p.widthMm/2,y:p.yMm+p.heightMm/2,offsetX:p.widthMm/2,offsetY:p.heightMm/2,width:p.widthMm,height:p.heightMm,rotation:p.rotationDeg||0,draggable:!groupLocked&&!(multi&&this.selection.includes(p.id)&&locked),listening:!groupLocked,opacity:this.isolatedGroup&&p.groupId!==this.isolatedGroup?.3:1});
        if(p.crop)node.crop({x:p.crop.x*image.naturalWidth,y:p.crop.y*image.naturalHeight,width:p.crop.width*image.naturalWidth,height:p.crop.height*image.naturalHeight});
        world.add(node);nodes.set(p.id,node);
        node.dragDistance(4);
        node.on('pointerdown',event=>{const e=event.evt as PointerEvent;if(e.button!==0||this.panMode||this.spaceDown||!node.draggable())return;window.clearTimeout(this.longPress);this.longPress=window.setTimeout(()=>{if(node.isDragging())return;node.draggable(false);this.host.style.cursor='crosshair';this.beginMarquee(e.shiftKey);this.callbacks.longPressMarquee();const restore=()=>{node.draggable(true);this.host.style.cursor='default';window.removeEventListener('pointerup',restore)};window.addEventListener('pointerup',restore)},450)});
        node.on('pointerup dragstart',()=>window.clearTimeout(this.longPress));
        node.on('click tap',event=>{if('button' in event.evt&&(event.evt as MouseEvent).button!==0){event.cancelBubble=true;return}/* 右键/中键的 click 不改选择：右键菜单要作用在已选中的整批上 */if(this.marquee||this.marqueeEnded){event.cancelBubble=true;this.marqueeEnded=false;return}event.cancelBubble=true;const ev=event.evt as MouseEvent,extend=!!(ev.shiftKey||ev.ctrlKey||ev.metaKey);this.callbacks.select(p.id,extend)});
        node.on('dblclick dbltap',event=>{event.cancelBubble=true;if(p.groupId)this.callbacks.isolate(p.id)});
        node.on('contextmenu',event=>{event.evt.preventDefault();event.cancelBubble=true;this.callbacks.context(p.id,event.evt)});
        let movingIds:string[]=[];
        node.on('dragstart',()=>{movingIds=this.selection.includes(p.id)?this.selection:this.isolatedGroup&&p.groupId===this.isolatedGroup?[p.id]:groupIds;this.host.style.cursor='grabbing'});
        node.on('dragmove',()=>{const delta={xMm:node.x()-p.xMm-p.widthMm/2,yMm:node.y()-p.yMm-p.heightMm/2},s=this.view().scale,result=this.snap||this.snapGrid?snapSelection(project,movingIds,delta,{toleranceMm:6/s,gridMm:this.snapGrid?5:undefined,guidesEnabled:this.snap}):{delta,guides:[]},homeSnap=movingIds.length===1?snapDeltaToHome(p,result.delta,4):{snapped:false,delta:result.delta},moveDelta=homeSnap.delta;guides.destroyChildren();for(const g of result.guides)guides.add(new Konva.Line({points:g.axis==='x'?[g.coordinateMm,g.fromMm,g.coordinateMm,g.toMm]:[g.fromMm,g.coordinateMm,g.toMm,g.coordinateMm],stroke:'#d583a8',strokeWidth:1/s,dash:[4/s,3/s]}));if(homeSnap.snapped&&p.home)guides.add(new Konva.Rect({x:p.home.xMm,y:p.home.yMm,width:p.widthMm,height:p.heightMm,stroke:'#438e78',strokeWidth:1.3/s,dash:[5/s,4/s],fill:'rgba(67,142,120,.06)',listening:false}));guides.moveToTop();for(const id of movingIds){const original=project.placements.find(v=>v.id===id),peer=nodes.get(id);if(original&&peer)peer.position({x:original.xMm+original.widthMm/2+moveDelta.xMm,y:original.yMm+original.heightMm/2+moveDelta.yMm})}});
        node.on('dragend',()=>{guides.destroyChildren();this.host.style.cursor=this.panMode||this.spaceDown?'grab':'default';this.callbacks.move(movingIds,{xMm:node.x()-p.xMm-p.widthMm/2,yMm:node.y()-p.yMm-p.heightMm/2})});
        node.on('mouseenter',()=>{this.host.style.cursor=this.panMode||this.spaceDown?'grab':groupLocked?'pointer':'move'});node.on('mouseleave',()=>{this.host.style.cursor=this.panMode||this.spaceDown?'grab':'default'});
      }
      if(handcopy)world.add(new Konva.Rect({x:0,y:0,width:widthMm,height:heightMm,stroke:'#347369',strokeWidth:1.5/scale,listening:false}));
      world.add(guides);
      const selectedNodes=selected.map(p=>nodes.get(p.id)).filter((v):v is Konva.Image=>!!v);
      if(selectedNodes.length){
        const transformer=new Konva.Transformer({nodes:selectedNodes,rotateEnabled:!locked,rotateAnchorOffset:28,rotateAnchorCursor:'grab',keepRatio:true,shiftBehavior:'default',rotationSnaps:[],flipEnabled:false,enabledAnchors:locked?[]:['top-left','top-right','bottom-left','bottom-right'],anchorSize:9,anchorCornerRadius:3,borderStroke:locked?'#92a9a2':'#31867c',anchorStroke:'#31867c',anchorFill:'#ffffff',borderStrokeWidth:1.4,padding:2,anchorStyleFunc:anchor=>{if(anchor.hasName('rotater')){anchor.width(13);anchor.height(13);anchor.offsetX(6.5);anchor.offsetY(6.5);anchor.cornerRadius(7);anchor.fill('#e4f3ee')}},boundBoxFunc:(oldBox,newBox)=>newBox.width<12||newBox.height<12?oldBox:newBox});
        transformer.anchorSize(this.largeHandles?20:12);transformer.rotateAnchorOffset(this.largeHandles?42:32);transformer.anchorStyleFunc(anchor=>{if(anchor.hasName('rotater')){const size=this.largeHandles?24:17;anchor.size({width:size,height:size});anchor.offset({x:size/2,y:size/2});anchor.cornerRadius(size/2);anchor.fill('#e4f3ee')}});currentTransformer=transformer;this.layer.add(transformer);
        const bounds=selectionBounds(project,selected.map(p=>p.id))!;
        const left=bounds.xMm,top=bounds.yMm,right=left+bounds.widthMm,bottom=top+bounds.heightMm;
        const text=new Konva.Text({text:`${multi?`${selected.length} 个 · `:''}${cm(multi?right-left:selected[0].widthMm)} × ${cm(multi?bottom-top:selected[0].heightMm)} cm${locked?' · 已锁定':''}`,fontFamily:'Microsoft YaHei',fontSize:10,fill:'#34766d',padding:6});
        const label=new Konva.Group({x:ox+left*scale,y:oy+bottom*scale+8,listening:false});label.add(new Konva.Rect({width:text.width(),height:text.height(),fill:'#e4f3ee',cornerRadius:5}),text);this.layer.add(label);selectionLabel=label;selectionPosition={x:left,y:bottom};
        let rotationLast=transformer.rotation(),rotationTravel=0,rotating=false;
        const angleLabel=new Konva.Label({visible:false,listening:false});
        angleLabel.add(new Konva.Tag({fill:'#e4f3ee',cornerRadius:5}));
        angleLabel.add(new Konva.Text({fontFamily:'Microsoft YaHei',fontSize:11,fill:'#246b63',padding:7}));
        this.layer.add(angleLabel);
        transformer.on('transformstart',()=>{this.transforming=true;rotationLast=transformer.rotation();rotationTravel=0;rotating=!!transformer.getActiveAnchor()?.startsWith('rotater');label.hide()});
        transformer.on('transform',()=>{
          if(!rotating)return;
          const nextAngle=transformer.rotation();
          rotationTravel+=((nextAngle-rotationLast+540)%360-180);rotationLast=nextAngle;
          const degrees=multi?rotationTravel:normalizeAngle(selectedNodes[0].rotation());
          const pointer=this.stage.getPointerPosition();
          angleLabel.getText().text(`${multi?'整组 ':''}${Number(degrees.toFixed(1))}°`);
          if(pointer)angleLabel.position({x:Math.max(5,Math.min(sw-angleLabel.width()-5,pointer.x+16)),y:Math.max(5,Math.min(sh-angleLabel.height()-5,pointer.y+13))});
          angleLabel.show();this.callbacks.previewRotation(degrees,multi);
        });
        transformer.on('transformend',()=>{
          this.transforming=false;
          if(rotating){if(Math.abs(rotationTravel)>1e-9)this.callbacks.rotate(selectedNodes.map(n=>n.id()),rotationTravel);else this.render();return}
          this.callbacks.transform(selectedNodes.map(n=>({id:n.id(),xMm:n.x()-n.width()*n.scaleX()/2,yMm:n.y()-n.height()*n.scaleY()/2,widthMm:n.width()*n.scaleX(),rotationDeg:normalizeAngle(n.rotation())})))
        });
        for(const n of selectedNodes)n.on('dragstart',()=>label.hide());
      }
      this.viewportUpdate();
    };
    void draw();this.callbacks.zoom(Math.round(this.zoomFactor*100));this.layer.batchDraw();
  }
}

export interface ProjectRenderOptions { transparent?: boolean; maxPixels?: number; scale?: number; variant?: HandcopyVariant }
export async function renderProjectPng(project:Project,options:ProjectRenderOptions={}):Promise<string>{
  const overflow=project.surface.overflowMm||0;
  const width=project.surface.widthMm+overflow*2,height=project.surface.heightMm+overflow*2;
  const maxPixels=options.maxPixels??3200,scale=options.scale??Math.min(maxPixels/width,maxPixels/height,3);
  if(!Number.isFinite(scale)||scale<=0)throw new Error('图片输出比例无效');
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));const ctx=canvas.getContext('2d');if(!ctx)throw new Error('当前环境无法导出图片');if(!options.transparent){ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height)}ctx.translate(overflow*scale,overflow*scale);
  const variant=options.variant||activeVariant(project),assets=new Map(project.assets.map(a=>[a.id,a]));for(const p of [...project.placements].filter(v=>!v.hidden&&placementMatchesVariant(v,variant)).sort((a,b)=>a.zIndex-b.zIndex)){const asset=assets.get(p.assetId);if(!asset)continue;const image=await loadImage(asset.dataUrl);ctx.save();ctx.translate((p.xMm+p.widthMm/2)*scale,(p.yMm+p.heightMm/2)*scale);ctx.rotate((p.rotationDeg||0)*Math.PI/180);if(p.crop)ctx.drawImage(image,p.crop.x*image.naturalWidth,p.crop.y*image.naturalHeight,p.crop.width*image.naturalWidth,p.crop.height*image.naturalHeight,-p.widthMm*scale/2,-p.heightMm*scale/2,p.widthMm*scale,p.heightMm*scale);else ctx.drawImage(image,-p.widthMm*scale/2,-p.heightMm*scale/2,p.widthMm*scale,p.heightMm*scale);ctx.restore()}
  return canvas.toDataURL('image/png');
}

