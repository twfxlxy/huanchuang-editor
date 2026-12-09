import {readClassroomSettings} from './classroom.ts';
import type { Asset, AssetLibrary, DimensionSource, NormalizedCrop, Placement, PrintSettings, Project, ProjectValidationResult, ReferenceImage, Surface, WorkKind } from './contracts.ts';
import { checkGeometry } from './geometry.ts';
import { isSafeIdentifier, MAX_EMBEDDED_IMAGE_CHARACTERS } from './limits.ts';
import { DEFAULT_PRINT_SETTINGS, validatePrintSettings } from './printing.ts';
import { validCrop } from './extensions.ts';
import { normalizeAngle } from './rotation.ts';
import { isSavedPrintLayoutCurrent, readManualPrintLayout } from './manual-print.ts';

type RecordValue = Record<string, unknown>;
const isRecord = (value: unknown): value is RecordValue => typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isPositive = (value: unknown): value is number => isFiniteNumber(value) && value > 0;

export function parseProject(text: string): ProjectValidationResult {
  let raw: unknown;
  try { raw = JSON.parse(text); }
  catch { return { ok: false, errors: ['项目文件不是有效的 JSON，可能已损坏或选择了错误文件'] }; }
  return validateProject(raw);
}

export function serializeProject(project: Project): string {
  const result = validateProject(project);
  if (!result.ok) throw new Error(`无法保存：${result.errors.join('；')}`);
  const saved = result.project;
  // 1.0.1: a manual layout containing split blocks is stored under its own key, so 1.0.0 (which ignores
  // unknown keys) still opens the work instead of rejecting the whole project; it only loses that layout.
  if (saved.manualPrintLayout?.pages.some(page => page.items.some(item => item.tile))) {
    const { manualPrintLayout, ...rest } = saved;
    return JSON.stringify({ ...rest, [TILED_LAYOUT_KEY]: manualPrintLayout });
  }
  return JSON.stringify(saved);
}
const TILED_LAYOUT_KEY = 'manualPrintLayoutTiled';

export function validateProject(raw: unknown): ProjectValidationResult {
  const errors: string[] = [];
  if (!isRecord(raw)) return { ok: false, errors: ['项目内容必须是对象'] };
  if(raw.format==='tianxing-handcopy-preset')return {ok:false,errors:['这是手抄报编辑神器的产品']};
  if(raw.schemaVersion===1){
    const oldAssets=Array.isArray(raw.assets)?raw.assets:[];
    raw={...raw,schemaVersion:2,workKind:'decor',surface:isRecord(raw.surface)?{...raw.surface,overflowMm:0}:raw.surface,
      printSettings:{...DEFAULT_PRINT_SETTINGS},libraries:oldAssets.length?[{id:'legacy-library',name:'原方案素材',assetIds:oldAssets.filter(isRecord).map(a=>a.id)}]:[],
      ...(oldAssets.length?{activeLibraryId:'legacy-library'}:{}),assets:oldAssets.map(a=>isRecord(a)?{...a,libraryId:'legacy-library'}:a)};
  }
  if(!isRecord(raw)||raw.schemaVersion!==2)return {ok:false,errors:['不支持的项目版本，请使用匹配版本的环创模拟器']};
  if (!isSafeIdentifier(raw.id) || !isString(raw.name)) errors.push('项目编号或名称无效');
  if (!isString(raw.createdAt) || !Number.isFinite(Date.parse(raw.createdAt))) errors.push('项目创建时间无效');
  if (!isString(raw.updatedAt) || !Number.isFinite(Date.parse(raw.updatedAt))) errors.push('项目修改时间无效');
  const surface = parseSurface(raw.surface, errors);
  const workKind=parseWorkKind(raw.workKind);
  if(!workKind)errors.push('作品类型无效');
  const printSettings=isRecord(raw.printSettings)?raw.printSettings as unknown as PrintSettings:undefined;
  if(!printSettings||validatePrintSettings(printSettings))errors.push('打印纸张设置无效');
  const assets: Asset[] = [];
  const placements: Placement[] = [];
  const assetIds = new Set<string>();
  const placementIds = new Set<string>();
  if (!Array.isArray(raw.assets)) errors.push('素材列表缺失');
  else if (raw.assets.reduce((total: number, asset: unknown) => total + (isRecord(asset) && typeof asset.dataUrl === 'string' ? asset.dataUrl.length : 0), isRecord(raw.referenceImage)&&typeof raw.referenceImage.dataUrl==='string'?raw.referenceImage.dataUrl.length:0) > MAX_EMBEDDED_IMAGE_CHARACTERS) {
    errors.push('方案内嵌图片超过 220 MB 保存容量，请分成多个方案');
  } else raw.assets.forEach((value: unknown, index: number) => {
    const asset = parseAsset(value, index, errors);
    if (asset) {
      if (assetIds.has(asset.id)) errors.push(`素材编号重复：${asset.id}`);
      assetIds.add(asset.id);
      assets.push(asset);
    }
  });
  if (!Array.isArray(raw.placements)) errors.push('排布列表缺失');
  else raw.placements.forEach((value: unknown, index: number) => {
    const placement = parsePlacement(value, index, errors);
    if (placement) {
      if (placementIds.has(placement.id)) errors.push(`实例编号重复：${placement.id}`);
      placementIds.add(placement.id);
      if (!assetIds.has(placement.assetId)) errors.push(`实例 ${placement.id} 引用了不存在的素材`);
      placements.push(placement);
    }
  });
  const referenceImage=raw.referenceImage===undefined?undefined:parseReference(raw.referenceImage,errors);
  const libraries=parseLibraries(raw.libraries,assetIds,errors);
  if(raw.activeLibraryId!==undefined&&(!isSafeIdentifier(raw.activeLibraryId)||!libraries.some(l=>l.id===raw.activeLibraryId)))errors.push('活动素材包不存在');
  for(const asset of assets)if(asset.libraryId&&!libraries.some(l=>l.id===asset.libraryId&&l.assetIds.includes(asset.id)))errors.push(`素材「${asset.name}」的素材包引用无效`);
  for(const asset of assets)if(asset.lineArtAssetId&&!assetIds.has(asset.lineArtAssetId))errors.push(`素材「${asset.name}」的线稿素材引用不存在`);
  const variants=parseHandcopyVariants(raw.variants,errors);
  const activeVariant=raw.activeVariant===undefined?variants?.[0]?.id:raw.activeVariant;
  if(activeVariant!==undefined&&(!isSafeIdentifier(activeVariant)||!variants?.some(variant=>variant.id===activeVariant)))errors.push('当前手抄报版本无效');
  if (errors.length || !surface || !workKind || !printSettings) return { ok: false, errors };
  const project: Project = {
    schemaVersion: 2, id: raw.id as string, name: raw.name as string, surface, assets, placements,workKind,
    printSettings:{paperId:printSettings.paperId,paperLabel:printSettings.paperLabel,widthMm:printSettings.widthMm,heightMm:printSettings.heightMm,marginMm:printSettings.marginMm,gapMm:printSettings.gapMm,allowRotation:printSettings.allowRotation},
    libraries,...(referenceImage?{referenceImage}:{}),...(typeof raw.activeLibraryId==='string'?{activeLibraryId:raw.activeLibraryId}:{}),
    ...(variants?{variants,activeVariant:activeVariant as string}:{}),
    ...(raw.handcopyArtMode === 'line' && workKind === 'newspaper' ? {handcopyArtMode: 'line' as const} : {}),
    createdAt: raw.createdAt as string, updatedAt: raw.updatedAt as string,
  };
  if(isRecord(raw.groupNames)){const used=new Set(project.placements.map(p=>p.groupId).filter(Boolean));const names:Record<string,string>={};for(const [key,value] of Object.entries(raw.groupNames))if(used.has(key)&&typeof value==='string'&&value.trim())names[key]=value.trim().slice(0,40);if(Object.keys(names).length)project.groupNames=names;}
  if(raw.classroomZoneId!==undefined){if(typeof raw.classroomZoneId!=='string'||! /^[a-z][a-z0-9-]{0,40}$/.test(raw.classroomZoneId))return {ok:false,errors:['教室区域关联无效']};project.classroomZoneId=raw.classroomZoneId;}
  if(raw.classroomPreview!==undefined){try{project.classroomPreview=readClassroomSettings(raw.classroomPreview)}catch(error){return {ok:false,errors:[`教室预览设置无效：${error instanceof Error?error.message:String(error)}`]}}}
  const savedLayout=raw.manualPrintLayout!==undefined?raw.manualPrintLayout:raw[TILED_LAYOUT_KEY];
  if(savedLayout!==undefined){
    try{project.manualPrintLayout=readManualPrintLayout(savedLayout)}
    catch(error){return {ok:false,errors:[`手动打印布局无效：${error instanceof Error?error.message:String(error)}`]}}
  }
  for(const library of libraries)if(library.defaultTemplate){
    const template=library.defaultTemplate;
    const problems=checkGeometry({...project,surface:template.surface,placements:template.placements}).filter(i=>i.code!=='outside-surface');
    if(problems.length)return {ok:false,errors:[`默认版式「${template.name}」含无效素材尺寸或裁剪比例`]};
  }
  const issues = checkGeometry(project);
  const hardIssues = issues.filter((issue) => issue.code !== 'outside-surface');
  if (hardIssues.length) return { ok: false, errors: hardIssues.map((issue) => issue.message) };
  return { ok: true, project, warnings: [...issues.map((issue) => issue.message),...(project.manualPrintLayout&&!isSavedPrintLayoutCurrent(project)?['保存的手动排纸与当前素材实际尺寸或打印设置不一致；旧布局已保留，打印前需明确重新排纸']:[])] };
}

function parseSurface(raw: unknown, errors: string[]): Surface | undefined {
  if (!isRecord(raw)) { errors.push('墙面信息缺失'); return; }
  const source = parseSource(raw.dimensionSource);
  if (!isSafeIdentifier(raw.id) || !isString(raw.spaceKey) || !isString(raw.functionKey)
    || !isPositive(raw.widthMm) || !isPositive(raw.heightMm) || !isFiniteNumber(raw.overflowMm)||raw.overflowMm<0 || !source) {
    errors.push('墙面尺寸、分类或尺寸来源无效'); return;
  }
  return { id: raw.id, spaceKey: raw.spaceKey, functionKey: raw.functionKey,
    ...(typeof raw.presetKey === 'string' ? { presetKey: raw.presetKey } : {}),
    widthMm: raw.widthMm, heightMm: raw.heightMm, overflowMm:raw.overflowMm, dimensionSource: source };
}

function parseSource(raw: unknown): DimensionSource | undefined {
  if (!isRecord(raw) || !['reference', 'user-input', 'measured'].includes(String(raw.kind)) || !isString(raw.label)) return;
  return { kind: raw.kind as DimensionSource['kind'], label: raw.label,
    ...(typeof raw.sourceUrl === 'string' ? { sourceUrl: raw.sourceUrl } : {}) };
}

function parseAsset(raw: unknown, index: number, errors: string[]): Asset | undefined {
  const label = `第 ${index + 1} 项素材`;
  if (!isRecord(raw)) { errors.push(`${label}格式无效`); return; }
  const source = parseSource(raw.dimensionSource);
  if (!isSafeIdentifier(raw.id) || !isString(raw.name) || !isPositive(raw.pixelWidth) || !isPositive(raw.pixelHeight)
    || !Number.isInteger(raw.pixelWidth) || !Number.isInteger(raw.pixelHeight)
    || !isPositive(raw.suggestedWidthMm) || raw.sizeBasis !== 'full-image' || !source
    || (raw.lineArtAssetId!==undefined&&!isSafeIdentifier(raw.lineArtAssetId))
    || (raw.lineArtPpi!==undefined&&(!isPositive(raw.lineArtPpi)||raw.lineArtPpi<36||raw.lineArtPpi>2400))
    || (raw.mime !== 'image/png' && raw.mime !== 'image/jpeg') || typeof raw.dataUrl !== 'string') {
    errors.push(`${label}的编号、图片尺寸或来源无效`); return;
  }
  if (!validImageContent(raw.dataUrl, raw.mime, raw.pixelWidth, raw.pixelHeight)) {
    errors.push(`${label}「${raw.name}」的嵌入图片缺失、损坏或与尺寸不符`); return;
  }
  return { id: raw.id, name: raw.name,
    ...(typeof raw.relativePath === 'string' ? { relativePath: raw.relativePath } : {}),
    mime: raw.mime, dataUrl: raw.dataUrl, pixelWidth: raw.pixelWidth, pixelHeight: raw.pixelHeight,
    sizeBasis: 'full-image', suggestedWidthMm: raw.suggestedWidthMm, dimensionSource: source,
    ...(typeof raw.libraryId==='string'?{libraryId:raw.libraryId}:{}),
    ...(typeof raw.lineArtAssetId==='string'?{lineArtAssetId:raw.lineArtAssetId}:{}),
    ...(typeof raw.lineArtPpi==='number'?{lineArtPpi:raw.lineArtPpi}:{}) };
}

function parsePlacement(raw: unknown, index: number, errors: string[]): Placement | undefined {
  const label = `第 ${index + 1} 个排布对象`;
  if (!isRecord(raw)) { errors.push(`${label}格式无效`); return; }
  const source = parseSource(raw.dimensionSource);
  const crop=raw.crop===undefined?undefined:parseCrop(raw.crop);
  if(raw.crop!==undefined&&!crop){errors.push(`${label}的裁剪区域无效`);return;}
  if(raw.rotationDeg!==undefined&&!isFiniteNumber(raw.rotationDeg)){errors.push(`${label}的旋转角度无效`);return;}
  if(raw.groupId!==undefined&&!isSafeIdentifier(raw.groupId)){errors.push(`${label}的组合编号无效`);return;}
  if(raw.isBackground!==undefined&&typeof raw.isBackground!=='boolean'){errors.push(`${label}的背景标记无效`);return;}
  if(raw.hidden!==undefined&&typeof raw.hidden!=='boolean'){errors.push(`${label}的隐藏标记无效`);return;}
  if(raw.includeInLineArt!==undefined&&typeof raw.includeInLineArt!=='boolean'){errors.push(`${label}的线稿加印标记无效`);return;}
  const roles=['bottom','middle','card','span','replacement'];
  if(raw.role!==undefined&&!roles.includes(String(raw.role))){errors.push(`${label}的角色无效`);return;}
  if(raw.fullPage!==undefined&&typeof raw.fullPage!=='boolean'){errors.push(`${label}的整页标记无效`);return;}
  if(raw.fullPage===true&&raw.role!=='bottom'){errors.push(`${label}只有底纸可以标为整页`);return;}
  let variant: Placement['variant'];
  if(raw.variant!==undefined){
    if(!isRecord(raw.variant)||!['zh','en','both'].includes(String(raw.variant.lang))||!['girl','boy','none'].includes(String(raw.variant.figure))){errors.push(`${label}的版本条件无效`);return;}
    variant={lang:raw.variant.lang as NonNullable<Placement['variant']>['lang'],figure:raw.variant.figure as NonNullable<Placement['variant']>['figure']};
  }
  let home: Placement['home'];
  if(raw.home!==undefined){if(!isRecord(raw.home)||!isFiniteNumber(raw.home.xMm)||!isFiniteNumber(raw.home.yMm)){errors.push(`${label}的原位坐标无效`);return;}home={xMm:raw.home.xMm,yMm:raw.home.yMm};}
  let marks: Placement['marks'];
  if(raw.marks!==undefined){if(!Array.isArray(raw.marks)||raw.marks.some(mark=>!['fold','raise'].includes(String(mark)))||new Set(raw.marks).size!==raw.marks.length){errors.push(`${label}的折/立标记无效`);return;}marks=raw.marks as Placement['marks'];}
  if(raw.replacementTarget!==undefined&&!isSafeIdentifier(raw.replacementTarget)){errors.push(`${label}的替换目标无效`);return;}
  let replacementHideIds: string[] | undefined;
  if(raw.replacementHideIds!==undefined){if(!Array.isArray(raw.replacementHideIds)||raw.replacementHideIds.some(id=>!isSafeIdentifier(id))){errors.push(`${label}的替换覆盖对象无效`);return;}replacementHideIds=raw.replacementHideIds as string[];}
  let overlayTargetMm: Placement['overlayTargetMm'];
  if(raw.overlayTargetMm!==undefined){const target=raw.overlayTargetMm;if(!isRecord(target)||!isFiniteNumber(target.xMm)||!isFiniteNumber(target.yMm)||!isPositive(target.widthMm)||!isPositive(target.heightMm)){errors.push(`${label}的替换覆盖区域无效`);return;}overlayTargetMm={xMm:target.xMm,yMm:target.yMm,widthMm:target.widthMm,heightMm:target.heightMm};}
  const layerLabel=typeof raw.label==='string'&&raw.label.trim()?raw.label.trim().slice(0,60):undefined;
  if (!isSafeIdentifier(raw.id) || !isSafeIdentifier(raw.assetId) || !isFiniteNumber(raw.xMm) || !isFiniteNumber(raw.yMm)
    || !isPositive(raw.widthMm) || !isPositive(raw.heightMm) || !isFiniteNumber(raw.zIndex) || !Number.isInteger(raw.zIndex)
    || typeof raw.locked !== 'boolean' || raw.aspectLocked !== true || !source) {
    errors.push(`${label}的位置、尺寸、比例锁或来源无效`); return;
  }
  return { id: raw.id, assetId: raw.assetId, xMm: raw.xMm, yMm: raw.yMm,
    widthMm: raw.widthMm, heightMm: raw.heightMm, zIndex: raw.zIndex, locked: raw.locked,
    aspectLocked: true, dimensionSource: source,...(crop?{crop}:{}),
    ...(raw.rotationDeg===undefined?{}:{rotationDeg:normalizeAngle(raw.rotationDeg as number)}),
    ...(raw.groupId===undefined?{}:{groupId:raw.groupId as string}),...(raw.isBackground===undefined?{}:{isBackground:raw.isBackground as boolean}),
    ...(raw.hidden===true?{hidden:true}:{}),...(raw.includeInLineArt===true?{includeInLineArt:true}:{}),...(layerLabel?{label:layerLabel}:{}),
    ...(raw.role===undefined?{}:{role:raw.role as Placement['role']}),...(variant?{variant}:{}),
    ...(raw.fullPage===true?{fullPage:true}:{}),...(home?{home}:{}),...(marks?{marks}:{}),
    ...(typeof raw.replacementTarget==='string'?{replacementTarget:raw.replacementTarget}:{}),
    ...(replacementHideIds?{replacementHideIds}:{}),...(overlayTargetMm?{overlayTargetMm}:{}), };
}

function parseHandcopyVariants(raw:unknown,errors:string[]):Project['variants']{
  if(raw===undefined)return undefined;
  if(!Array.isArray(raw)||raw.length<1||raw.length>12){errors.push('手抄报版本列表无效');return undefined;}
  const seen=new Set<string>(),result:NonNullable<Project['variants']>=[];
  for(const entry of raw){
    if(!isRecord(entry)||!isSafeIdentifier(entry.id)||!isString(entry.label)||!['zh','en'].includes(String(entry.lang))||!['girl','boy'].includes(String(entry.figure))||seen.has(entry.id)){errors.push('手抄报版本编号、名称、语种或人物无效');continue;}
    seen.add(entry.id);result.push({id:entry.id,label:entry.label,lang:entry.lang as 'zh'|'en',figure:entry.figure as 'girl'|'boy'});
  }
  return result.length?result:undefined;
}

function parseCrop(raw:unknown):NormalizedCrop|undefined{
  if(!isRecord(raw))return;
  const crop={x:raw.x,y:raw.y,width:raw.width,height:raw.height} as NormalizedCrop;
  return validCrop(crop)?crop:undefined;
}
function parseWorkKind(value:unknown):WorkKind|undefined{return typeof value==='string'&&['decor','newspaper','display'].includes(value)?value as WorkKind:undefined}
function parseReference(raw:unknown,errors:string[]):ReferenceImage|undefined{
  if(!isRecord(raw)){errors.push('参考图信息无效');return;}
  const asset=parseAsset({...raw,sizeBasis:'full-image',suggestedWidthMm:1,dimensionSource:{kind:'reference',label:'参考图片'}},0,errors);
  if(!asset)return;
  return {id:asset.id,name:asset.name,mime:asset.mime,dataUrl:asset.dataUrl,pixelWidth:asset.pixelWidth,pixelHeight:asset.pixelHeight};
}
function parseLibraries(raw:unknown,assetIds:Set<string>,errors:string[]):AssetLibrary[]{
  if(!Array.isArray(raw)){errors.push('素材包列表缺失');return [];}
  const result:AssetLibrary[]=[],ids=new Set<string>();
  for(const entry of raw){
    if(!isRecord(entry)||!isSafeIdentifier(entry.id)||!isString(entry.name)||!Array.isArray(entry.assetIds)
      ||entry.assetIds.some(id=>!isSafeIdentifier(id)||!assetIds.has(id))||new Set(entry.assetIds).size!==entry.assetIds.length||ids.has(entry.id)){
      errors.push('素材包编号、名称或素材引用无效');continue;
    }
    ids.add(entry.id);const library:AssetLibrary={id:entry.id,name:entry.name,assetIds:[...entry.assetIds] as string[]};
    if(entry.defaultTemplate!==undefined){
      const t=entry.defaultTemplate;
      if(!isRecord(t)||!isString(t.name)||!parseWorkKind(t.workKind)||!Array.isArray(t.placements)){errors.push('默认版式内容无效');continue;}
      const surface=parseSurface(t.surface,errors),placements:Placement[]=[],placementIds=new Set<string>();
      t.placements.forEach((p:unknown,index:number)=>{const parsed=parsePlacement(p,index,errors);if(parsed){if(!assetIds.has(parsed.assetId)||placementIds.has(parsed.id))errors.push('默认版式引用缺失素材或有重复对象');placementIds.add(parsed.id);placements.push(parsed)}});
      if(surface)library.defaultTemplate={name:t.name,workKind:t.workKind as WorkKind,surface,placements};
    }
    result.push(library);
  }
  return result;
}

/** Check encoded type/signature and PNG IHDR without cloning or decoding whole images. */
function validImageContent(dataUrl: string, mime: 'image/png' | 'image/jpeg', width: number, height: number): boolean {
  const prefix = `data:${mime};base64,`;
  if (!dataUrl.startsWith(prefix)) return false;
  const encoded = dataUrl.slice(prefix.length);
  if (!encoded || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) return false;
  let bytes: string;
  try { bytes = globalThis.atob(encoded.slice(0, Math.min(encoded.length, 64))); }
  catch { return false; }
  if (mime === 'image/jpeg') return bytes.length >= 3 && bytes.charCodeAt(0) === 0xff && bytes.charCodeAt(1) === 0xd8 && bytes.charCodeAt(2) === 0xff;
  if (bytes.length < 24 || bytes.slice(1, 4) !== 'PNG' || bytes.charCodeAt(0) !== 137 || bytes.slice(12, 16) !== 'IHDR') return false;
  const readUint32 = (offset: number) => bytes.charCodeAt(offset) * 0x1000000 + bytes.charCodeAt(offset + 1) * 0x10000
    + bytes.charCodeAt(offset + 2) * 0x100 + bytes.charCodeAt(offset + 3);
  return readUint32(16) === width && readUint32(20) === height;
}
