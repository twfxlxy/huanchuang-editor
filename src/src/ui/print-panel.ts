import type { PrintPlan, PrintSettings, Project } from '../core/contracts';
import { DEFAULT_PRINT_SETTINGS, PAPER_PRESETS, PRINT_FOOTER_MM, TILE_OVERLAP_MM, planPrint, validatePrintSettings } from '../core/printing';
import { createManualPrintHistory, movePrintItem, addPrintPage, deleteEmptyPrintPage, commitPrintLayout, undoPrintLayout, redoPrintLayout, resetPrintLayout, isPrintLayoutCompatible, isSavedPrintLayoutCurrent, validateManualPrintLayout, toPrintPlan } from '../core/manual-print';
import type { ManualPrintLayout } from '../core/contracts';
import { savePrintPdf, tileName } from '../printing/pdf-export';
import { activeVariant, placementsForVariant, projectForLineArt, visiblePlacementsForVariant } from '../core/variants.ts';
import { APP_VARIANT } from '../config/app-variant.ts';
import './print-panel.css';

interface PrintPanelOptions {
  project: Project;
  lineArt?: boolean;
  artLabel?: string;
  /** Optional selection shortcut; opening the panel still selects every instance. */
  canvasSelectionIds?: string[];
  onSettingsChange?: (settings: PrintSettings) => void;
  onLayoutChange?: (layout: ManualPrintLayout | null) => void;
  onClose?: () => void;
  notify?: (message: string) => void;
}
const cm = (mm: number) => (mm / 10).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const item = document.createElement(tag); item.className = className; item.textContent = text; return item;
}
function button(text: string, action: () => void, className = 'btn outline'): HTMLButtonElement {
  const item = element('button', className, text); item.type = 'button'; item.addEventListener('click', action); return item;
}

export function openPrintPanel(options: PrintPanelOptions): void {
  const { project: sourceProject, lineArt = false, canvasSelectionIds = [], onSettingsChange, onLayoutChange, onClose, notify } = options;
  const project = lineArt ? projectForLineArt(sourceProject) : sourceProject;
  document.querySelector('.print-overlay')?.remove();
  // 1.1.0: background layers (e.g. a blackboard colour) are for the screen; leave them unticked unless the user ticks them.
  // 1.3.0: hidden layers are never ticked by default (and dropped from an old saved selection) — 隐藏 = 不打印.
  const activePlacements=placementsForVariant(project),baseVisible=visiblePlacementsForVariant(project),replacementOptions=APP_VARIANT==='handcopy'&&!lineArt&&(!project.variants?.length||activeVariant(project)?.lang==='zh')?project.placements.filter(item=>item.role==='replacement'):[], hiddenIds = new Set(activePlacements.filter(item => item.hidden).map(item => item.id));
  let visible:typeof baseVisible=[...baseVisible];
  const defaultSelection = visible.some(item => item.fullPage || !item.isBackground) ? visible.filter(item => item.fullPage || !item.isBackground) : visible;
  const visibleIds=new Set(visible.map(item=>item.id));
  const selected = new Set((project.manualPrintLayout?.selectedPlacementIds || defaultSelection.map(item => item.id)).filter(id => visibleIds.has(id)));
  let settings = { ...DEFAULT_PRINT_SETTINGS, ...project.printSettings };
  let shrink = !!project.manualPrintLayout?.adjustments.length, currentPlan: PrintPlan | null = null, busy = false, previewRevision = 0;
  let layoutHistory: ReturnType<typeof createManualPrintHistory> | null = null;
  let chosenItem: string | null = null, contextMenu: HTMLElement | null = null, confirmationOpen = false;
  const imageCache = new Map<string, Promise<HTMLImageElement>>();
  type DragState = {pointerId:number;instanceId:string;origin:HTMLElement;ghost:HTMLElement;offsetX:number;offsetY:number;widthMm:number;heightMm:number;targetPageId?:string;xMm:number;yMm:number;moved:boolean;startX:number;startY:number};
  let dragState: DragState | null = null;
  const overlay = element('div', 'print-overlay');
  const panel = element('section', 'print-panel'); panel.role = 'dialog'; panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', '打印');
  overlay.append(panel); document.body.append(overlay);
  const close = () => { if (busy) return; cancelDrag(); closeContext(); previewRevision++; overlay.remove(); document.removeEventListener('keydown', escape); onClose?.(); };
  const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation();if(confirmationOpen)return;if(dragState){cancelDrag();return}if(contextMenu){closeContext();return}close(); }else if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'&&!['INPUT','SELECT','TEXTAREA'].includes((event.target as HTMLElement)?.tagName)){event.preventDefault();event.shiftKey?redoLayout():undoLayout();} };
  document.addEventListener('keydown', escape);
  const header = element('header', 'print-header');
  const heading = element('div'); heading.append(element('h2', '', lineArt?'打印线稿':options.artLabel?'打印'+options.artLabel:'打印'), element('p', 'muted', `作品 ${cm(project.surface.widthMm)} × ${cm(project.surface.heightMm)} cm · 按真实大小打印，纸放不下的会自动切块`));
  header.append(heading, button('关闭', close)); panel.append(header);
  if (hiddenIds.size) { const note = element('p', 'print-hidden-note', `有 ${hiddenIds.size} 件隐藏的素材，这次没有打印。需要的话，在左边列表里勾上，或回到「图层」点眼睛显示。`); note.dataset.testid = 'print-hidden-note'; panel.append(note); }
  if (visible.some(item => item.isBackground && !selected.has(item.id))) { const note = element('p', 'print-hidden-note', '背景（比如黑板底色）默认不打印，只在屏幕上看效果用。需要的话，在左边勾上。'); note.dataset.testid = 'print-background-note'; panel.append(note); }
  const content = element('div', 'print-content'); panel.append(content);
  const left = element('aside', 'print-options'), right = element('main', 'print-preview'); content.append(left, right);
  const paperLabel = element('label', '', '打印用纸'); const paperSelect = element('select'); paperSelect.dataset.testid = 'print-paper';
  for (const preset of PAPER_PRESETS) { const option = element('option', '', `${preset.label} · ${preset.widthMm} × ${preset.heightMm} mm`); option.value = preset.id; paperSelect.append(option); }
  const customOption = element('option', '', '自定义尺寸'); customOption.value = 'custom'; paperSelect.append(customOption);
  paperSelect.value = PAPER_PRESETS.some(paper => paper.id === settings.paperId) ? settings.paperId : 'custom'; paperLabel.append(paperSelect); left.append(paperLabel);
  // 1.0.1: oversized items default to 100% blocks; shrinking stays an explicit per-print choice.
  const oversizeBox = element('fieldset', 'print-oversize'); oversizeBox.append(element('legend', '', '纸张放不下的大件'));
  const oversizeOption = (value: 'split' | 'shrink', title: string, hint: string) => { const row = element('label', 'print-radio'); const input = element('input'); input.type = 'radio'; input.name = 'print-oversize'; input.value = value; input.dataset.testid = `print-oversize-${value}`; const text = element('span'); text.append(element('strong', '', title), element('small', '', hint)); row.append(input, text); oversizeBox.append(row); input.addEventListener('change', () => { if (input.checked) void requestChange(settings, new Set(selected), value === 'shrink'); }); return input; };
  const splitRadio = oversizeOption('split', '切成几块拼起来（推荐）', `保持真实大小，切成几张纸，相邻重叠 ${TILE_OVERLAP_MM} mm，印好编号和拼接线`);
  const shrinkRadio = oversizeOption('shrink', '缩小打在一张纸上', '只是这次打印缩小，作品本身不变');
  left.append(oversizeBox);
  const sizeRow = element('div', 'print-field-row');
  function numberField(label: string, value: number, id: string): HTMLInputElement {
    const holder = element('label', '', label); const input = element('input'); input.type = 'number'; input.min = '0'; input.step = '1'; input.value = String(value); input.dataset.testid = id; holder.append(input); sizeRow.append(holder); return input;
  }
  const width = numberField('纸宽 mm', settings.widthMm, 'print-width');
  const height = numberField('纸高 mm', settings.heightMm, 'print-height'); left.append(sizeRow);
  sizeRow.style.display = paperSelect.value === 'custom' ? 'grid' : 'none';
  const moreSettings = element('details', 'print-more-settings'); moreSettings.append(element('summary', '', '更多打印设置')); left.append(moreSettings);
  const marginRow = element('div', 'print-field-row');
  const marginLabel = element('label', '', '页边距 mm'), gapLabel = element('label', '', '素材间距 mm');
  const margin = element('input'), gap = element('input');
  for (const input of [margin, gap]) { input.type = 'number'; input.min = '0'; input.step = '1'; }
  margin.value = String(settings.marginMm); gap.value = String(settings.gapMm); margin.dataset.testid = 'print-margin'; gap.dataset.testid = 'print-gap'; marginLabel.append(margin); gapLabel.append(gap); marginRow.append(marginLabel, gapLabel); moreSettings.append(marginRow);
  const rotationLabel = element('label', 'print-check'); const rotation = element('input'); rotation.type = 'checkbox'; rotation.checked = settings.allowRotation; rotationLabel.append(rotation, document.createTextNode('允许排纸时旋转 90°')); moreSettings.append(rotationLabel);
  moreSettings.append(element('p', 'print-help', '排纸方向可与画布角度不同，裁下后按作品预览拼回。底部另留 10 mm 校准区。'));
  left.append(element('p', 'print-help', '素材多了会自动加页，全部保持实际尺寸。'));
  const selectionHeader = element('div', 'print-selection-header'); selectionHeader.append(element('h3', '', '选择要打印的素材'));
  const all = button('全选', () => setAll(true), 'btn small'), none = button('清空', () => setAll(false), 'btn small'); selectionHeader.append(all, none); left.append(selectionHeader);
  if(replacementOptions.length){const label=element('label','print-check print-replacement-check');const input=element('input');input.type='checkbox';input.checked=false;input.dataset.testid='print-replacements';label.append(input,document.createTextNode('同时打印替换卡'));left.append(label);input.addEventListener('change',()=>{const previousVisible=visible,next=new Set(selected);visible=input.checked?[...baseVisible,...replacementOptions]:[...baseVisible];if(input.checked)for(const item of replacementOptions)next.add(item.id);else for(const item of replacementOptions)next.delete(item.id);renderSelectionList(next);void requestChange(settings,next,shrink).then(applied=>{if(!applied){visible=previousVisible;renderSelectionList();syncControls()}})})}
  const selectionTools=element('div','print-selection-tools'),selectionCount=element('span','print-selected-count');selectionCount.dataset.testid='print-selection-count';selectionTools.append(selectionCount);
  if(canvasSelectionIds.length){const useCanvas=button('只选画布选中项',()=>{const ids=new Set(canvasSelectionIds);for(const input of checkboxes)input.checked=ids.has(input.value);void requestChange(settings,new Set(checkboxes.filter(i=>i.checked).map(i=>i.value)),false);},'btn small');useCanvas.dataset.testid='print-use-canvas-selection';selectionTools.append(useCanvas);}
  left.append(selectionTools,element('p','print-help print-selection-tip','点缩略图勾选或取消；鼠标停在上面，能看名字和尺寸。'));
  const list = element('div', 'print-selection-list'); left.append(list);
  const checkboxes: HTMLInputElement[] = [];
  function renderSelectionList(selectionState:Set<string>=selected){checkboxes.length=0;list.replaceChildren();for (const [index, placement] of visible.entries()) {
    const asset = project.assets.find(item => item.id === placement.assetId); if (!asset) continue;
    const row = element('label', 'print-selection-item');
    row.title=`${index+1}. ${asset.name}\n实际尺寸 ${cm(placement.widthMm)} × ${cm(placement.heightMm)} cm${placement.groupId?'\n属于固定组合，按此单件打印':''}${placement.isBackground?'\n背景素材':''}`;
    const checked = element('input'); checked.type = 'checkbox'; checked.checked = selectionState.has(placement.id); checked.value = placement.id; checked.dataset.testid = `print-select-${placement.id}`; checkboxes.push(checked);
    checked.addEventListener('change', () => { const next=new Set(selected);checked.checked?next.add(placement.id):next.delete(placement.id);void requestChange(settings,next,false); });
    const image = element('img'); image.alt = asset.name; image.draggable=false;
    const thumb=element('div','print-thumb');thumb.append(image);
    if(placement.crop){image.onload=()=>{const crop=placement.crop!;const canvas=element('canvas');canvas.width=160;canvas.height=120;const ctx=canvas.getContext('2d');if(!ctx)return;const w=crop.width*image.naturalWidth,h=crop.height*image.naturalHeight,s=Math.min(160/w,120/h);ctx.drawImage(image,crop.x*image.naturalWidth,crop.y*image.naturalHeight,w,h,(160-w*s)/2,(120-h*s)/2,w*s,h*s);thumb.replaceChildren(canvas);};}
    image.src=asset.dataUrl;
    const description = element('span'); description.append(element('strong', '', `${index + 1}. ${asset.name}`), element('small', '', `${cm(placement.widthMm)} × ${cm(placement.heightMm)} cm`));
    const badge=element('em','print-split-badge');badge.dataset.splitFor=placement.id;badge.hidden=true;
    row.append(checked, thumb, badge, description); list.append(row);
  }
  if (!checkboxes.length) list.append(element('p', 'print-help', '先将素材放进作品画布，再进入打印。参考图片不会参与打印。'));syncControls(selectionState)}
  renderSelectionList();
  const toolbar=element('div','print-layout-toolbar'),status=element('div','print-status'),warnings=element('div','print-warnings'),pages=element('div','print-pages');
  const undoButton=button('撤销',undoLayout,'btn outline small'),redoButton=button('重做',redoLayout,'btn outline small');undoButton.dataset.testid='print-layout-undo';redoButton.dataset.testid='print-layout-redo';
  const addPageButton=button('加空白纸',()=>{if(layoutHistory)commitLayout(addPrintPage(layoutHistory.present));},'btn outline small');addPageButton.dataset.testid='print-add-page';
  const resetButton=button('恢复自动排纸',()=>{void confirmReset();},'btn outline small');resetButton.dataset.testid='print-reset-layout';
  const stickyStatus=element('span','print-sticky-status');stickyStatus.dataset.testid='print-sticky-status';stickyStatus.setAttribute('role','status');
  toolbar.append(undoButton,redoButton,addPageButton,resetButton,stickyStatus);
  const guidance=element('p','print-layout-guidance','纸上的素材可以拖动换位置；想省纸，就把小件拖到同一张纸上。');
  const splitSummary=element('div','print-split-host');right.append(toolbar,status,guidance,warnings,splitSummary,pages);
  const livePosition=element('div','print-drag-position');livePosition.setAttribute('role','status');livePosition.dataset.testid='print-drag-position';overlay.append(livePosition);
  overlay.addEventListener('dragstart',event=>event.preventDefault());
  overlay.addEventListener('pointerdown',event=>{if(!(event.target as Element).closest('.print-context-menu,.print-piece-more,.print-page-more'))closeContext()});
  const footer = element('footer', 'print-footer');
  footer.append(element('p', '', '打印时在打印机设置里选「实际大小 / 100%」，不要选「适合页面」。打出来先量一下页脚的 5 厘米校准线。'));
  const exportButton = button('生成打印 PDF', () => { void exportPdf(); }, 'btn primary'); exportButton.dataset.testid = 'print-export'; footer.append(exportButton); panel.append(footer);

  function setAll(value: boolean) { void requestChange(settings,new Set(value?checkboxes.map(input=>input.value):[]),false); }
  function syncControls(selectionState:Set<string>=selected){paperSelect.value=PAPER_PRESETS.some(p=>p.id===settings.paperId)?settings.paperId:'custom';width.value=String(settings.widthMm);height.value=String(settings.heightMm);margin.value=String(settings.marginMm);gap.value=String(settings.gapMm);rotation.checked=settings.allowRotation;sizeRow.style.display=paperSelect.value==='custom'?'grid':'none';splitRadio.checked=!shrink;shrinkRadio.checked=shrink;for(const input of checkboxes)input.checked=selectionState.has(input.value);const replacementToggle=panel.querySelector<HTMLInputElement>('[data-testid="print-replacements"]');if(replacementToggle)replacementToggle.checked=visible.length>baseVisible.length;selectionCount.textContent=`已选 ${selectionState.size} / ${checkboxes.length} 件${selectionState.size<checkboxes.length?` · 未选 ${checkboxes.length-selectionState.size} 件`:''}`;}
  function readSettings(){const preset=PAPER_PRESETS.find(item=>item.id===paperSelect.value);void requestChange({paperId:preset?.id||'custom',paperLabel:preset?.label||'自定义',widthMm:Number(width.value),heightMm:Number(height.value),marginMm:Number(margin.value),gapMm:Number(gap.value),allowRotation:rotation.checked},new Set(selected),false);}
  paperSelect.addEventListener('change',()=>{const paper=PAPER_PRESETS.find(item=>item.id===paperSelect.value);if(paper){width.value=String(paper.widthMm);height.value=String(paper.heightMm)}readSettings()});
  for(const input of [width,height])input.addEventListener('change',()=>{paperSelect.value='custom';readSettings()});
  for(const input of [margin,gap,rotation])input.addEventListener('change',readSettings);
  async function ask(title:string,message:string,confirmText:string):Promise<boolean>{if(confirmationOpen)return false;confirmationOpen=true;const shade=element('div','print-confirm');const box=element('div','print-confirm-box');box.setAttribute('role','alertdialog');box.append(element('h3','',title),element('p','',message));const actions=element('div','print-confirm-actions');box.append(actions);shade.append(box);overlay.append(shade);return new Promise(resolve=>{const finish=(yes:boolean)=>{shade.remove();confirmationOpen=false;resolve(yes)};actions.append(button('取消更改',()=>finish(false),'btn outline'),button(confirmText,()=>finish(true),'btn primary'));actions.querySelector<HTMLButtonElement>('button')?.focus();});}
  async function requestChange(nextSettings:PrintSettings,nextSelected:Set<string>,nextShrink:boolean):Promise<boolean>{
    if(busy||confirmationOpen){syncControls();return false}cancelDrag();closeContext();
    const result=planPrint(project,{settings:nextSettings,selectedPlacementIds:[...nextSelected],shrinkOversized:nextShrink,splitOversized:true});
    const keep=!!(result.ok&&layoutHistory&&isPrintLayoutCompatible(layoutHistory.present,result.plan));
    if(layoutHistory?.present.manual&&!keep){const accepted=await ask('重新自动排纸？','更改用纸、边距或打印素材后，需要重新自动排纸。已手动调整的位置将被替换，作品里的素材尺寸不变。','重新排纸并应用');if(!accepted){syncControls();return false}}
    settings={...nextSettings};selected.clear();for(const id of nextSelected)selected.add(id);shrink=nextShrink;syncControls();
    if(!keep)onLayoutChange?.(null);
    if(!validatePrintSettings(settings))onSettingsChange?.({...settings});
    if(result.ok){if(!keep)layoutHistory=createManualPrintHistory(result.plan);renderLayout()}
    else{layoutHistory=null;currentPlan=null;renderFailure(result)}return true;
  }
  function renderFailure(result:Extract<ReturnType<typeof planPrint>,{ok:false}>){previewRevision++;pages.replaceChildren();warnings.replaceChildren();splitSummary.replaceChildren();list.querySelectorAll<HTMLElement>('[data-split-for]').forEach(b=>b.hidden=true);exportButton.disabled=true;status.textContent=result.message;stickyStatus.textContent='尚未完成排纸';stickyStatus.classList.remove('has-overlap');undoButton.disabled=redoButton.disabled=addPageButton.disabled=resetButton.disabled=true;
    if(result.reason==='oversized'){warnings.append(element('p','','以下素材单张放不进当前纸张。更换纸张可保留原尺寸；只对本次打印缩小需要明确选择。'));const values=element('ul');for(const item of result.oversized)values.append(element('li','',`${item.name}：原 ${cm(item.originalWidthMm)} × ${cm(item.originalHeightMm)} cm → 打印 ${cm(item.widthMm)} × ${cm(item.heightMm)} cm（${(item.scale*100).toFixed(1)}%）`));warnings.append(values,button('更换纸张，保持原尺寸',()=>{paperSelect.scrollIntoView({block:'nearest'});paperSelect.focus()}),button('仅本次打印：缩小超大素材',()=>{void requestChange(settings,new Set(selected),true)}),button('取消本次打印',close,'btn small'));}
  }
  function commitLayout(next:ManualPrintLayout){if(!layoutHistory||busy)return;layoutHistory=commitPrintLayout(layoutHistory,next);onLayoutChange?.(layoutHistory.present.manual?layoutHistory.present:null);renderLayout()}
  function undoLayout(){if(!layoutHistory||busy||confirmationOpen)return;cancelDrag();layoutHistory=undoPrintLayout(layoutHistory);onLayoutChange?.(layoutHistory.present.manual?layoutHistory.present:null);renderLayout()}
  function redoLayout(){if(!layoutHistory||busy||confirmationOpen)return;cancelDrag();layoutHistory=redoPrintLayout(layoutHistory);onLayoutChange?.(layoutHistory.present.manual?layoutHistory.present:null);renderLayout()}
  async function confirmReset(){if(busy||!layoutHistory?.present.manual)return;if(await ask('恢复自动排纸？','将按当前纸张和素材重新排纸。恢复后仍可在本次窗口中撤销。','恢复自动排纸')){layoutHistory=resetPrintLayout(layoutHistory);onLayoutChange?.(null);renderLayout()}}
  function renderLayout(){
    if(!layoutHistory)return;cancelDrag();closeContext();const layout=layoutHistory.present,revision=++previewRevision;pages.replaceChildren();warnings.replaceChildren();
    const validation=validateManualPrintLayout(layout,project);try{currentPlan=validation.valid?toPrintPlan(layout,project):null}catch{currentPlan=null}exportButton.disabled=!currentPlan||busy;
    undoButton.disabled=!layoutHistory.past.length;redoButton.disabled=!layoutHistory.future.length;resetButton.disabled=!layout.manual;addPageButton.disabled=busy;
    const splitCount=new Set(layout.pages.flatMap(p=>p.items).filter(i=>i.tile).map(i=>i.placementId)).size;stickyStatus.textContent=`${layout.manual?'手动排纸':'自动排纸'} · 共 ${layout.pages.length} 页${splitCount?` · ${splitCount} 件已分块`:''}${validation.warnings.length?` · 有 ${validation.warnings.length} 处外框相交，请检查图案`:''}`;stickyStatus.classList.toggle('has-overlap',!!validation.warnings.length);
    status.textContent=`${layout.manual?'手动排纸':'自动排纸'} · 已选 ${selected.size} 件 · ${layout.pages.length} 页 · ${settings.widthMm} × ${settings.heightMm} mm`;guidance.textContent=layout.pages.length>30&&settings.paperId==='a4'?`一共 ${layout.pages.length} 页，有点多：左上角换成 A3 纸，页数会少很多。纸上的素材可以拖动换位置。`:'纸上的素材可以拖动换位置；想省纸，就把小件拖到同一张纸上。';
    if(validation.errors.length)warnings.append(element('p','',validation.errors.join('；')));
    if(validation.warnings.length)warnings.append(element('p','',`存在外框重叠，图案可能互相遮挡，请检查预览。${validation.warnings.length>1?`共 ${validation.warnings.length} 处。`:''}`));
    if(layout.adjustments.length){warnings.append(element('p','',`仅打印缩放：${layout.adjustments.map(v=>`${v.name} → ${cm(v.widthMm)} × ${cm(v.heightMm)} cm（${(v.scale*100).toFixed(1)}%）`).join('；')}。作品实际尺寸不变。`),button('改为分块拼接（100%）',()=>{void requestChange(settings,new Set(selected),false)},'btn small'));}
    renderSplitSummary(layout);
    for(const sheet of layout.pages){
      const card=element('figure','print-page'),head=element('div','print-page-head');head.append(element('strong','',`第 ${sheet.index+1} 页`));const pageMore=button('•••',()=>{const r=pageMore.getBoundingClientRect();showPageMenu(sheet.pageId,r.right,r.bottom)},'print-page-more');pageMore.dataset.testid=`print-page-more-${sheet.index}`;pageMore.setAttribute('aria-label',`第 ${sheet.index+1} 页更多操作`);head.append(element('span','',`${sheet.items.length} 件`),pageMore);card.append(head);
      const paper=element('div','print-paper');paper.dataset.printPage=sheet.pageId;paper.dataset.testid=`print-page-${sheet.index}`;paper.style.aspectRatio=`${sheet.widthMm}/${sheet.heightMm}`;paper.style.width=`${Math.min(350,470*sheet.widthMm/sheet.heightMm)}px`;paper.oncontextmenu=e=>{e.preventDefault();showPageMenu(sheet.pageId,e.clientX,e.clientY)};
      const safeArea=element('div','print-safe-area');safeArea.style.inset=`${settings.marginMm/sheet.heightMm*100}% ${settings.marginMm/sheet.widthMm*100}% ${(settings.marginMm+PRINT_FOOTER_MM)/sheet.heightMm*100}%`;paper.append(safeArea);
      if(!sheet.items.length)paper.append(element('div','print-empty-page','空白纸 · 把素材拖到这里'));
      const calibration=element('div','print-calibration');calibration.style.left=`${settings.marginMm/sheet.widthMm*100}%`;calibration.style.bottom=`${(settings.marginMm+2)/sheet.heightMm*100}%`;calibration.style.width=`${50/sheet.widthMm*100}%`;if(sheet.widthMm-settings.marginMm*2>=50)paper.append(calibration);
      for(const item of sheet.items){const boundsW=item.rotation===90?item.heightMm:item.widthMm,boundsH=item.rotation===90?item.widthMm:item.heightMm;const piece=element('div',`print-piece${chosenItem===item.instanceId?' selected':''}`);piece.dataset.instanceId=item.instanceId;piece.dataset.printItem=item.instanceId;piece.dataset.testid=`print-piece-${item.instanceId}`;piece.style.left=`${item.xMm/sheet.widthMm*100}%`;piece.style.top=`${item.yMm/sheet.heightMm*100}%`;piece.style.width=`${boundsW/sheet.widthMm*100}%`;piece.style.height=`${boundsH/sheet.heightMm*100}%`;piece.title=`${item.tile?`${tileName(item.tile)} · 共 ${item.tile.count} 块 · `:''}${item.name}
${cm(item.widthMm)} × ${cm(item.heightMm)} cm · 拖动调整纸上位置`;piece.tabIndex=0;piece.setAttribute('role','button');piece.setAttribute('aria-label',`${item.tile?`${tileName(item.tile)}，`:''}${item.name}，第 ${sheet.index+1} 页，拖动排纸`);
        const bitmap=element('canvas');bitmap.draggable=false;piece.append(bitmap);if(item.tile)piece.append(tileOverlay(item));const more=button('•••',()=>{chosenItem=item.instanceId;markSelected();const r=more.getBoundingClientRect();showItemMenu(item.instanceId,r.right,r.bottom)},'print-piece-more');more.dataset.testid=`print-item-more-${item.instanceId}`;more.setAttribute('aria-label','素材更多操作');piece.append(more);piece.onpointerdown=e=>startDrag(e,piece,item.instanceId,boundsW,boundsH);piece.onpointermove=moveDrag;piece.onpointerup=endDrag;piece.onpointercancel=()=>cancelDrag();piece.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();chosenItem=item.instanceId;markSelected();showItemMenu(item.instanceId,e.clientX,e.clientY)};paper.append(piece);
        void paintPiece(bitmap,item,revision).catch(error=>{if(revision===previewRevision){currentPlan=null;exportButton.disabled=true;warnings.append(element('p','',error instanceof Error?error.message:'打印图片无法读取'))}});
      }
      card.append(paper,element('figcaption','',`${sheet.widthMm} × ${sheet.heightMm} mm`));pages.append(card);
    }
  }
  async function paintPiece(canvas:HTMLCanvasElement,item:ManualPrintLayout['pages'][number]['items'][number],revision:number){let promise=imageCache.get(item.assetId);if(!promise){const asset=project.assets.find(a=>a.id===item.assetId);if(!asset)throw Error('素材原图不存在');promise=new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(Error(`“${asset.name}”预览无法读取`));img.src=asset.dataUrl});imageCache.set(item.assetId,promise)}const image=await promise;if(revision!==previewRevision)return;const w=item.rotation===90?item.heightMm:item.widthMm,h=item.rotation===90?item.widthMm:item.heightMm,factor=Math.min(2,800/Math.max(w,h));canvas.width=Math.max(1,Math.round(w*factor));canvas.height=Math.max(1,Math.round(h*factor));const ctx=canvas.getContext('2d');if(!ctx)return;const crop=item.crop||{x:0,y:0,width:1,height:1},t=item.tile,fx=t?t.offsetXMm/t.fullWidthMm:0,fy=t?t.offsetYMm/t.fullHeightMm:0,fw=t?item.widthMm/t.fullWidthMm:1,fh=t?item.heightMm/t.fullHeightMm:1;if(item.rotation===90){ctx.translate(item.heightMm*factor,0);ctx.rotate(Math.PI/2)}ctx.drawImage(image,(crop.x+fx*crop.width)*image.naturalWidth,(crop.y+fy*crop.height)*image.naturalHeight,fw*crop.width*image.naturalWidth,fh*crop.height*image.naturalHeight,0,0,item.widthMm*factor,item.heightMm*factor);}
  /** Preview of the PDF marks: shaded strip that the next block covers, dashed alignment line and block name. */
  function tileOverlay(item:ManualPrintLayout['pages'][number]['items'][number]){const t=item.tile!,o=element('div',`print-tile-overlay${item.rotation===90?' rotated':''}`);const inner=element('div','print-tile-frame');if(item.rotation===90){inner.style.width=`${item.widthMm/item.heightMm*100}%`;inner.style.height=`${item.heightMm/item.widthMm*100}%`}o.append(inner);
    if(t.col<t.cols-1){const strip=element('div','print-tile-strip right');strip.style.width=`${t.overlapMm/item.widthMm*100}%`;inner.append(strip)}
    if(t.row<t.rows-1){const strip=element('div','print-tile-strip bottom');strip.style.height=`${t.overlapMm/item.heightMm*100}%`;inner.append(strip)}
    o.append(element('span','print-tile-badge',tileName(t)));return o}
  function renderSplitSummary(layout:ManualPrintLayout){
    splitSummary.replaceChildren();const split=new Map<string,{name:string;count:number;label:string}>();
    for(const item of layout.pages.flatMap(p=>p.items))if(item.tile)split.set(item.placementId,{name:item.name,count:item.tile.count,label:item.tile.label});
    list.querySelectorAll<HTMLElement>('[data-split-for]').forEach(badge=>{const info=split.get(badge.dataset.splitFor!);badge.hidden=!info;badge.textContent=info?`切 ${info.count} 块`:''});
    if(!split.size)return;
    const box=element('details','print-split-summary');box.dataset.testid='print-split-summary';
    box.append(element('summary','',`${split.size} 件比 ${settings.paperLabel} 纸大，已自动切成小块，印好编号，拼起来就行。点这里看明细`));
    const values=element('ul');for(const info of [...split.values()].sort((a,b)=>a.label.localeCompare(b.label)))values.append(element('li','',`${info.label}「${info.name}」→ 切成 ${info.count} 块（${Array.from({length:info.count},(_,i)=>`${info.label}-${i+1}`).join(' / ')}）`));
    box.append(values,element('p','print-help',`怎么拼：相邻两块有 ${TILE_OVERLAP_MM} mm 重叠，把右边或下边那块盖到灰色虚线处粘好。编号印在被盖住的地方，页脚也写了拼法。`));
    splitSummary.replaceChildren(box);
  }
  function markSelected(){pages.querySelectorAll<HTMLElement>('.print-piece').forEach(el=>el.classList.toggle('selected',el.dataset.instanceId===chosenItem))}
  function closeContext(){contextMenu?.remove();contextMenu=null}
  function menuAt(x:number,y:number){closeContext();contextMenu=element('div','print-context-menu');overlay.append(contextMenu);contextMenu.style.left=`${Math.max(8,Math.min(x,innerWidth-260))}px`;contextMenu.style.top=`${Math.max(8,Math.min(y,innerHeight-220))}px`;return contextMenu}
  function showPageMenu(pageId:string,x:number,y:number){const sheet=layoutHistory?.present.pages.find(p=>p.pageId===pageId);if(!sheet)return;const menu=menuAt(x,y),remove=button('删除这张空白纸',()=>{try{commitLayout(deleteEmptyPrintPage(layoutHistory!.present,pageId))}catch(error){notify?.(error instanceof Error?error.message:'无法删除纸张')}},'print-menu-action');remove.dataset.testid='print-delete-empty-page';remove.disabled=!!sheet.items.length;menu.append(remove);if(sheet.items.length)menu.append(element('p','print-help','这张纸还有素材，请先移到其他纸张。'));}
  function showItemMenu(instanceId:string,x:number,y:number){if(!layoutHistory)return;const menu=menuAt(x,y);menu.append(element('strong','','移到其他纸张'));const select=element('select');select.setAttribute('aria-label','目标纸张');select.dataset.testid='print-move-target';for(const sheet of layoutHistory.present.pages){const option=element('option','',`第 ${sheet.index+1} 页 · ${sheet.items.length} 件`);option.value=sheet.pageId;option.selected=sheet.items.some(v=>v.instanceId===instanceId);select.append(option)}menu.append(select,button('移到这张纸',()=>{const item=layoutHistory!.present.pages.flatMap(p=>p.items).find(v=>v.instanceId===instanceId)!;try{commitLayout(movePrintItem(layoutHistory!.present,instanceId,select.value,{xMm:item.xMm,yMm:item.yMm}))}catch(error){notify?.(error instanceof Error?error.message:'无法移动素材')}},'btn soft'));menu.querySelector<HTMLButtonElement>('.btn')!.dataset.testid='print-move-confirm'}
  function startDrag(event:PointerEvent,piece:HTMLElement,instanceId:string,widthMm:number,heightMm:number){if(busy||confirmationOpen||event.button!==0||(event.target as Element).closest('.print-piece-more'))return;event.preventDefault();event.stopPropagation();closeContext();chosenItem=instanceId;markSelected();const rect=piece.getBoundingClientRect(),ghost=element('div','print-drag-ghost');const source=piece.querySelector('canvas')!,copy=element('canvas');copy.width=source.width;copy.height=source.height;copy.getContext('2d')?.drawImage(source,0,0);ghost.append(copy);ghost.style.width=`${rect.width}px`;ghost.style.height=`${rect.height}px`;ghost.style.left=`${rect.left}px`;ghost.style.top=`${rect.top}px`;ghost.hidden=true;overlay.append(ghost);dragState={pointerId:event.pointerId,instanceId,origin:piece,ghost,offsetX:(event.clientX-rect.left)/rect.width*widthMm,offsetY:(event.clientY-rect.top)/rect.height*heightMm,widthMm,heightMm,xMm:0,yMm:0,moved:false,startX:event.clientX,startY:event.clientY};piece.setPointerCapture(event.pointerId);}
  function moveDrag(event:PointerEvent){const d=dragState;if(!d||d.pointerId!==event.pointerId||!layoutHistory)return;event.preventDefault();if(!d.moved&&Math.hypot(event.clientX-d.startX,event.clientY-d.startY)<4)return;d.moved=true;d.origin.classList.add('dragging');d.ghost.hidden=false;pages.querySelectorAll('.drop-target').forEach(el=>el.classList.remove('drop-target'));const paper=document.elementsFromPoint(event.clientX,event.clientY).map(el=>el.closest<HTMLElement>('.print-paper')).find(Boolean),sheet=paper&&layoutHistory.present.pages.find(p=>p.pageId===paper.dataset.printPage);d.targetPageId=undefined;
    if(paper&&sheet){const r=paper.getBoundingClientRect(),maxX=sheet.widthMm-settings.marginMm-d.widthMm,maxY=sheet.heightMm-settings.marginMm-PRINT_FOOTER_MM-d.heightMm;if(maxX>=settings.marginMm&&maxY>=settings.marginMm){d.xMm=Math.min(maxX,Math.max(settings.marginMm,(event.clientX-r.left)/r.width*sheet.widthMm-d.offsetX));d.yMm=Math.min(maxY,Math.max(settings.marginMm,(event.clientY-r.top)/r.height*sheet.heightMm-d.offsetY));d.targetPageId=sheet.pageId;paper.classList.add('drop-target');d.ghost.style.width=`${d.widthMm/sheet.widthMm*r.width}px`;d.ghost.style.height=`${d.heightMm/sheet.heightMm*r.height}px`;d.ghost.style.left=`${r.left+d.xMm/sheet.widthMm*r.width}px`;d.ghost.style.top=`${r.top+d.yMm/sheet.heightMm*r.height}px`;livePosition.textContent=`第 ${sheet.index+1} 页 · 距左 ${d.xMm.toFixed(1)} mm · 距上 ${d.yMm.toFixed(1)} mm`;}}
    if(!d.targetPageId){d.ghost.style.left=`${event.clientX-d.ghost.offsetWidth/2}px`;d.ghost.style.top=`${event.clientY-d.ghost.offsetHeight/2}px`;livePosition.textContent='拖到纸张内松开，尺寸保持不变'}livePosition.classList.add('show');
  }
  function endDrag(event:PointerEvent){const d=dragState;if(!d||event.pointerId!==d.pointerId)return;const target=d.targetPageId,moved=d.moved,point={xMm:d.xMm,yMm:d.yMm};cancelDrag();if(moved&&target&&layoutHistory){try{commitLayout(movePrintItem(layoutHistory.present,d.instanceId,target,point))}catch(error){notify?.(error instanceof Error?error.message:'移动没有完成，已保留原位置')}}}
  function cancelDrag(){if(dragState){if(dragState.origin.hasPointerCapture(dragState.pointerId))dragState.origin.releasePointerCapture(dragState.pointerId);dragState.origin.classList.remove('dragging');dragState.ghost.remove();dragState=null}livePosition?.classList.remove('show');pages?.querySelectorAll('.drop-target').forEach(el=>el.classList.remove('drop-target'));}
  async function updatePlan(){
    const saved=project.manualPrintLayout;
    if(saved&&!isSavedPrintLayoutCurrent(project,saved)){
      const accepted=await ask('已保存的排纸需要更新','作品的素材、实际尺寸或打印设置已变化。重新自动排纸后才能继续，旧排法不会在未确认时被替换。','重新自动排纸');
      if(!accepted){close();return}
      selected.clear();for(const item of project.placements)selected.add(item.id);shrink=false;onLayoutChange?.(null);
    }
    syncControls();const result=planPrint(project,{selectedPlacementIds:[...selected],settings,shrinkOversized:shrink,splitOversized:true});
    if(!result.ok){renderFailure(result);return}
    layoutHistory=createManualPrintHistory(result.plan,saved&&isSavedPrintLayoutCurrent(project,saved)?saved:undefined);renderLayout();
  }
  async function exportPdf() {
    if (!currentPlan || busy) return;
    busy = true; exportButton.disabled = true; exportButton.textContent = '正在生成…';
    try { const saved = await savePrintPdf(project, currentPlan); notify?.(saved ? '打印 PDF 已保存，请按实际大小 100% 打印并核对校准线。' : '已取消保存打印 PDF。'); }
    catch (error) { const message = error instanceof Error ? error.message : '打印 PDF 生成失败。'; warnings.replaceChildren(element('p', '', message)); notify?.(message); }
    finally { busy = false; exportButton.disabled = !currentPlan; exportButton.textContent = '生成打印 PDF'; }
  }
  void updatePlan().catch(error=>{warnings.replaceChildren(element('p','',error instanceof Error?error.message:'打印布局无法读取'));exportButton.disabled=true});
}
