import './ui/classroom-preview.css';
import './ui/style.css';
import './ui/workbench.css';
import './ui/handcopy.css';
import { createLibrary, createWorkSession } from './library';
import { renderWorksPanel } from './ui/works-panel';
import { icon, escapeHtml as esc } from './ui/icons';
import { imageUrl } from './ui/image-url';
import { EditorCanvas, renderProjectPng, loadImage } from './ui/canvas';
import { pickBrowserImages, pickBrowserDirectory, pickBrowserProject, downloadFile, downloadPng, loadBrowserAutosave } from './ui/files';
import { importDroppedDataTransfer } from './imports/drop-import';
import { mountResizeBlock } from './ui/resize-panel';
import { renderProductsPage } from './ui/products-page';
import { renderLayersPanel, updateLayersSelection } from './ui/layers-panel';
import { openPrintPanel } from './ui/print-panel';
import { printableHandcopy } from './printing/handcopy-surface';
import { maybeAutoOpenOnboarding, openOnboarding, setOnboardingHost } from './ui/onboarding';
import { setPlacementsHidden, setPlacementLabel, setGroupName, reorderLayers, hiddenCount, layerLabel } from './core/index';
import { SPACE_OPTIONS, SURFACE_PRESETS, getPresetsForSpace, createProject, createHistory, commitHistory, undoHistory, redoHistory, setSurfaceSize, importAssets, addPlacement, movePlacement, resizePlacement, setPlacementLocked, checkGeometry, proposeAutoLayout, serializeProject, parseProject, effectivePpi, renameProject, setWorkKind, setOverflow, setReferenceImage, movePlacements, transformPlacements, scalePlacements, duplicatePlacements, removePlacements, reorderPlacements, importLibrary, switchLibrary, saveLibraryTemplate, applyLibraryTemplate, applyTemplateProject, setPrintSettings, rotatePlacements, selectionBounds, normalizeAngle, expandGroupSelection, selectAllEditable, groupPlacements, ungroupPlacements, setPlacementsLocked, setPlacementsBackground, setManualPrintLayout } from './core/index';
import type { HistoryState, Project, PointMm, WorkKind, ImportedImage, ImportedDirectory } from './core/contracts';
import { APP_CONFIG, APP_VARIANT, appSurfacePresets } from './config/app-variant.ts';
import { activeVariant, placementsForVariant, visiblePlacementsForVariant, setActiveVariant, toggleReplacement, handcopyView } from './core/variants.ts';
import { returnPlacementsHome } from './core/handcopy-ux.ts';
type Tool='assets'|'reference'|'layers'|'surface';
const app=document.querySelector<HTMLDivElement>('#app')!;
document.title=`${APP_CONFIG.name} ${APP_CONFIG.version}`;
let roomBusy=false,roomEpoch=0;
let hasDeliveryPreset=false;
/** 1.1.0: product opened from a product folder (not the built-in preset). */
let activeProductId:string|null=null,builtinPreset=false;
/** 1.3.0：正在单独调整的组（双击组里的一件，或在图层面板里点组里的一件）。 */
let isolatedGroup:string|null=null,isolationHintShown=false;
const lockedHintShown=new Set<string>();
let longPressHintPending=false;
function setIsolation(groupId:string|null){isolatedGroup=groupId;canvas?.setIsolatedGroup(groupId)}
/** 只是选中变化时：图层面板原地更新高亮（不重画，双击改名才点得中）。 */
function syncLayerSelection(){if(activeTool!=='layers')return;const panel=document.getElementById('tool-panel');if(!panel||!updateLayersSelection(panel,project(),selection,isolatedGroup))renderToolPanel()}
let history:HistoryState|null=null,selection:string[]=[],canvas:EditorCanvas|null=null;
let scene=APP_VARIANT==='handcopy'?'display':'classroom',preset=APP_CONFIG.defaultPreset||SURFACE_PRESETS[0],mode:'setup'|'editor'|'works'|'products'='setup',activeTool:Tool='assets',assetQuery='';
let toastTimer:number|undefined,restorable:Project|null=null;
let leftOpen=true,rightOpen=APP_VARIANT!=='handcopy',coCreate=false,panMode=false,snapping=true,gridSnapping=false,saveState='已保存到本机';
const library=createLibrary();
let libraryReady:Promise<unknown>=Promise.resolve();
let worksRequest=0;
const workSession=createWorkSession({library,onStatus:status=>{saveState=({dirty:'等待保存…',saving:'保存中…',saved:'已保存到本机',error:'保存失败，请重试'})[status];const el=document.getElementById('save-status');if(el)el.textContent=saveState},onError:error=>toast(`保存失败：${error.message}。当前作品仍保留，请重试保存。`)});
let referenceVisible=true,referenceSide:'left'|'right'='right',referenceWidth=240,referenceOverlayVisible=false,referenceOpacity=.4,importBusy=false;
const cm=(mm:number)=>Number((mm/10).toFixed(2));
const project=()=>history!.present;
function createBlankProject(name=`${APP_CONFIG.name}草稿`){let p=createProject(APP_CONFIG.defaultPreset||SURFACE_PRESETS[0],name);if(APP_CONFIG.defaultOverflowMm!==undefined)p=setOverflow(p,APP_CONFIG.defaultOverflowMm);if(APP_CONFIG.defaultWorkKind)p=setWorkKind(p,APP_CONFIG.defaultWorkKind);return p}
const btn=(action:string,label:string,ico='',classes='outline',extra='')=>`<button class="btn ${classes}" data-action="${action}" ${extra}>${ico?icon(ico):''}<span>${label}</span></button>`;
const smallIcon=(action:string,label:string,ico:string,extra='')=>`<button class="icon-button" data-action="${action}" title="${label}" aria-label="${label}" ${extra}>${icon(ico)}</button>`;
const brand=()=>`<div class="brand"><div class="brand-mark">${icon('brand')}</div><div class="brand-name">${APP_CONFIG.name}</div></div>`;
const workLabel=(kind:WorkKind)=>({decor:'校园环创',newspaper:'手抄报',display:'展示板'}[kind]);
const VARIANT_HINT_KEY='handcopy-variant-hint-v1';
let hintDismissed=false;
function variantPicker(p:Project){
 if(APP_VARIANT!=='handcopy'||!p.variants?.length)return '';
 const current=activeVariant(p);
 const buttons=p.variants.map(v=>`<button type="button" class="variant-segment" data-variant-id="${esc(v.id)}" aria-pressed="${v.id===current?.id}">${v.lang==='zh'?'语文':'英文'} · ${v.figure==='boy'?'男孩':'女孩'}</button>`).join('');
 return `<div class="variant-switches" data-testid="variant-switches" role="group" aria-label="切换手抄报版本">${buttons}</div>`;
}
function showVariantHint(){
 const target=app.querySelector<HTMLElement>('.variant-switches');
 if(!target||target.querySelector('.variant-hint')||hintDismissed)return;
 try{if(localStorage.getItem(VARIANT_HINT_KEY))return;}catch{}
 const hint=document.createElement('button');
 hint.className='variant-hint';hint.type='button';hint.textContent='点这里换英文版、男孩版';hint.title='点一下关闭';
 target.append(hint);
 const dismiss=()=>{hintDismissed=true;try{localStorage.setItem(VARIANT_HINT_KEY,'1');}catch{}hint.remove();};
 document.addEventListener('click',dismiss,{once:true,capture:true});
}
function initialProduct(p:Project):Project{
 if(APP_VARIANT!=='handcopy')return p;
 const first=p.variants?.find(v=>v.lang==='zh'&&v.figure==='girl');
 return first?{...p,activeVariant:first.id,handcopyArtMode:'color'}:p;
}
const selected=()=>project().placements.filter(p=>selection.includes(p.id));
let startupDone=false;
/** 1.3.1：到了哪一页才讲哪一页的引导（首页一层、编辑页一层），各讲一次。 */
function autoTour(){if(!startupDone)return;if(APP_VARIANT==='handcopy'&&mode==='editor'&&project().variants?.length){showVariantHint();return}maybeAutoOpenOnboarding()}
function toast(message:string){const el=document.querySelector<HTMLDivElement>('#toast')!;el.textContent=message;el.classList.add('show');window.clearTimeout(toastTimer);toastTimer=window.setTimeout(()=>el.classList.remove('show'),6500)}
function fail(error:unknown){toast(error instanceof Error?error.message:'操作未完成，请重试')}
function safe(fn:()=>void){try{fn()}catch(error){fail(error);if(mode==='editor')refreshEditor()}}
function sourceLabel(kind:string){return kind==='measured'?'实测尺寸':kind==='user-input'?'自定义':'参考尺寸'}
function numberField(id:string,label:string,value:number,disabled=false,unit='cm'){return `<label>${label}<div class="input-unit"><input id="${id}" data-testid="${id}" aria-label="${label}（${unit}）" type="number" step="0.1" value="${value}" ${disabled?'disabled':''}><span>${unit}</span></div></label>`}
function typeOptions(value:WorkKind){return (['decor','newspaper','display'] as WorkKind[]).map(k=>`<option value="${k}" ${k===value?'selected':''}>${workLabel(k)}</option>`).join('')}

function mountWorkbench(){
 const content=document.createElement('div');content.className='workbench-content';while(app.firstChild)content.append(app.firstChild);const shell=document.createElement('div');shell.className='workbench-shell';shell.innerHTML=`<nav class="global-nav" aria-label="工作台导航"><div class="global-logo" title="${APP_CONFIG.name}">${icon('brand')}</div><div class="global-nav-items"><button class="global-nav-button ${mode==='setup'?'active':''}" data-action="global-new" data-testid="nav-new" data-tour="nav-new">${icon('plus')}<span>新建作品</span></button><button class="global-nav-button ${mode==='works'?'active':''}" data-action="global-works" data-testid="nav-works" data-tour="nav-works">${icon('folder')}<span>我的作品</span></button>${window.desktop?.listProducts?`<button class="global-nav-button ${mode==='products'?'active':''}" data-action="global-products" data-testid="nav-products" data-tour="nav-products">${icon('layout')}<span>产品</span></button>`:''}<button class="global-nav-button ${mode==='editor'?'active':''}" data-action="global-current" data-testid="nav-current" ${history?'':'disabled'}>${icon('board')}<span>正在编辑</span>${history?'<i></i>':''}</button></div><div class="global-nav-help"><button class="global-nav-button" data-action="help-tour" data-testid="nav-help" data-tour="nav-help" title="新手引导">${icon('help')}<span>新手引导</span></button></div><span class="app-version">${APP_CONFIG.version}</span></nav>`;shell.append(content);app.append(shell);bindActions(shell.querySelector('nav')!);
}
function configureEditorShell(){
 app.querySelector('.tool-rail')?.remove();const panel=document.getElementById('tool-panel')!,wrap=document.createElement('div');wrap.className='tool-panel-wrap';wrap.dataset.tour='layers';panel.replaceWith(wrap);wrap.innerHTML=`<div class="tool-tabs" role="tablist" aria-label="布置工具">${(['assets','reference','layers','surface'] as Tool[]).map((tool,i)=>`<button role="tab" class="tool-tab ${activeTool===tool?'active':''}" data-tool="${tool}" aria-label="${['素材','效果图','图层','尺寸'][i]}" title="${['素材','效果图对照','图层：隐藏、锁定、排顺序','作品尺寸'][i]}">${icon(['image','reference','front','board'][i])}<span>${['素材','效果图','图层','尺寸'][i]}</span></button>`).join('')}</div>`;wrap.append(panel);
  const toolbar=app.querySelector('.canvas-toolbar')!;toolbar.innerHTML=`<div class="toolbar-group">${smallIcon('toggle-left','收起 / 展开素材面板','panel','data-testid="toggle-left"')}${smallIcon('undo','撤销 · Ctrl+Z','undo','data-testid="undo"')}${smallIcon('redo','重做 · Ctrl+Shift+Z','redo','data-testid="redo"')}<span class="toolbar-separator"></span>${btn('view-menu','视图','chevron','')}<span class="canvas-name" id="canvas-name"></span></div><div class="toolbar-group">${APP_VARIANT==='handcopy'&&project().variants?.length?`<div class="art-modes" role="group" aria-label="画面模式">${btn('art-color','彩色','','small')}${btn('art-line','线稿','','small')}</div>${btn('board-lock','解锁底板','lock','outline small','data-testid="board-lock"')}`:''}${btn('reference-toggle','收起效果图','reference','outline','data-testid="reference-toggle"')}${APP_VARIANT==='decor'?btn('layout','自动排一排','layout','soft','data-testid="auto-layout"'):btn('return-all-home','全部放回原位','undo','outline small','data-testid="return-all-home"')}${APP_VARIANT==='decor'?btn('co-create','投屏共创','screen','outline','data-testid="co-create"'):''}</div>`;
 app.querySelector('.canvas-footer')!.innerHTML=`<span id="canvas-dimensions"></span><div class="zoom-controls">${btn('pan','平移','hand','small','data-testid="pan-mode"')}${smallIcon('zoom-out','缩小视图','minus')}<span class="zoom-value" id="zoom-value">100%</span>${smallIcon('zoom-in','放大视图','plus')}${btn('fit','完整显示','fit','small','data-testid="fit-view"')}</div>`;
  const editor=app.querySelector('.editor')!;if(APP_VARIANT==='decor')editor.insertAdjacentHTML('beforeend',`<div class="co-create-controls"><strong>一起布置</strong>${btn('toggle-left','素材工具','image','outline')}${btn('toggle-right','属性','ruler','outline')}${btn('co-create','退出投屏共创','close','primary','data-testid="exit-co-create"')}</div>`);
 app.querySelector('.statusbar span:last-child')!.textContent=APP_VARIANT==='handcopy'?'拖动剪贴件调整位置 · 靠近虚线框会回到原位 · Ctrl+S 保存':'滚轮缩放 · 空格 / 中键平移 · Shift / Ctrl 多选 · 双击组员单独调整';
}
function applyWorkspaceView(){const shell=app.querySelector('.workbench-shell'),editor=app.querySelector('.editor');shell?.classList.toggle('co-create',coCreate);editor?.classList.toggle('left-closed',!leftOpen||coCreate&&!leftOpen);editor?.classList.toggle('right-closed',!rightOpen||coCreate&&!rightOpen);canvas?.setPanMode(panMode);canvas?.setSnapping(snapping);canvas?.setGridSnapping(gridSnapping);canvas?.setLargeHandles(coCreate||matchMedia('(pointer:coarse)').matches);app.querySelectorAll('[data-action="pan"]').forEach(b=>{b.classList.toggle('active',panMode);b.setAttribute('aria-pressed',String(panMode))});}
async function beginSeparateWork(p:Project){await workSession.flush();workSession.bind();history=createHistory(p);selection=[];queueAutosave();refreshEditor()}
let productsRequest=0;
async function renderProducts(){
 const request=++productsRequest;const isCurrent=()=>mode==='products'&&productsRequest===request;
 mode='products';coCreate=false;canvas?.destroy();canvas=null;closeMenu();
 app.innerHTML=`<header class="app-header">${brand()}<span class="local-note">${icon('shield')}产品文件夹不会被修改</span><div class="header-actions"></div></header><main class="works-page" id="products-page"><p class="panel-empty">正在查找产品…</p></main>`;
 mountWorkbench();autoTour();
 const entries=await window.desktop!.listProducts!();if(!isCurrent())return;
 renderProductsPage(document.getElementById('products-page')!,{entries,activeId:activeProductId,notify:toast,
  onOpen:id=>openProductById(id),
  onPick:async()=>{const picked=await window.desktop!.pickProduct!();if(!picked)return;if(picked.ids.length===1){await openProductById(picked.ids[0]);return}toast(`找到 ${picked.ids.length} 个产品，已加入列表。`);if(isCurrent())await renderProducts()},
  onRelocate:async id=>{const found=await window.desktop!.relocateProduct!(id);if(!found)return;toast(found.different?'这个文件夹里是另一个产品，已一起加入列表。':found.auto?`找到了：${found.dir}`:'已更新位置。');if(isCurrent())await renderProducts()},
  onForget:async id=>{await window.desktop!.forgetProduct!(id);if(isCurrent())await renderProducts()},
 });
}
/** Open a product folder's original layout as a new work. The product folder itself is never written. */
async function openProductById(id:string,startup=false){
 const opened=await window.desktop!.openProduct!(id);if(APP_VARIANT==='decor'&&opened.format==='tianxing-handcopy-preset')throw new Error('这是手抄报编辑神器的产品');const parsed=parseProject(opened.content);if(!parsed.ok)throw new Error('产品预设无效：'+parsed.errors.join('；'));await verifyImages(parsed.project);
 if(!startup&&history){queueAutosave();await workSession.flush()}
 workSession.bind();history=createHistory(initialProduct(parsed.project));selection=[];assetQuery='';activeTool='assets';hasDeliveryPreset=true;activeProductId=id;referenceVisible=APP_VARIANT!=='handcopy'&&!!parsed.project.referenceImage;saveState='已保存到本机';renderEditor();
 if(!startup||APP_VARIANT!=='handcopy')toast(`已打开「${opened.product.name}」。放心改：原版不会被改坏，随时能点上面的「恢复产品原版」。`);
}
async function renderWorks(){
 const request=++worksRequest;
 const isCurrent=()=>mode==='works'&&worksRequest===request;
 const refreshIfCurrent=async()=>{if(isCurrent())await renderWorks()};
 mode='works';coCreate=false;canvas?.destroy();canvas=null;closeMenu();
 app.innerHTML=`<header class="app-header">${brand()}<span class="local-note">${icon('shield')}保存在本机，随时继续</span><div class="header-actions"></div></header><main class="works-page" id="works-page"><p class="panel-empty">正在读取作品…</p></main>`;
 mountWorkbench();autoTour();await libraryReady;if(!isCurrent())return;
 const entries=await library.list({includeDeleted:true});if(!isCurrent())return;
 renderWorksPanel(document.getElementById('works-page')!,{
  entries,notify:toast,onNew:()=>runAction('global-new'),
  onOpen:async id=>{
   await workSession.flush();if(!isCurrent())return;
   if(id===workSession.currentId&&history){renderEditor();return}
   const opened=await library.open(id);if(!isCurrent())return;
   workSession.bind(opened.entry);history=createHistory(opened.project);selection=[];assetQuery='';referenceVisible=true;activeTool='assets';saveState='已保存到本机';renderEditor();
  },
  onRename:async(id,name)=>{
   await workSession.flush();if(!isCurrent())return;
   if(id===workSession.currentId&&history){history=commitHistory(history,renameProject(project(),name));queueAutosave();await workSession.flush()}
   else await library.rename(id,name);
   await refreshIfCurrent();
  },
  onDuplicate:async id=>{await workSession.flush();if(!isCurrent())return;await library.duplicate(id);await refreshIfCurrent()},
  onTrash:async id=>{await workSession.flush();if(!isCurrent())return;await library.trash(id);if(!isCurrent())return;if(id===workSession.currentId){workSession.bind();history=null;selection=[]}await refreshIfCurrent()},
  onRestore:async id=>{if(!isCurrent())return;await library.restore(id);await refreshIfCurrent()},
 });
}
async function toggleFullscreen(){if(window.desktop?.setFullscreen){await window.desktop.setFullscreen(!await window.desktop.isFullscreen());return}if(document.fullscreenElement)await document.exitFullscreen();else if(document.fullscreenEnabled)await document.documentElement.requestFullscreen();else toast('当前窗口不支持全屏，可使用投屏共创模式。')}

function renderSetup(){
 worksRequest++;mode='setup';coCreate=false;canvas?.destroy();canvas=null;closeMenu();const current=history?.present||restorable;
 app.innerHTML=`<header class="app-header">${brand()}<div class="header-actions">${current?btn('resume','继续上次的作品','arrow','soft'):''}${btn('open','打开作品文件','folder','outline','data-testid="open-project"')}</div></header><main class="setup-main"><div class="setup-heading"><div><h1 class="setup-title">${APP_VARIANT==='handcopy'?'新建一份手抄报':'新建一份作品'}</h1><p class="setup-subtitle">${APP_CONFIG.guideText}</p></div><div class="setup-guide"><span><b>1</b>${APP_VARIANT==='handcopy'?'选底纸':'选位置'}</span>→<span><b>2</b>${APP_VARIANT==='handcopy'?'确认尺寸':'填尺寸'}</span>→<span><b>3</b>${APP_VARIANT==='handcopy'?'放剪贴件':'摆图片'}</span></div></div><div class="setup-grid"><section>${APP_VARIANT==='handcopy'?'<div class="step-label"><span class="step-number">1</span> 选择底纸</div>':'<div class="step-label"><span class="step-number">1</span> 准备布置哪里？</div><div class="scene-tabs">'+SPACE_OPTIONS.filter(s=>!APP_CONFIG.hiddenSpaceKeys.includes(s.key)).map((s,i)=>`<button class="scene-tab ${s.key===scene?'active':''}" data-scene="${s.key}">${icon(['school','corridor','board','ruler'][i]||'ruler')}<span>${s.label}</span></button>`).join('')+'<div class="step-label">选择具体区域</div>'}<div class="preset-grid">${appSurfacePresets(getPresetsForSpace(scene)).map(p=>`<button class="preset-card ${p.id===preset.id?'active':''}" data-preset="${p.id}" data-testid="preset-${p.id}"><span class="check">${icon('check')}</span><strong>${p.label}</strong><span>${p.id==='custom-area'?'自由填写宽度与高度':`${cm(p.widthMm)} × ${cm(p.heightMm)} cm`}</span></button>`).join('')}</div></section><aside class="size-card" data-tour="setup-size"><div class="step-label"><span class="step-number">2</span> 确认作品尺寸</div><p class="helper">${preset.id==='custom-area'?'按你的布置范围填写宽高，不受预设区域限制。':'已填入参考值，可按现场测量修改。'}</p><div class="size-preview"><div class="size-preview-rect" id="size-preview-rect"></div></div><div class="dimension-row"><label>宽度<div class="input-unit"><input id="setup-width" data-testid="surface-width" aria-label="画布宽度（厘米）" type="number" min="1" max="2000" step="1" value="${cm(preset.widthMm)}"><span>cm</span></div></label><span class="times">×</span><label>高度<div class="input-unit"><input id="setup-height" data-testid="surface-height" aria-label="画布高度（厘米）" type="number" min="1" max="2000" step="1" value="${cm(preset.heightMm)}"><span>cm</span></div></label></div><p class="size-note">${APP_VARIANT==='handcopy'?'默认按 A4 竖版 210 × 297 mm，底纸外伸空间 50 mm。':'填墙上实际要布置的大小。<br>用 A4 还是 A3 纸，打印时再选。'}</p>${btn('create',APP_VARIANT==='handcopy'?'开始放剪贴件':'开始摆','arrow','primary','data-testid="create-project" data-tour="create-project"')}</aside></div><div class="setup-footer"><span>${icon('ruler')}厘米尺寸，按比例摆放</span><span>${icon('folder')}${APP_VARIANT==='handcopy'?'需要时可以加入自己的照片':'导入自己的 PNG / JPG'}</span><span>${icon('shield')}本地保存，随时继续</span></div></main>`;
 mountWorkbench();autoTour();app.querySelectorAll<HTMLButtonElement>('[data-scene]').forEach(el=>el.onclick=()=>{scene=el.dataset.scene!;preset=appSurfacePresets(getPresetsForSpace(scene))[0]||APP_CONFIG.defaultPreset||SURFACE_PRESETS[0];renderSetup()});app.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach(el=>el.onclick=()=>{preset=appSurfacePresets(SURFACE_PRESETS).find(p=>p.id===el.dataset.preset)||getPresetsForSpace(scene).find(p=>p.id===el.dataset.preset)||APP_CONFIG.defaultPreset||SURFACE_PRESETS[0];renderSetup()});for(const id of ['setup-width','setup-height'])document.getElementById(id)!.addEventListener('input',updateSetupPreview);updateSetupPreview();bindActions(app);
}
function updateSetupPreview(){const w=Number((document.getElementById('setup-width') as HTMLInputElement)?.value)||1,h=Number((document.getElementById('setup-height') as HTMLInputElement)?.value)||1,box=document.getElementById('size-preview-rect');if(box){const scale=Math.min(200/w,112/h);box.style.width=`${w*scale}px`;box.style.height=`${h*scale}px`}}
async function createFromSetup(){if(activeProductId){activeProductId=null;hasDeliveryPreset=builtinPreset}const width=Number((document.getElementById('setup-width') as HTMLInputElement).value)*10,height=Number((document.getElementById('setup-height') as HTMLInputElement).value)*10;if(!(width>0&&height>0&&width<=20000&&height<=20000))throw new Error('请填写 1～2000 cm 之间的宽度和高度');let p=createProject(preset,`${preset.label.split(' / ')[0]}作品`);if(APP_CONFIG.defaultOverflowMm!==undefined)p=setOverflow(p,APP_CONFIG.defaultOverflowMm);if(APP_CONFIG.defaultWorkKind)p=setWorkKind(p,APP_CONFIG.defaultWorkKind);if(width!==preset.widthMm||height!==preset.heightMm)p=setSurfaceSize(p,width,height);await workSession.flush();workSession.bind();history=createHistory(p);restorable=null;selection=[];assetQuery='';activeTool='assets';referenceVisible=true;referenceSide='right';renderEditor();queueAutosave()}
function renderEditor(){
 worksRequest++;mode='editor';const p=project();canvas?.destroy();closeMenu();
 app.innerHTML=`<div class="editor"><header class="app-header">${brand()}<div class="project-info"><button class="project-name" data-action="rename" title="改作品名字">${esc(p.name)}</button>${variantPicker(p)}<span class="save-status" id="save-status" data-tour="save-status">${saveState}</span></div><div class="header-actions">${hasDeliveryPreset?btn('restore-preset','恢复产品原版','layout','outline','data-testid="restore-preset"'):''}${btn('file-menu','文件','chevron','')}${btn('save','保存','save','outline','data-testid="save-project"')}${btn('print','打印','print','primary','data-testid="print-materials" data-tour="print"')}${APP_VARIANT==='handcopy'&&!p.variants?.length?btn('print-lineart','打印线稿','print','outline','data-testid="print-line-art"'):''}</div></header><div class="editor-body"><nav class="tool-rail" aria-label="编辑工具">${(['assets','reference','layers','surface'] as Tool[]).map((tool,i)=>`<button class="rail-button ${activeTool===tool?'active':''}" data-tool="${tool}" aria-label="${['素材','效果图','图层','尺寸'][i]}" title="${['素材','效果图对照','图层：隐藏、锁定、排顺序','作品尺寸'][i]}">${icon(['image','reference','front','board'][i])}<span>${['素材','效果图','图层','尺寸'][i]}</span></button>`).join('')}<div class="rail-spacer"></div><button class="rail-button" data-action="new" title="新建作品">${icon('plus')}<span>新建</span></button></nav><aside class="tool-panel" id="tool-panel"></aside><section class="canvas-panel"><div class="canvas-toolbar"><div class="toolbar-group">${smallIcon('undo','撤销 · Ctrl+Z','undo','data-testid="undo"')}${smallIcon('redo','重做 · Ctrl+Shift+Z','redo','data-testid="redo"')}<span class="toolbar-separator"></span><span class="canvas-name" id="canvas-name"></span></div><div class="toolbar-group">${APP_VARIANT==='decor'?btn('layout','自动排一排','layout','soft','data-testid="auto-layout"'):''}</div></div><div class="work-area" id="work-area"><div class="canvas-stage-wrap"><div id="canvas-stage" class="canvas-stage" data-testid="canvas-stage" data-tour="canvas"></div><div class="canvas-empty-hint" id="canvas-empty"><strong>${APP_VARIANT==='handcopy'?'从左侧选一张剪贴件，拖到画布上。':'从左侧素材中选一张，开始布置'}</strong><br>${APP_VARIANT==='handcopy'?'想加自己的照片？点左侧“想加自己的照片？”展开导入选项。':'文件或文件夹请放入左侧投放框'}</div></div></div><div class="canvas-footer"><span id="canvas-dimensions"></span><div class="zoom-controls">${smallIcon('grid','显示 / 隐藏网格','grid')}${smallIcon('zoom-out','缩小视图','minus')}<span class="zoom-value" id="zoom-value">100%</span>${smallIcon('zoom-in','放大视图','plus')}${smallIcon('fit','适合窗口','fit')}</div></div></section><aside class="properties-panel" id="properties" data-tour="properties"></aside></div><footer class="statusbar"><span id="status-message"><i class="status-dot"></i>图片内的文字不能直接编辑</span><span>Shift 点选多个 · 右键更多操作 · Ctrl+S 保存</span></footer></div><div class="drop-overlay">${icon('folder')}<strong>松开，导入素材文件夹</strong><span>支持文件夹、多个 PNG 或 JPG 图片</span></div>`;
 mountWorkbench();configureEditorShell();canvas=new EditorCanvas(document.getElementById('canvas-stage')!,{select:(id,extend)=>selectPlacement(id,extend),isolate:id=>isolate(id),selectMany:(ids,extend)=>{const next=expandGroupSelection(project(),extend?[...new Set([...selection,...ids])]:ids);selection=next;refreshEditor();if(longPressHintPending){longPressHintPending=false;toast(`刚才是按住素材不动再拖，所以变成了框选（选中 ${next.length} 件）。想移动素材，按下后直接拖就行。`)}else if(next.length>1)toast(`已框选 ${next.length} 件：拖动任意一件整体移动，拖四角整体缩放。`)},move:(ids,delta)=>safe(()=>{selection=ids;commit(movePlacements(project(),ids,delta))}),transform:items=>safe(()=>commit(transformPlacements(project(),items))),rotate:(ids,delta)=>safe(()=>commit(rotatePlacements(project(),ids,delta))),previewRotation:(degrees,group)=>{const el=document.getElementById('rotation-live');if(el)el.textContent=`${group?'整组 ':''}${Number(degrees.toFixed(1))}°`;const input=document.getElementById('placement-rotation') as HTMLInputElement|null;if(input&&document.activeElement!==input)input.value=String(Number(degrees.toFixed(1)))},drop:(id,point)=>safe(()=>addAsset(id,point)),context:(id,event)=>{if(!selection.includes(id))selectPlacement(id);showContextMenu(event.clientX,event.clientY)},contextCanvas:event=>{if(selection.length)showContextMenu(event.clientX,event.clientY);else showCanvasMenu(event.clientX,event.clientY)},lockedHit:id=>{if(lockedHintShown.has(id))return;lockedHintShown.add(id);const v=project().placements.find(x=>x.id===id);if(v)toast(`「${layerLabel(project(),v)}」已锁定，在画布上点不中、拖不动。要改它：到左侧「图层」点它那一行的锁。`)},longPressMarquee:()=>{try{if(localStorage.getItem('decor-hint-longpress'))return;localStorage.setItem('decor-hint-longpress','1')}catch{}longPressHintPending=true},zoom:percent=>{const el=document.getElementById('zoom-value');if(el)el.textContent=`${percent}%`}});
 app.querySelectorAll<HTMLButtonElement>('[data-variant-id]').forEach(button=>button.onclick=()=>{const id=button.dataset.variantId!;if(id!==project().activeVariant){selection=[];commit(setActiveVariant(project(),id))}});
 app.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach(button=>button.onclick=()=>{activeTool=button.dataset.tool as Tool;renderToolPanel();updateRail()});bindActions(app);renderToolPanel();renderReference();refreshEditor();applyWorkspaceView();autoTour();
}
function updateRail(){app.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach(b=>b.classList.toggle('active',b.dataset.tool===activeTool))}
function refreshEditor(){if(mode!=='editor')return;const p=project(),current=activeVariant(p);if(APP_VARIANT==='handcopy'&&current){
 app.querySelectorAll<HTMLButtonElement>('[data-variant-id]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.variantId===current.id)));
 const isLine=p.handcopyArtMode==='line';
 for(const [action,pressed] of [['art-line',isLine],['art-color',!isLine]] as const)app.querySelector('[data-action="'+action+'"]')?.setAttribute('aria-pressed',String(pressed));
 const board=placementsForVariant(p).find(v=>v.role==='bottom'&&!v.hidden),button=app.querySelector<HTMLButtonElement>('[data-action="board-lock"]');
 if(button){button.disabled=!board;button.innerHTML=icon(board?.locked?'lock':'unlock')+'<span>'+(board?.locked?'解锁底板':'锁定底板')+'</span>';button.setAttribute('aria-pressed',String(!board?.locked))}
 }selection=selection.filter(id=>placementsForVariant(p).some(v=>v.id===id&&!v.hidden));if(isolatedGroup&&!p.placements.some(v=>v.groupId===isolatedGroup))setIsolation(null);else canvas?.setIsolatedGroup(isolatedGroup);renderToolPanel();renderProperties();renderReference();canvas?.update(APP_VARIANT==='handcopy'?handcopyView(p):p,selection);syncReferenceOverlay();document.getElementById('canvas-empty')!.style.display=placementsForVariant(p).some(v=>!v.hidden)?'none':'';document.getElementById('canvas-name')!.textContent=SURFACE_PRESETS.find(s=>s.id===p.surface.presetKey)?.label||workLabel(p.workKind);document.getElementById('canvas-dimensions')!.textContent=`作品 ${cm(p.surface.widthMm)} × ${cm(p.surface.heightMm)} cm${p.surface.overflowMm?` · 外伸 ${cm(p.surface.overflowMm)} cm`:''}`;document.querySelector('.project-name')!.textContent=p.name;const undo=app.querySelector<HTMLButtonElement>('[data-action="undo"]'),redo=app.querySelector<HTMLButtonElement>('[data-action="redo"]');if(undo)undo.disabled=!history!.past.length;if(redo)redo.disabled=!history!.future.length;const layout=app.querySelector<HTMLButtonElement>('[data-action="layout"]');if(layout){layout.disabled=!visibleAssets().length&&!p.placements.length;layout.querySelector('span')!.textContent=p.placements.length?'自动重排':'自动排一排'}}
function visibleAssets(){const p=project(),library=p.libraries.find(l=>l.id===p.activeLibraryId),assets=library?p.assets.filter(a=>library.assetIds.includes(a.id)):p.assets;if(APP_VARIANT!=='handcopy'||!p.variants?.length)return assets;const activeIds=new Set(placementsForVariant(p).filter(v=>v.role!=='replacement'&&!(v.hidden&&v.includeInLineArt)).map(v=>v.assetId)),placedIds=new Set(p.placements.filter(v=>v.role!=='replacement').map(v=>v.assetId)),lineIds=new Set(p.assets.flatMap(a=>a.lineArtAssetId?[a.lineArtAssetId]:[]));const palette=assets.filter(a=>activeIds.has(a.id)||(!placedIds.has(a.id)&&!lineIds.has(a.id)));
 if(p.handcopyArtMode!=='line')return palette;
 return palette.flatMap(a=>{const line=p.assets.find(v=>v.id===a.lineArtAssetId);return line?[{...a,dataUrl:line.dataUrl}]:[]});
}
function importControlsMarkup(){
 const controls=`<div class="file-drop-zone assets-drop-zone" data-drop-zone="assets" data-testid="asset-drop-zone" data-tour="asset-drop" aria-label="素材文件和文件夹投放框">${icon('folder')}<div><strong>把图片或文件夹拖到这里</strong><span>PNG、JPG · 一次可以放好几个文件夹</span></div></div><div class="import-actions">${btn('import-folder','导入文件夹','folder','soft','data-testid="import-directory"')}${btn('import-files','添加图片','plus','outline','data-testid="import-files"')}</div>`;
 return APP_VARIANT==='handcopy'?`<details class="handcopy-import-details" data-testid="handcopy-import-details"><summary data-testid="handcopy-import-toggle">想加自己的照片？</summary>${controls}</details>`:controls;
}
function renderToolPanel(){
 const panel=document.getElementById('tool-panel');if(!panel)return;const p=project(),assetScroll=panel.querySelector('#asset-list')?.scrollTop||0;
 if(activeTool==='assets'){
  panel.innerHTML=`<div class="panel-head"><div class="panel-title">${APP_VARIANT==='handcopy'?'当前版本素材':'我的素材'} <span class="count">${visibleAssets().length} 张</span></div><p class="panel-sub">点一下或拖到画布上，按真实厘米摆。</p></div>${importControlsMarkup()}${p.libraries.length?`<div class="library-select"><select id="library-select" aria-label="当前素材包">${p.libraries.map(l=>`<option value="${l.id}" ${l.id===p.activeLibraryId?'selected':''}>${esc(l.name)}</option>`).join('')}</select></div>`:''}<div class="asset-filter"><input id="asset-search" aria-label="搜索素材" placeholder="搜索素材名称…" value="${esc(assetQuery)}"></div><div class="asset-list" id="asset-list"></div>${APP_VARIANT==='handcopy'?'<section class="replacement-section"><div class="replacement-title">替换卡</div><p>点一张盖住原位置；再点或右键可以撤掉。</p><div class="replacement-list" id="replacement-list"></div></section>':''}<div class="panel-foot">素材跟作品一起保存 · 原图不会被改</div>`;
  renderAssets();renderReplacementAssets();panel.querySelector('#asset-list')!.scrollTop=assetScroll;panel.querySelector<HTMLInputElement>('#asset-search')!.oninput=e=>{assetQuery=(e.target as HTMLInputElement).value;renderAssets()};const lib=panel.querySelector<HTMLSelectElement>('#library-select');if(lib)lib.onchange=()=>void changeLibrary(lib.value);
 }else if(activeTool==='layers'){
  renderLayersPanel(panel,{project:{...p,placements:APP_VARIANT==='handcopy'?p.placements.filter(v=>v.role==='replacement'||placementsForVariant(p).some(active=>active.id===v.id)):placementsForVariant(p)},selection,isolatedGroup,handcopy:APP_VARIANT==='handcopy',icon,esc,
   selectItem:(id,mode)=>{const item=p.placements.find(v=>v.id===id);if(mode==='toggle'){setIsolation(null);selection=selection.includes(id)?selection.filter(v=>v!==id):[...selection,id];renderProperties();syncLayerSelection();canvas?.update(project(),selection);return}
    if(item?.groupId){isolate(id);return}setIsolation(null);selectPlacement(id)},
   selectRange:ids=>{setIsolation(null);selection=ids;renderProperties();syncLayerSelection();canvas?.update(project(),selection)},
   selectGroup:(groupId,mode)=>{setIsolation(null);const ids=placementsForVariant(project()).filter(v=>v.groupId===groupId).map(v=>v.id);selection=mode==='toggle'?(ids.every(v=>selection.includes(v))?selection.filter(v=>!ids.includes(v)):[...new Set([...selection,...ids])]):ids;renderProperties();syncLayerSelection();canvas?.update(project(),selection)},
   setHidden:(ids,hidden)=>safe(()=>{commit(setPlacementsHidden(project(),ids,hidden));if(hidden){selection=selection.filter(v=>!ids.includes(v));refreshEditor();toast(`已隐藏 ${ids.length} 件：画布上看不到，打印时也不会打出来。点眼睛可以再显示。`)}}),
   setLocked:(ids,locked)=>safe(()=>{commit(setPlacementsLocked(project(),ids,locked));if(locked)toast('已锁定：画布上点不中、拖不动了。要改的话，在这里点锁解开。')}),
   rename:(id,label)=>safe(()=>commit(setPlacementLabel(project(),id,label))),
   renameGroup:(groupId,name)=>safe(()=>commit(setGroupName(project(),groupId,name))),
   reorder:order=>safe(()=>commit(reorderLayers(project(),order))),
   context:(x,y,ids)=>{if(!ids.every(v=>selection.includes(v))){setIsolation(null);selection=ids;renderProperties();syncLayerSelection();canvas?.update(project(),selection)}showContextMenu(x,y)},
   action:name=>void runAction(name)});
 }else if(activeTool==='reference'){
  const ref=p.referenceImage;
  panel.innerHTML=`<div class="panel-head"><div class="panel-title">效果图</div><p class="panel-sub">边看效果图，边摆。</p></div><div class="panel-scroll"><div class="reference-card">${ref?`<img src="${imageUrl(ref.dataUrl)}" alt="${esc(ref.name)}"><h3>${esc(ref.name)}</h3>`:`<div class="inspector-illustration">${icon('reference')}</div><h3>放一张效果图</h3>`}<p class="helper">效果图只用来对照，不会放进作品，也不会打印。</p>${ref?referenceOverlayControls():''}${btn('reference-pick',ref?'换一张效果图':'放一张效果图','image','soft full','data-testid="reference-import"')}${ref?`<div class="reference-actions" style="margin-top:8px">${btn('reference-toggle',referenceVisible?'收起':'展开','reference','outline small')}${btn('reference-remove','移除','trash','outline small')}</div>`:''}</div>${ref?`<div class="control-block"><h3>放在哪一边？</h3><div class="reference-actions">${btn('reference-left','左侧','',referenceSide==='left'?'soft':'outline')}${btn('reference-right','右侧','',referenceSide==='right'?'soft':'outline')}</div><p class="helper">拖动效果图旁边的分隔线，可以调宽窄。</p></div>`:''}</div>`;
 }else{
  panel.innerHTML=`<div class="panel-head"><div class="panel-title">作品尺寸</div><p class="panel-sub">${APP_VARIANT==='handcopy'?'按底纸和剪贴件实际需要调整。':'按你的墙或板子实际大小来填。'}</p></div><div class="panel-scroll">${APP_VARIANT==='decor'?`<div class="control-block"><h3>作品类型</h3><select id="work-kind" aria-label="作品类型">${typeOptions(p.workKind)}</select></div>`:''}<div class="control-block" id="resize-block" data-tour="resize"></div><div class="control-block"><h3>允许伸出边框</h3>${numberField('surface-overflow','最多伸出',cm(p.surface.overflowMm))}<p class="helper">${APP_VARIANT==='handcopy'?'底纸外伸范围；杭州这份手抄报为 5 cm。':'装饰可以超出边框多少。墙面一般填 0；手抄报、展示板一般填 5 cm。'}</p></div><div class="control-block"><h3>默认版式（做素材包时用）</h3>${btn('save-default','保存当前为默认版式','save','outline full','data-testid="save-default"')}${btn('load-default','载入本包默认版式','layout','outline full','data-testid="load-default"')}<p class="helper">把现在的摆法跟素材存在一起，下次导入这包素材就能直接恢复。一般用不到。</p></div></div>`;
  panel.querySelector<HTMLSelectElement>('#work-kind')!.onchange=e=>safe(()=>{commit(setWorkKind(project(),(e.target as HTMLSelectElement).value as WorkKind));canvas?.fit()});mountResizeBlock(panel.querySelector<HTMLElement>('#resize-block')!,{project,icon,sourceTag:sourceLabel(p.surface.dimensionSource.kind),apply:(next,message)=>safe(()=>{commit(next);canvas?.fit();toast(message)})});panel.querySelector<HTMLInputElement>('#surface-overflow')!.onchange=e=>safe(()=>{commit(setOverflow(project(),Number((e.target as HTMLInputElement).value)*10));canvas?.fit()});
 }
 bindReferenceOverlayControls(panel);bindActions(panel);bindFileDropZones(panel);updateRail();
}
function renderAssets(){const p=project(),list=document.getElementById('asset-list');if(!list)return;const filtered=visibleAssets().filter(a=>a.name.toLowerCase().includes(assetQuery.toLowerCase()));list.innerHTML=filtered.length?filtered.map(a=>{const count=placementsForVariant(p).filter(v=>v.assetId===a.id).length,height=a.suggestedWidthMm*a.pixelHeight/a.pixelWidth;return `<button draggable="true" class="asset-card" data-asset="${a.id}" data-testid="asset-add-${a.id}" title="${esc(a.name)}&#10;加入时约 ${cm(a.suggestedWidthMm)} × ${cm(height)} cm（图片完整外框）&#10;${a.pixelWidth} × ${a.pixelHeight} px"><div class="asset-thumb"><img src="${imageUrl(a.dataUrl)}" alt="${esc(a.name)}" draggable="false"></div><div class="asset-name">${esc(a.name.replace(/\.(png|jpe?g)$/i,''))}</div><div class="asset-count">${count?`已使用 ${count} 份`:'&nbsp;'}</div></button>`}).join(''):`<div class="empty-assets"><div class="empty-icon">${icon('folder')}</div><strong>${assetQuery?'没有找到这个素材':'素材会显示在这里'}</strong><span>${assetQuery?'换个关键词试试。':'拖入上方投放框，或点击导入。'}</span></div>`;list.querySelectorAll<HTMLButtonElement>('[data-asset]').forEach(el=>{el.onclick=()=>safe(()=>addAsset(el.dataset.asset!));el.ondragstart=e=>{e.dataTransfer?.setData('application/x-decor-asset',el.dataset.asset!);if(e.dataTransfer)e.dataTransfer.effectAllowed='copy'}})}
function renderReplacementAssets(){const list=document.getElementById('replacement-list');if(!list)return;const placements=project().placements.filter(v=>v.role==='replacement');list.innerHTML=placements.length?placements.map(v=>{const asset=project().assets.find(a=>a.id===v.assetId);if(!asset)return '';return `<button type="button" class="asset-card replacement-card ${v.hidden?'':'active'}" data-replacement="${v.id}" data-testid="replacement-${v.id}" aria-pressed="${!v.hidden}" title="${esc(asset.name)}：${v.hidden?'点一下盖到原位置':'已盖上；再点或右键撤掉'}"><div class="asset-thumb"><img src="${imageUrl(asset.dataUrl)}" alt="${esc(asset.name)}" draggable="false"></div><div class="asset-name">${esc(asset.name.replace(/\.(png|jpe?g)$/i,''))}</div><div class="asset-count">${v.hidden?'点一下使用':'已放上 · 再点撤掉'}</div></button>`}).join(''):'<div class="empty-assets"><strong>这份作品没有替换卡</strong></div>';list.querySelectorAll<HTMLButtonElement>('[data-replacement]').forEach(el=>{const toggle=()=>safe(()=>commit(toggleReplacement(project(),el.dataset.replacement!)));el.onclick=toggle;el.oncontextmenu=event=>{event.preventDefault();const item=project().placements.find(v=>v.id===el.dataset.replacement);if(item&&!item.hidden)toggle()}})}
function renderProperties(){
 const p=project(),items=selected(),item=items[0],asset=p.assets.find(a=>a.id===item?.assetId),issues=checkGeometry(p),panel=document.getElementById('properties')!,locked=items.some(v=>v.locked);
 if(!items.length){panel.innerHTML=`<section class="property-section"><h3>这份作品</h3><div class="overview-size">${cm(p.surface.widthMm)} × ${cm(p.surface.heightMm)} <small>cm</small></div><p class="helper">${APP_VARIANT==='handcopy'?'已经放好 '+visiblePlacementsForVariant(p).filter(v=>v.role!=='replacement').length+' 件剪贴件。':workLabel(p.workKind)+' · 已放入 '+p.placements.length+' 个素材'}</p>${btn('show-surface','改尺寸','ruler','small soft','style="margin-top:14px"')}</section><section class="property-section"><div class="inspector-illustration">${icon('image')}</div><h3>${APP_VARIANT==='handcopy'?'想调整时':'怎么操作'}</h3><ul class="quick-tips"><li>${icon('image')}<span><b>点一下</b>${APP_VARIANT==='handcopy'?'剪贴件：看尺寸，拖动换位置或拖四角调整大小':'素材：看厘米尺寸，拖四角缩放'}</span></li><li>${icon('panel')}<span><b>${APP_VARIANT==='handcopy'?'靠近原位虚线框':'空白处拖个框'}</b>：${APP_VARIANT==='handcopy'?'会自动放回去':'一次选好几件'}</span></li><li>${icon('group')}<span>${APP_VARIANT==='handcopy'?'想让几件一起移动，可以先多选它们':'选好后 Ctrl+G 组合'}</span></li><li>${icon('more')}<span><b>右键</b>：${APP_VARIANT==='handcopy'?'复制、删除或放回原位':'复制、隐藏、锁定等'}</span></li></ul></section>`}
 else if(items.length===1&&asset){panel.innerHTML=`<section class="property-section"><h3>素材属性 <span class="tag">${sourceLabel(item.dimensionSource.kind)}</span></h3><div class="selection-preview"><img src="${imageUrl(asset.dataUrl)}" alt="${esc(asset.name)}"></div><div class="selection-name">${esc(asset.name.replace(/\.(png|jpe?g)$/i,''))}</div><div class="dimension-row">${numberField('placement-width','宽度',cm(item.widthMm),locked)}${numberField('placement-height','高度',cm(item.heightMm),locked)}</div><div class="ratio-label">${icon('lock')}保持比例，修改一边即可</div><div class="dimension-row">${numberField('placement-x','距左边',cm(item.xMm),locked)}${numberField('placement-y','距上边',cm(item.yMm),locked)}</div><div class="rotation-control">${numberField('placement-rotation','旋转角度',Number(normalizeAngle(item.rotationDeg||0).toFixed(1)),locked,'°')}<span class="rotation-live" id="rotation-live">${Number(normalizeAngle(item.rotationDeg||0).toFixed(1))}°</span></div><p class="rotation-help">拖上方圆点旋转 · Shift 按 15° 吸附</p>${selectionActions(locked)}<details class="details-note"><summary>尺寸与图片说明</summary><p>${item.crop?'当前为模板指定的裁剪区域；源图片完整保留。':'尺寸按完整图片外框计算，包含透明边距。'}<br>${asset.pixelWidth} × ${asset.pixelHeight} px · 当前约 ${Math.round(effectivePpi(p,item.id)?.x||0)} PPI<br>图片内文字不能直接编辑。</p></details></section>`;panel.querySelector<HTMLInputElement>('#placement-rotation')!.onchange=e=>safe(()=>commit(rotatePlacements(project(),[item.id],Number((e.target as HTMLInputElement).value)-(item.rotationDeg||0))));for(const [id,axis] of [['placement-width','width'],['placement-height','height']] as const)panel.querySelector<HTMLInputElement>(`#${id}`)!.onchange=e=>safe(()=>commit(resizePlacement(project(),item.id,axis,Number((e.target as HTMLInputElement).value)*10)));for(const id of ['placement-x','placement-y'])panel.querySelector<HTMLInputElement>(`#${id}`)!.onchange=()=>safe(()=>commit(movePlacement(project(),item.id,{xMm:Number(panel.querySelector<HTMLInputElement>('#placement-x')!.value)*10,yMm:Number(panel.querySelector<HTMLInputElement>('#placement-y')!.value)*10})));
 }else{
  const bounds=selectionBounds(p,selection)!;const left=bounds.xMm,top=bounds.yMm,width=bounds.widthMm,height=bounds.heightMm;
  panel.innerHTML=`<section class="property-section"><h3>${items.every(v=>v.groupId&&v.groupId===items[0].groupId)?'组合 · ':''}已选 ${items.length} 个素材</h3><div class="group-indicator">${items.slice(0,4).map(v=>`<img src="${imageUrl(p.assets.find(a=>a.id===v.assetId)?.dataUrl)}" alt="">`).join('')}</div><div class="dimension-row">${numberField('group-width','整组宽度',cm(width),locked)}${numberField('group-height','整组高度',cm(height),locked)}</div><div class="ratio-label">${icon('lock')}一起移动，等比缩放</div><div class="dimension-row">${numberField('group-x','距左边',cm(left),locked)}${numberField('group-y','距上边',cm(top),locked)}</div><div class="group-scale">${numberField('group-scale','缩放比例',100,locked,'%')}${btn('group-scale','应用','','outline small',locked?'disabled':'')}</div><div class="group-scale rotation-control">${numberField('group-rotation','整组转动',0,locked,'°')}${btn('group-rotate','应用','','outline small',locked?'disabled':'' )}</div><p class="rotation-help"><span class="rotation-live" id="rotation-live">拖上方圆点旋转</span> · Shift 按 15° 吸附</p>${selectionActions(locked)}<p class="helper">${locked?'选中组包含锁定素材，先解锁再移动或缩放。':'拖动任一选中素材可一起移动。拖动选框四角可整组缩放。'}</p></section>`;for(const [id,current] of [['group-width',width],['group-height',height]] as const)panel.querySelector<HTMLInputElement>(`#${id}`)!.onchange=e=>safe(()=>commit(scalePlacements(project(),selection,Number((e.target as HTMLInputElement).value)*10/current)));for(const id of ['group-x','group-y'])panel.querySelector<HTMLInputElement>(`#${id}`)!.onchange=()=>safe(()=>commit(movePlacements(project(),selection,{xMm:Number(panel.querySelector<HTMLInputElement>('#group-x')!.value)*10-left,yMm:Number(panel.querySelector<HTMLInputElement>('#group-y')!.value)*10-top})));
 }
 if(issues.length)panel.insertAdjacentHTML('beforeend',`<section class="property-section"><h3>留意摆放范围</h3><ul class="issue-list">${issues.slice(0,3).map(v=>`<li>${esc(v.message)}</li>`).join('')}</ul>${issues.length>3?`<p class="helper">还有 ${issues.length-3} 项。</p>`:''}</section>`);bindActions(panel);
}
function showCanvasMenu(x:number,y:number){const hidden=project().placements.some(v=>v.hidden),hasHome=project().placements.some(v=>v.home&&!v.locked&&v.role!=='replacement');showMenu([['select-all','全选（Ctrl+A）','check'],...(APP_VARIANT==='handcopy'&&hasHome?[['return-all-home','全部放回原位','undo'] as [string,string,string]]:[]),['fit','完整显示画布','fit'],...(hidden?[['show-hidden','显示全部隐藏素材','eye'] as [string,string,string]]:[])],x,y,true)}
function selectionActions(locked:boolean){const items=selected(),grouped=items.length>1&&items.every(v=>v.groupId&&v.groupId===items[0].groupId);return `<div class="property-actions">${items.length>1?btn(grouped?'ungroup':'group',grouped?'取消组合':'组合（Ctrl+G）',grouped?'ungroup':'group','outline small',(locked?'disabled ':'')+'data-testid="selection-group" style="grid-column:1/-1"'):''}${btn('duplicate','复制','duplicate','outline small')}${btn('delete','删除','trash','outline small',locked?'disabled':'')}${btn('toggle-lock',locked?'解锁':'锁定',locked?'unlock':'lock','outline small')}${btn('selection-more','更多','more','outline small','data-testid="selection-more"')}</div>`}
function selectPlacement(id:string|null,extend=false){
 const item=id?project().placements.find(v=>v.id===id):undefined;
 // 正在单独调整某组时：点同组的另一件，仍只选那一件；点组外或空白处，就退出单独调整。
 if(item&&isolatedGroup&&item.groupId===isolatedGroup&&!extend){selection=[item.id];renderProperties();syncLayerSelection();canvas?.update(project(),selection);return}
 if(isolatedGroup&&(!item||item.groupId!==isolatedGroup))setIsolation(null);
 if(!id)selection=[];else{const ids=expandGroupSelection(project(),[id]);selection=extend?(ids.every(v=>selection.includes(v))?selection.filter(v=>!ids.includes(v)):[...new Set([...selection,...ids])]):ids;}renderProperties();syncLayerSelection();canvas?.update(project(),selection)}
/** 双击组里的一件（或在图层面板点组员）：只调整这一件，其他素材变淡。Esc 或点空白处回到整组。 */
function isolate(id:string){const item=project().placements.find(v=>v.id===id);if(!item?.groupId){selectPlacement(id);return}
 setIsolation(item.groupId);selection=[id];renderProperties();syncLayerSelection();canvas?.update(project(),selection);
 if(!isolationHintShown){isolationHintShown=true;toast('正在单独调整组里的一件，其他素材先变淡。按 Esc 或点空白处，回到整组。')}}
function addAsset(assetId:string,point?:PointMm){const next=addPlacement(project(),assetId,point);selection=[next.placements.at(-1)!.id];commit(next)}
function commit(next:Project){history=commitHistory(history!,next);refreshEditor();queueAutosave()}
function undo(){history=undoHistory(history!);refreshEditor();queueAutosave()}
function redo(){history=redoHistory(history!);refreshEditor();queueAutosave()}
function referenceOverlayControls(){if(APP_VARIANT!=='handcopy')return '';return `<div class="reference-overlay-controls"><label class="reference-overlay-toggle"><input type="checkbox" data-reference-overlay ${referenceOverlayVisible?'checked':''}>叠在画布上</label><label class="reference-opacity-label">透明度 <span data-reference-opacity-value>${Math.round(referenceOpacity*100)}%</span><input type="range" min="0" max="100" step="1" value="${Math.round(referenceOpacity*100)}" data-reference-opacity aria-label="效果图透明度"></label></div>`}
function syncReferenceOverlay(){if(APP_VARIANT!=='handcopy')return;const ref=project().referenceImage;canvas?.setReferenceOverlay(ref?.dataUrl,!!ref&&referenceOverlayVisible,referenceOpacity)}
function bindReferenceOverlayControls(root:ParentNode){const toggle=root.querySelector<HTMLInputElement>('[data-reference-overlay]'),slider=root.querySelector<HTMLInputElement>('[data-reference-opacity]'),value=root.querySelector<HTMLElement>('[data-reference-opacity-value]');if(toggle)toggle.onchange=()=>{referenceOverlayVisible=toggle.checked;syncReferenceOverlay()};if(slider)slider.oninput=()=>{referenceOpacity=Number(slider.value)/100;if(value)value.textContent=slider.value+'%';syncReferenceOverlay()}}
function renderReference(){
 const area=document.getElementById('work-area');if(!area)return;
 app.querySelectorAll<HTMLButtonElement>('[data-action="reference-toggle"]').forEach(button=>{const label=button.querySelector('span');if(label)label.textContent=referenceVisible?'收起效果图':'看效果图';button.setAttribute('aria-expanded',String(referenceVisible))});
 const ref=project().referenceImage,existing=area.querySelector<HTMLElement>('.reference-pane');
 if(!referenceVisible){existing?.remove();area.querySelector('.reference-splitter')?.remove();return}
 if(existing&&existing.dataset.reference===(ref?.id||'empty')&&existing.dataset.side===referenceSide)return;
 existing?.remove();area.querySelector('.reference-splitter')?.remove();
 const pane=document.createElement('aside');pane.className=`reference-pane ${referenceSide}`;pane.dataset.reference=ref?.id||'empty';pane.dataset.side=referenceSide;pane.dataset.testid='reference-pane';pane.style.setProperty('--reference-width',`${referenceWidth}px`);
 pane.innerHTML=`<div class="reference-head"><strong>效果图</strong>${smallIcon('reference-toggle','收起效果图','close')}</div><div class="file-drop-zone reference-drop-zone ${ref?'has-image':''}" data-drop-zone="reference" data-testid="reference-drop-zone" aria-label="单张参考图片投放框">${ref?`<div class="reference-image-wrap"><img src="${imageUrl(ref.dataUrl)}" alt="${esc(ref.name)}" draggable="false"></div><span class="reference-drop-hint">拖一张新图进来，可以替换</span>`:`<div class="reference-empty-icon">${icon('reference')}</div><strong>把效果图拖到这里</strong><p>一边看效果图，一边摆。<br>效果图只用来对照，不会打印。</p>${btn('reference-pick','选择效果图','image','outline','data-testid="reference-choose"')}`}</div>${ref?`<div class="reference-bottom"><div class="reference-name" title="${esc(ref.name)}">${esc(ref.name)}</div>${btn('reference-pick','替换图片','image','outline small')}</div>${referenceOverlayControls()}`:''}`;
 const splitter=document.createElement('div');splitter.className='reference-splitter';splitter.setAttribute('role','separator');splitter.setAttribute('aria-label','调整效果图宽度');
 if(referenceSide==='left'){area.prepend(splitter);area.prepend(pane)}else area.append(splitter,pane);
 splitter.onpointerdown=e=>{const start=e.clientX,width=pane.getBoundingClientRect().width;splitter.setPointerCapture(e.pointerId);const move=(ev:PointerEvent)=>{referenceWidth=Math.max(160,Math.min(area.clientWidth*.38,area.clientWidth-300,width+(ev.clientX-start)*(referenceSide==='left'?1:-1)));pane.style.setProperty('--reference-width',`${referenceWidth}px`)};const end=()=>{splitter.removeEventListener('pointermove',move);splitter.removeEventListener('pointerup',end);splitter.removeEventListener('pointercancel',end)};splitter.addEventListener('pointermove',move);splitter.addEventListener('pointerup',end);splitter.addEventListener('pointercancel',end)};
 bindReferenceOverlayControls(pane);bindActions(pane);bindFileDropZones(pane);syncReferenceOverlay();
}
function closeMenu(){document.querySelector('.text-menu')?.remove()}
function showMenu(items:Array<[string,string,string]|null>,x:number,y:number,context=false){closeMenu();const menu=document.createElement('div');menu.className=`text-menu ${context?'context-menu':''}`;menu.innerHTML=items.map(v=>v?`<button data-action="${v[0]}"${v[0]==='export'?' data-testid="export-png"':''}${v[0]==='open'?' data-testid="open-project"':''}>${icon(v[2])}<span>${v[1]}${v[0]==='export'?'<small class="menu-hint">只能看效果，不能按尺寸打印</small>':''}</span></button>`:'<div class="menu-divider"></div>').join('');document.body.append(menu);const rect=menu.getBoundingClientRect();menu.style.left=`${Math.max(8,Math.min(x,innerWidth-rect.width-8))}px`;menu.style.top=`${Math.max(8,Math.min(y,innerHeight-rect.height-8))}px`;menu.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(b=>b.onclick=()=>{closeMenu();void runAction(b.dataset.action!)})}
function showContextMenu(x:number,y:number){const items=selected(),locked=items.some(v=>v.locked),grouped=items.some(v=>v.groupId),background=items.some(v=>v.isBackground),hasHome=items.some(v=>v.home&&!v.locked&&v.role!=='replacement');showMenu([['duplicate','复制','duplicate'],['delete','删除','trash'],...(APP_VARIANT==='handcopy'&&hasHome?[null,['return-home','放回原位','undo'] as [string,string,string]]:[]),...(items.length>1?[['group','组合（Ctrl+G）','group'] as [string,string,string]]:[]),...(grouped?[['ungroup','取消组合','ungroup'] as [string,string,string]]:[]),['hide','隐藏（不打印）','eye-off'],['toggle-lock',locked?'解锁选中素材':'锁定选中素材','lock'],[background?'unbackground':'background',background?'取消背景并解锁':'设为背景并锁定','image'],null,['front','移到最上层','front'],['back','移到最下层','back'],['up','上移一层','arrow'],['down','下移一层','arrow'],null,['larger','整体放大 10%','plus'],['smaller','整体缩小 10%','minus'],['rotate-left','向左转 90°','rotate'],['rotate-right','向右转 90°','rotate'],['center','放到正中间','align']],x,y,true)}
function bindActions(root:HTMLElement){root.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(el=>el.onclick=()=>void runAction(el.dataset.action!))}
async function runAction(action:string){try{if(document.querySelector('#works-page[aria-busy="true"]')&&['create','resume','new','global-current','global-new','global-works','open'].includes(action)){toast('正在保存作品操作，请稍候再切换。');return}if(importBusy&&['create','resume','new','global-current','global-new','global-works','open','import-folder','import-files','reference-pick','load-default','print','print-lineart','classroom-preview'].includes(action)){toast(action==='print'?'正在读取素材，请等导入完成后再打开打印分配。':'正在读取素材，请等导入完成后再切换作品。');return}switch(action){
case 'restore-preset':{const choice=await choose('恢复产品原版','当前作品会先保存到我的作品；原版会作为新作品打开。',[['restore','恢复原版','现在这份会先存进「我的作品」'],['cancel','取消','继续编辑']]);if(choice!=='restore')break;if(activeProductId&&window.desktop?.openProduct){await openProductById(activeProductId);break}const preset=await window.desktop?.readPreset();if(APP_VARIANT==='decor'&&preset?.format==='tianxing-handcopy-preset')throw new Error('这是手抄报编辑神器的产品');if(!preset?.content)throw new Error(preset?.error||'本目录没有产品预设');const parsed=parseProject(preset.content);if(!parsed.ok)throw new Error(parsed.errors.join('；'));await verifyImages(parsed.project);queueAutosave();await workSession.flush();workSession.bind();history=createHistory(parsed.project);selection=[];referenceVisible=!!parsed.project.referenceImage;renderEditor();toast('已恢复产品原版，原作品保留在我的作品。');break;}
case 'help-tour':openOnboarding({force:true});break;
case 'create':await createFromSetup();break;
case 'resume':case 'global-current':if(!history&&restorable){await workSession.flush();workSession.bind();history=createHistory(restorable);restorable=null;queueAutosave()}if(history){await workSession.flush();renderEditor()}break;
case 'new':case 'global-new':await workSession.flush();renderSetup();break;
case 'global-works':await workSession.flush();await renderWorks();break;
case 'global-products':await workSession.flush();await renderProducts();break;
case 'open':await openProject();break;
case 'save':await saveProject();break;
case 'export-project':await exportProjectFile();break;
case 'export':await exportPreview();break;


case 'art-line':case 'art-color':{const mode=action==='art-line'?'line':'color';if((project().handcopyArtMode||'color')!==mode){referenceOverlayVisible=false;commit({...project(),handcopyArtMode:mode,updatedAt:new Date().toISOString(),manualPrintLayout:undefined})}break}
case 'board-lock':{const b=placementsForVariant(project()).find(v=>v.role==='bottom'&&!v.hidden);if(b)commit(setPlacementLocked(project(),b.id,!b.locked));break}
case 'print':{
 const original=project(),isHandcopy=APP_VARIANT==='handcopy'&&original.workKind==='newspaper';
 const printable=isHandcopy?await printableHandcopy(handcopyView(original)):original;
 const canStoreLayout=!isHandcopy||(original.handcopyArtMode!=='line'&&printable.assets.length===original.assets.length);
 openPrintPanel({project:printable,canvasSelectionIds:selection,notify:toast,artLabel:isHandcopy?(original.handcopyArtMode==='line'?'线稿':'彩色'):undefined,
 onLayoutChange:canStoreLayout?layout=>commit(setManualPrintLayout(project(),layout)):undefined,onSettingsChange:settings=>commit(setPrintSettings(project(),settings))});break;
}
case 'print-lineart':openPrintPanel({project:project(),lineArt:true,canvasSelectionIds:[],notify:toast,onSettingsChange:settings=>commit(setPrintSettings(project(),settings))});break;
case 'file-menu':{const r=app.querySelector('[data-action="file-menu"]')!.getBoundingClientRect();showMenu([['new','新建空白作品','plus'],['open','打开作品文件','folder'],['export-project','另存为作品文件（备份 / 发给别人）','save'],['rename','改作品名字','board'],null,['export','导出效果图 PNG','download'],null,['save-default','保存为默认版式（做素材包时用）','save'],['export-delivery','导出产品文件夹（做产品时用）','save']],r.right-195,r.bottom+8);break}
case 'import-folder':await importImages(true);break;case 'import-files':await importImages(false);break;
case 'undo':undo();break;case 'redo':redo();break;
case 'zoom-in':canvas?.zoom(1.2);break;case 'zoom-out':canvas?.zoom(1/1.2);break;case 'fit':canvas?.fit();break;case 'grid':canvas?.toggleGrid();break;
case 'variant-lang-zh':case 'variant-lang-en':{const current=activeVariant(project()),lang=action.endsWith('-zh')?'zh':'en',next=project().variants?.find(v=>v.lang===lang&&v.figure===current?.figure);if(next&&next.id!==current?.id){selection=[];commit(setActiveVariant(project(),next.id))}break}
case 'variant-figure-girl':case 'variant-figure-boy':{const current=activeVariant(project()),figure=action.endsWith('-girl')?'girl':'boy',next=project().variants?.find(v=>v.figure===figure&&v.lang===current?.lang);if(next&&next.id!==current?.id){selection=[];commit(setActiveVariant(project(),next.id))}break}
case 'return-home':{const restored=returnPlacementsHome(project(),selection);if(restored!==project())commit(restored);break}
case 'return-all-home':{const choice=await choose('全部放回原位','把有原位记录且未锁定的剪贴件放回最初的位置。可以按撤销恢复。',[['restore','放回原位','执行后可以撤销'],['cancel','取消','保持现在的摆放']]);if(choice==='restore'){selection=[];commit(returnPlacementsHome(project()))}break}
case 'layout':if(project().placements.length&&await choose('自动重排','会把画布上的素材重新排一遍，原来的位置会变。不满意可以按 Ctrl+Z 撤销。',[['go','重新排','位置会变，可以撤销'],['cancel','取消','保持现在的样子']])!=='go')break;autoLayout();break;
case 'duplicate':{const original=project().placements.map(p=>p.id),next=duplicatePlacements(project(),selection);selection=next.placements.filter(p=>!original.includes(p.id)).map(p=>p.id);commit(next);break}
case 'delete':{const lockedIds=new Set(project().placements.filter(v=>v.locked).map(v=>v.id)),ids=selection.filter(id=>!lockedIds.has(id)),kept=selection.length-ids.length;if(!selection.length)break;if(!ids.length){toast('选中的素材已锁定（如背景），不会被删除。需要删除请先解锁。');break}commit(removePlacements(project(),ids));selection=selection.filter(id=>lockedIds.has(id));refreshEditor();toast(`已删除 ${ids.length} 件素材${kept?`；${kept} 件已锁定，未删除`:''}。按 Ctrl+Z 可撤销。`);break}
case 'toggle-lock':commit(setPlacementsLocked(project(),selection,!selected().some(v=>v.locked)));break;
case 'group':setIsolation(null);commit(groupPlacements(project(),selection));if(selection.length>1)toast('已组合：点任意一件就选中整组。双击可以单独调整其中一件；左侧「图层」里能改组名。');break;case 'ungroup':setIsolation(null);commit(ungroupPlacements(project(),selection));break;
case 'select-all':setIsolation(null);selection=selectAllEditable(project());renderProperties();syncLayerSelection();canvas?.update(project(),selection);break;
case 'show-hidden':{const ids=project().placements.filter(v=>v.hidden).map(v=>v.id);commit(setPlacementsHidden(project(),ids,false));toast(`已显示 ${ids.length} 件隐藏的素材。`);break}
case 'hide':{const ids=selection.slice();commit(setPlacementsHidden(project(),ids,true));selection=[];refreshEditor();toast(`已隐藏 ${ids.length} 件：打印时不会打出来。到左侧「图层」点眼睛可以再显示。`);break}
case 'background':commit(setPlacementsBackground(project(),selection,true));break;case 'unbackground':commit(setPlacementsBackground(project(),selection,false));break;
case 'larger':case 'smaller':commit(scalePlacements(project(),selection,action==='larger'?1.1:.9));break;
case 'rotate-left':case 'rotate-right':commit(rotatePlacements(project(),selection,action==='rotate-left'?-90:90));break;
case 'center':{const b=selectionBounds(project(),selection);if(b)commit(movePlacements(project(),selection,{xMm:project().surface.widthMm/2-b.xMm-b.widthMm/2,yMm:project().surface.heightMm/2-b.yMm-b.heightMm/2}));break}
case 'swap-surface':commit(setSurfaceSize(project(),project().surface.heightMm,project().surface.widthMm));canvas?.fit();break;
case 'selection-more':{const r=app.querySelector('[data-action="selection-more"]')!.getBoundingClientRect();showContextMenu(r.left,r.bottom+6);break}
case 'toggle-left':leftOpen=!leftOpen;applyWorkspaceView();break;case 'toggle-right':rightOpen=!rightOpen;applyWorkspaceView();break;
case 'co-create':coCreate=!coCreate;if(coCreate){leftOpen=false;rightOpen=false}else{leftOpen=true;rightOpen=true}applyWorkspaceView();break;
case 'pan':panMode=!panMode;applyWorkspaceView();break;
case 'snap':snapping=!snapping;canvas?.setSnapping(snapping);toast(snapping?'智能对齐已开启':'智能对齐已关闭');break;
case 'snap-grid':gridSnapping=!gridSnapping;canvas?.setGridSnapping(gridSnapping);toast(gridSnapping?'5 mm 网格吸附已开启':'5 mm 网格吸附已关闭');break;
case 'fullscreen':await toggleFullscreen();break;
case 'view-menu':{const r=app.querySelector('[data-action="view-menu"]')!.getBoundingClientRect();showMenu([['fit','完整显示画布','fit'],['snap',`${snapping?'✓ ':''}智能对齐辅助线`,'align'],['snap-grid',`${gridSnapping?'✓ ':''}5 mm 网格吸附`,'grid'],['grid','显示 / 隐藏网格','grid'],null,['toggle-right',`${rightOpen?'收起':'展开'}属性面板`,'panel'],...(window.desktop?.setFullscreen||document.fullscreenEnabled?[['fullscreen','切换全屏','fit'] as [string,string,string]]:[])],r.left,r.bottom+8);break}
case 'front':case 'back':case 'up':case 'down':commit(reorderPlacements(project(),selection,action));break;
case 'group-scale':commit(scalePlacements(project(),selection,Number((document.getElementById('group-scale') as HTMLInputElement).value)/100));break;
case 'group-rotate':commit(rotatePlacements(project(),selection,Number((document.getElementById('group-rotation') as HTMLInputElement).value)));break;
case 'rename':showNameModal();break;
case 'show-surface':activeTool='surface';leftOpen=true;renderToolPanel();applyWorkspaceView();break;
case 'reference-pick':await pickReference();break;
case 'reference-toggle':referenceVisible=!referenceVisible;renderToolPanel();renderReference();break;
case 'reference-remove':referenceOverlayVisible=false;commit(setReferenceImage(project(),null));break;
case 'reference-left':case 'reference-right':referenceSide=action==='reference-left'?'left':'right';referenceVisible=true;renderReference();renderToolPanel();break;
case 'save-default':await saveDefault();break;
case 'export-delivery':await exportDeliveryPreset();break;
case 'load-default':{const lib=project().libraries.find(l=>l.id===project().activeLibraryId);if(!lib?.defaultTemplate){toast('这个素材包还没有默认版式。先布置好，再保存为默认版式。');break}const choice=await choose('载入默认版式','当前作品会换成已保存的默认排布，可以撤销。',[['load','载入默认版式','恢复素材位置和实际尺寸'],['cancel','取消','保留当前作品']]);if(choice==='load'){commit(applyLibraryTemplate(project()));selection=[];canvas?.fit()}break}
}}catch(error){fail(error)}}
async function importImages(directory:boolean){if(importBusy)return;importBusy=true;try{toast('正在读取素材…');if(directory){const picked:ImportedDirectory&{rejected?:Array<{name:string;reason:string}>}=window.desktop?await (window.desktop.pickImageDirectories?.()||window.desktop.pickImageDirectory()):await pickBrowserDirectory();await acceptDirectory(picked,picked.rejected||[])}else{const picked=window.desktop?{images:await window.desktop.pickImages(),rejected:[]}:await pickBrowserImages();acceptImages(picked.images,picked.rejected)}}finally{importBusy=false}}
function reportImport(added:number,rejected:Array<{name:string;reason:string}>){toast(`已导入 ${added} 张素材。${rejected.length?`跳过 ${rejected.length} 张：${rejected.slice(0,3).map(v=>`${v.name}（${v.reason}）`).join('；')}${rejected.length>3?'等':''}`:'点击或拖到画布上开始布置。'}`)}
function acceptImages(images:ImportedImage[],failures:Array<{name:string;reason:string}>=[]){if(!images.length&&!failures.length)return;const result=importAssets(project(),images);activeTool='assets';commit(result.project);reportImport(result.addedAssetIds.length,[...failures,...result.rejected])}
async function acceptDirectory(directory:ImportedDirectory,failures:Array<{name:string;reason:string}>=[]){
if(directory.productIds?.length){if(directory.productIds.length===1)await openProductById(directory.productIds[0]);else{toast(`找到 ${directory.productIds.length} 个产品，已加入「产品」列表。`);await workSession.flush();await renderProducts()}return}
if(directory.templateError)throw new Error(`默认版式无法读取：${directory.templateError}。当前作品已保留。`);
if(!directory.images.length&&!directory.templateContent){if(failures.length)reportImport(0,failures);else toast('这个文件夹里没有可导入的 PNG / JPG 图片。');return}
let template:Project|undefined;if(directory.templateContent){const parsed=parseProject(directory.templateContent);if(!parsed.ok)throw new Error(`默认版式无法载入：${parsed.errors.join('；')}。当前作品已保留。`);await verifyImages(parsed.project);template=parsed.project}
let choice='keep';if(template||project().assets.length||project().placements.length)choice=await choose(`导入“${directory.libraryName||'新素材包'}”`,template?'这个文件夹带有默认版式，选择如何开始。':'选择素材包后，当前画布如何处理？',[[template?'template':'replace',template?'载入默认版式':'新建空白作品',template?'恢复模板的作品尺寸、素材位置和参考图':'清空当前画布，使用新素材包开始'],['keep','保留当前作品，只加素材','画布上的素材和实际尺寸保持原样'],['cancel','取消','暂不导入这个文件夹']]);
if(choice==='cancel')return;if(choice==='template'&&template){await beginSeparateWork(applyTemplateProject(project(),template));selection=[];activeTool='assets';refreshEditor();canvas?.fit();toast('默认版式已载入，可以继续调整。');return}
const images=directory.images.length?directory.images:(template?.assets.map(a=>({id:a.id,name:a.name,relativePath:a.relativePath||a.name,mime:a.mime,dataUrl:a.dataUrl,pixelWidth:a.pixelWidth,pixelHeight:a.pixelHeight}))||[]);const result=importLibrary(project(),images,directory.libraryName||'新素材包',choice==='replace'?'replace':'keep');selection=choice==='replace'?[]:selection;activeTool='assets';assetQuery='';if(choice==='replace')await beginSeparateWork(result.project);else commit(result.project);reportImport(result.addedAssetIds.length,[...failures,...result.rejected]);
}
async function changeLibrary(id:string){if(importBusy){toast('正在读取素材，请等导入完成后再切换素材包。');renderToolPanel();return}if(id===project().activeLibraryId)return;const lib=project().libraries.find(l=>l.id===id);if(!lib)return;const choice=await choose(`切换到“${lib.name}”`,'选择素材包后，当前画布如何处理？',[[lib.defaultTemplate?'template':'replace',lib.defaultTemplate?'载入默认版式':'新建空白作品',lib.defaultTemplate?'恢复这个素材包保存的排版':'清空当前画布，开始新的布置'],['keep','保留当前作品','只切换左侧素材包'],['cancel','取消','继续使用当前素材包']]);if(choice==='cancel'){renderToolPanel();return}if(choice==='template'){await beginSeparateWork(applyLibraryTemplate(switchLibrary(project(),id,'keep'),id));selection=[]}else{const next=switchLibrary(project(),id,choice==='replace'?'replace':'keep');if(choice==='replace'){await beginSeparateWork(next);selection=[]}else commit(next)}assetQuery='';refreshEditor()}
async function saveDefault(){if(!project().assets.length){toast('先加入素材，再保存默认版式。');return}let next=project();if(next.activeLibraryId)next=saveLibraryTemplate(next);const content=serializeProject(next);if(window.desktop){const saved=await window.desktop.saveDefaultTemplate({content});if(!saved)return;commit(next);toast('默认版式已保存到所选文件夹，下次整包导入即可载入。')}else{downloadFile('默认版式.decor.json',content,'application/json');commit(next);toast('默认版式已下载。请把它放到对应素材文件夹，再次导入即可恢复。')}}
async function exportDeliveryPreset(){if(!project().assets.length){toast('先加入素材，再导出产品文件夹。');return}if(!window.desktop)return;const saved=await window.desktop.exportDeliveryPreset({content:serializeProject(project())});if(saved)toast('产品文件夹已导出。放进程序旁边的「产品」文件夹，就能在「产品」页打开。')}
function autoLayout(){let next=project();if(!next.placements.length)for(const asset of visibleAssets())next=addPlacement(next,asset.id);if(!next.placements.length){toast('先导入一些素材，再试一键排版。');return}const result=proposeAutoLayout(next);if(result.ok){commit(result.project);canvas?.fit();toast(result.message)}else toast(`${result.message}${result.unplacedIds.length?`（涉及 ${result.unplacedIds.length} 件素材）`:''} 原来的摆法没有动。`)}
async function pickReference(){importBusy=true;try{const images=window.desktop?await window.desktop.pickImages():(await pickBrowserImages()).images;if(!images.length)return;await loadImage(images[0].dataUrl);referenceVisible=true;commit(setReferenceImage(project(),images[0]));if(images.length>1)toast('已使用第一张图片作为参考图。')}finally{importBusy=false}}
async function exportProjectFile(){if(!history)return;const p=project(),content=serializeProject(p);if(window.desktop){const result=await window.desktop.saveProject({name:p.name,content});if(!result)return;toast('作品文件已导出，图片和摆法都在里面。')}else{downloadFile(`${p.name}.decor.json`,content,'application/json');toast('作品文件已下载，图片和摆法都在里面。')}}
async function verifyImages(p:Project){for(const asset of [...p.assets,...(p.referenceImage?[p.referenceImage]:[])]){try{await loadImage(asset.dataUrl)}catch{throw new Error(`图片“${asset.name}”打不开，现在的作品没有动。`)}}}
async function openProject(){importBusy=true;try{const result=window.desktop?await window.desktop.openProject():null,content=window.desktop?result?.content:await pickBrowserProject();if(!content)return;const parsed=parseProject(content);if(!parsed.ok)throw new Error(`打不开这个作品文件：${parsed.errors.join('；')}`);await verifyImages(parsed.project);await workSession.flush();workSession.bind();history=createHistory(parsed.project);selection=[];restorable=null;assetQuery='';referenceVisible=!!parsed.project.referenceImage;activeTool='assets';renderEditor();queueAutosave();toast(parsed.warnings.length?`作品已打开。${parsed.warnings.join('；')}`:'作品已打开，图片和尺寸都在。')}finally{importBusy=false}}
async function exportPreview(){const p=project();toast('正在导出效果图…');const dataUrl=await renderProjectPng(APP_VARIANT==='handcopy'?handcopyView(p):p),name=`${p.name}_摆放预览`;if(window.desktop){const saved=await window.desktop.exportPng({name,dataUrl});if(!saved)return}else downloadPng(`${name}.png`,dataUrl);toast('效果图 PNG 已导出，只能看效果。要按真实大小打印，请点「打印」。')}
function queueAutosave(){if(history)workSession.schedule(project())}
async function saveProject(){if(!history)return;queueAutosave();await workSession.flush();toast('已保存到本机，可在“我的作品”继续编辑。')}
function choose(title:string,description:string,options:Array<[string,string,string]>):Promise<string>{return new Promise(resolve=>{const overlay=document.createElement('div');overlay.className='modal-backdrop';overlay.innerHTML=`<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}"><h2>${esc(title)}</h2><p>${esc(description)}</p><div class="choice-list">${options.map(([id,label,sub])=>`<button class="choice-button" data-choice="${id}"><strong>${esc(label)}</strong><span>${esc(sub)}</span></button>`).join('')}</div></div>`;const finish=(id:string)=>{overlay.remove();document.removeEventListener('keydown',escape);resolve(id)},escape=(e:KeyboardEvent)=>{if(e.key==='Escape')finish('cancel')};overlay.querySelectorAll<HTMLButtonElement>('[data-choice]').forEach(b=>b.onclick=()=>finish(b.dataset.choice!));overlay.onclick=e=>{if(e.target===overlay)finish('cancel')};document.body.append(overlay);document.addEventListener('keydown',escape);overlay.querySelector<HTMLButtonElement>('button')?.focus()})}
function showNameModal(){const overlay=document.createElement('div');overlay.className='modal-backdrop';overlay.innerHTML=`<div class="modal" role="dialog" aria-modal="true" aria-labelledby="rename-title"><h2 id="rename-title">作品名字</h2><p>起个好认的名字，下次在「我的作品」里一眼就能找到。</p><input id="project-name-input" aria-label="作品名字" maxlength="80" value="${esc(project().name)}" style="width:100%"><div class="modal-actions">${btn('cancel-name','取消','','outline')}${btn('confirm-name','确定','check','primary')}</div></div>`;document.body.append(overlay);const input=overlay.querySelector<HTMLInputElement>('input')!;input.focus();input.select();overlay.querySelector('[data-action="cancel-name"]')!.addEventListener('click',()=>overlay.remove());const confirm=()=>{try{commit(renameProject(project(),input.value));overlay.remove()}catch(e){fail(e)}};overlay.querySelector('[data-action="confirm-name"]')!.addEventListener('click',confirm);input.onkeydown=e=>{if(e.key==='Enter')confirm();if(e.key==='Escape')overlay.remove()};overlay.onclick=e=>{if(e.target===overlay)overlay.remove()}}
document.addEventListener('pointerdown',event=>{if(!(event.target as Element).closest('.text-menu,[data-action="file-menu"]'))closeMenu()});
document.addEventListener('keydown',event=>{
if(mode!=='editor'||!history||document.querySelector('.modal-backdrop,.print-overlay,.tour-root,.cp-overlay,.room-home:not([hidden])'))return;const target=event.target as HTMLElement;if(['INPUT','TEXTAREA','SELECT','BUTTON'].includes(target.tagName)||target.isContentEditable)return;
const command=event.ctrlKey||event.metaKey,key=event.key.toLowerCase();
if(command&&key==='s'){event.preventDefault();void runAction('save')}
else if(command&&key==='z'){event.preventDefault();event.shiftKey?redo():undo()}
else if(command&&key==='y'){event.preventDefault();redo()}
else if(command&&key==='g'){event.preventDefault();void runAction(event.shiftKey?'ungroup':'group')}
else if(command&&key==='d'){event.preventDefault();void runAction('duplicate')}
else if(command&&key==='a'){event.preventDefault();selection=selectAllEditable(project());renderProperties();canvas?.update(project(),selection)}
else if(event.key==='Delete'||event.key==='Backspace'){event.preventDefault();void runAction('delete')}
else if(event.key==='Escape'){if(coCreate){coCreate=false;leftOpen=true;rightOpen=true;applyWorkspaceView()}else if(isolatedGroup){const g=isolatedGroup;setIsolation(null);selection=project().placements.filter(v=>v.groupId===g).map(v=>v.id);renderProperties();syncLayerSelection();canvas?.update(project(),selection)}else{closeMenu();selectPlacement(null)}}
else if(selection.length&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){event.preventDefault();const step=event.shiftKey?10:1;safe(()=>commit(movePlacements(project(),selection,{xMm:event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0,yMm:event.key==='ArrowUp'?-step:event.key==='ArrowDown'?step:0})))}
});
function isExternalFileDrag(event:DragEvent){return !!event.dataTransfer?.types.includes('Files')&&!event.dataTransfer.types.includes('application/x-decor-asset')}
function clearDropHighlights(){document.querySelectorAll('.file-drop-zone.drop-active').forEach(el=>el.classList.remove('drop-active'))}
function canReceiveFiles(){return mode==='editor'&&!importBusy&&!document.querySelector('.modal-backdrop,.print-overlay,.tour-root,.cp-overlay')}
function bindFileDropZones(root:HTMLElement){
 root.querySelectorAll<HTMLElement>('[data-drop-zone]').forEach(zone=>{
  zone.ondragover=event=>{if(!isExternalFileDrag(event))return;event.preventDefault();event.stopPropagation();clearDropHighlights();if(event.dataTransfer)event.dataTransfer.dropEffect=canReceiveFiles()?'copy':'none';if(canReceiveFiles())zone.classList.add('drop-active')};
  zone.ondragleave=event=>{if(!(event.relatedTarget instanceof Node)||!zone.contains(event.relatedTarget))zone.classList.remove('drop-active')};
  zone.ondrop=event=>{if(!isExternalFileDrag(event))return;event.preventDefault();event.stopPropagation();clearDropHighlights();if(!canReceiveFiles()){if(importBusy)toast('正在读取图片，请稍候再导入。');return}const kind=zone.dataset.dropZone;importBusy=true;const pending=importDroppedDataTransfer(event.dataTransfer!,kind==='reference'?{singleImage:true}:undefined);toast(kind==='reference'?'正在读取参考图…':'正在读取拖入的素材…');void pending.then(async result=>{
   if(kind==='reference'){
    if(result.unsupportedDirectory||result.images.length!==1){toast(result.failures.map(v=>v.reason).join('；')||'参考栏只接收一张 PNG / JPG 图片，请把素材文件夹放入左侧投放框。');return}
    await loadImage(result.images[0].dataUrl);referenceVisible=true;commit(setReferenceImage(project(),result.images[0]));toast('参考图已更新，不会加入素材或打印。');return;
   }
   if(result.unsupportedDirectory){toast('当前浏览器无法读取这个文件夹，请使用“导入文件夹”。');return}
   if(result.libraryName||result.templateContent)await acceptDirectory({images:result.images,libraryName:result.libraryName||'拖入的素材',templateContent:result.templateContent,templateError:result.templateError},result.failures);else if(result.images.length||result.failures.length)acceptImages(result.images,result.failures);else toast('没有找到可导入的 PNG / JPG 图片。');
  }).catch(fail).finally(()=>{importBusy=false})};
 });
}
// Outside the two explicit drop zones, block browser navigation without reading files.
document.addEventListener('dragover',event=>{if(!isExternalFileDrag(event))return;event.preventDefault();clearDropHighlights();if(event.dataTransfer)event.dataTransfer.dropEffect='none'});
document.addEventListener('drop',event=>{if(!isExternalFileDrag(event))return;event.preventDefault();clearDropHighlights();if(mode==='editor'&&!document.querySelector('.modal-backdrop,.print-overlay,.tour-root,.cp-overlay'))toast('图片请拖到左边的素材框里；效果图拖到右边的效果图框里。')});
document.addEventListener('dragend',clearDropHighlights);

let tourCreatedWorkId: string | null = null;

async function goSetupForTour(): Promise<void> {
  if (mode === 'setup') return;
  await workSession.flush();
  renderSetup();
}

async function goWorksForTour(): Promise<void> {
  await workSession.flush();
  await renderWorks();
}

async function ensureEditorForTour(): Promise<void> {
  leftOpen = true;
  rightOpen = true;
  coCreate = false;
  activeTool = 'assets';
  if (mode === 'editor' && history) {
    renderToolPanel();
    applyWorkspaceView();
    refreshEditor();
    return;
  }
  if (history) {
    await workSession.flush();
    renderEditor();
    applyWorkspaceView();
    return;
  }
  await workSession.flush();
  workSession.bind();
  const demo = createProject(SURFACE_PRESETS[0]!, '新手引导演示（可删）');
  history = createHistory(demo);
  restorable = null;
  selection = [];
  assetQuery = '';
  referenceVisible = true;
  referenceSide = 'right';
  saveState = '已保存到本机';
  renderEditor();
  queueAutosave();
  await workSession.flush();
  tourCreatedWorkId = workSession.currentId ?? null;
}

async function cleanupTourArtifacts(): Promise<void> {
  if (!tourCreatedWorkId) return;
  const id = tourCreatedWorkId;
  tourCreatedWorkId = null;
  try {
    await workSession.flush();
    let empty = false;
    if (workSession.currentId === id && history) {
      empty = history.present.assets.length === 0 && history.present.placements.length === 0;
      if (empty) {
        workSession.bind();
        history = null;
        selection = [];
      }
    } else {
      try {
        const opened = await library.open(id);
        empty = opened.project.assets.length === 0 && opened.project.placements.length === 0;
      } catch {
        empty = false;
      }
    }
    if (empty) await library.trash(id);
    if (!history && mode === 'editor') renderSetup();
  } catch {
    /* tour cleanup is best-effort */
  }
}

setOnboardingHost({
  getMode: () => mode,
  goSetup: goSetupForTour,
  goWorks: goWorksForTour,
  ensureEditor: ensureEditorForTour,
  cleanupTourArtifacts,
  showTool: tool => { if (mode !== 'editor') return; activeTool = tool; renderToolPanel(); updateRail(); },
  hasArrangedWork: () => !!history && project().placements.length > 0,
});

if(APP_VARIANT==='handcopy'&&window.desktop){app.textContent='正在打开手抄报…'}else renderSetup();
void (async()=>{try{const preset=await window.desktop?.readPreset();if(APP_VARIANT==='decor'&&preset?.format==='tianxing-handcopy-preset')throw new Error('这是手抄报编辑神器的产品');if(preset?.error)throw new Error(preset.error);if(preset?.content){const parsed=parseProject(preset.content);if(!parsed.ok)throw new Error('预设无效：'+parsed.errors.join('；'));await verifyImages(parsed.project);hasDeliveryPreset=true;builtinPreset=true;workSession.bind();history=createHistory(initialProduct(parsed.project));referenceVisible=APP_VARIANT!=='handcopy'&&!!parsed.project.referenceImage;renderEditor();void libraryReady.then(()=>library.list()).then(list=>toast(list.length?`已打开产品原版。你之前保存的 ${list.length} 份作品在左侧「我的作品」里，可接着改。`:'已打开摆好的原版。放心改：原版不会被改坏。')).catch(()=>toast('已打开摆好的原版。放心改：原版不会被改坏。'))}else{const found=window.desktop?.listProducts?await window.desktop.listProducts().catch(()=>[]):[];const local=found.filter(p=>p.location==='program'&&p.status==='ok');if(local.length===1){await openProductById(local[0].id,true)}else if(local.length>1){workSession.bind();history=createHistory(createBlankProject());referenceVisible=false;await renderProducts();toast(`找到 ${local.length} 个产品，点一个打开。`)}else{workSession.bind();history=createHistory(createBlankProject());referenceVisible=false;renderEditor();if(found.some(p=>p.status==='ok'))toast('点左侧「产品」可以打开以前用过的产品。')}}}catch(error){workSession.bind();history=createHistory(createBlankProject());referenceVisible=false;renderEditor();alert(error instanceof Error?error.message:'预设读取失败，已打开空白工作台。')}startupDone=true;autoTour()})();
libraryReady=library.migrateLegacy(()=>window.desktop?window.desktop.loadAutosave():loadBrowserAutosave()).then(entry=>{if(entry&&!history&&mode==='setup')toast('上次草稿已保留在“我的作品”，可随时继续。')}).catch(fail);
if(window.desktop?.setCloseGuard){void window.desktop.setCloseGuard(true);window.desktop.onCloseRequested(()=>{void workSession.flush().then(()=>window.desktop!.closeWindow()).catch(fail)})}
window.addEventListener('beforeunload',event=>{if(workSession.dirty&&!window.desktop){event.preventDefault();event.returnValue=''}});



