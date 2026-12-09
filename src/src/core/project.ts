import type {
  Asset, DimensionSource, ImportedImage, ImportAssetsResult, Placement,
  PointMm, Project, SurfacePreset,
} from './contracts.ts';
import { SURFACE_PRESETS } from './presets.ts';
import { isSafeIdentifier, MAX_EMBEDDED_IMAGE_CHARACTERS } from './limits.ts';
import { DEFAULT_PRINT_SETTINGS } from './printing.ts';
import { duplicatePlacements, movePlacements, placementAspectRatio, removePlacements, scalePlacements } from './extensions.ts';
import { setPlacementsLocked } from './organization.ts';

const USER_DIMENSION: DimensionSource = { kind: 'user-input', label: '用户输入；按完整图片外框计尺寸，含透明边距' };

export function createId(prefix: string): string {
  return `${prefix}-${globalThis.crypto.randomUUID()}`;
}

export function assertPositive(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${label}必须是大于 0 的有效数字`);
}

export function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) throw new Error(`${label}必须是有效数字`);
}

export function createProject(preset: SurfacePreset = SURFACE_PRESETS[0], name = '我的环创方案'): Project {
  assertPositive(preset.widthMm, '墙面宽度');
  assertPositive(preset.heightMm, '墙面高度');
  const now = new Date().toISOString();
  return {
    schemaVersion: 2,
    id: createId('project'),
    name,
    surface: {
      id: createId('surface'), spaceKey: preset.spaceKey, functionKey: preset.functionKey,
      presetKey: preset.id, widthMm: preset.widthMm, heightMm: preset.heightMm,
      dimensionSource: { ...preset.dimensionSource }, overflowMm: preset.spaceKey==='display'?50:0,
    },
    workKind: preset.id==='newspaper-a3'?'newspaper':preset.spaceKey==='display'?'display':'decor', printSettings: { ...DEFAULT_PRINT_SETTINGS }, libraries: [],
    assets: [], placements: [], createdAt: now, updatedAt: now,
  };
}

export function setSurfaceSize(project: Project, widthMm: number, heightMm: number,
  dimensionSource: DimensionSource = { kind: 'user-input', label: '用户输入尺寸；请按现场复核' }): Project {
  assertPositive(widthMm, '墙面宽度');
  assertPositive(heightMm, '墙面高度');
  return touch(project, { surface: { ...project.surface, widthMm, heightMm, dimensionSource: { ...dimensionSource } } });
}

export function setSurfacePreset(project: Project, preset: SurfacePreset): Project {
  assertPositive(preset.widthMm, '墙面宽度');
  assertPositive(preset.heightMm, '墙面高度');
  return touch(project, { surface: {
    ...project.surface, spaceKey: preset.spaceKey, functionKey: preset.functionKey,
    presetKey: preset.id, widthMm: preset.widthMm, heightMm: preset.heightMm,
    dimensionSource: { ...preset.dimensionSource },
  } });
}

export function renameProject(project: Project, name: string): Project {
  return touch(project, { name: name.trim() || '我的环创方案' });
}

/** No metadata/filename inference: this is explicitly a product trial size. */
export function suggestedSizeMm(image: Pick<ImportedImage, 'pixelWidth' | 'pixelHeight'>, project: Project): { widthMm: number; heightMm: number } {
  assertPositive(image.pixelWidth, '图片像素宽度');
  assertPositive(image.pixelHeight, '图片像素高度');
  const mmPerPixel = Math.min(
    250 / Math.max(image.pixelWidth, image.pixelHeight),
    project.surface.widthMm * 0.35 / image.pixelWidth,
    project.surface.heightMm * 0.35 / image.pixelHeight,
  );
  return { widthMm: image.pixelWidth * mmPerPixel, heightMm: image.pixelHeight * mmPerPixel };
}

export function importAssets(project: Project, images: ImportedImage[], options: { maxEmbeddedImageCharacters?: number } = {}): ImportAssetsResult {
  const assets: Asset[] = [];
  const rejected: ImportAssetsResult['rejected'] = [];
  const knownIds = new Set(project.assets.map((asset) => asset.id));
  const maximum = Math.min(options.maxEmbeddedImageCharacters ?? MAX_EMBEDDED_IMAGE_CHARACTERS, MAX_EMBEDDED_IMAGE_CHARACTERS);
  assertPositive(maximum, '素材容量上限');
  let embeddedCharacters = project.assets.reduce((total, asset) => total + asset.dataUrl.length, project.referenceImage?.dataUrl.length??0);
  const libraryId=project.activeLibraryId??createId('library');
  for (const image of images) {
    try {
      if (image.mime !== 'image/png' && image.mime !== 'image/jpeg') throw new Error('仅支持 PNG / JPG 图片');
      if (!Number.isInteger(image.pixelWidth) || !Number.isInteger(image.pixelHeight)) throw new Error('图片像素尺寸无效');
      assertPositive(image.pixelWidth, '图片宽度');
      assertPositive(image.pixelHeight, '图片高度');
      if (!image.dataUrl.startsWith(`data:${image.mime};base64,`)) throw new Error('图片内容与类型不一致');
      if (embeddedCharacters + image.dataUrl.length > maximum) throw new Error('该图片会超过方案的保存容量（嵌入图片上限 220 MB），请另建方案导入');
      const id = isSafeIdentifier(image.id) && !knownIds.has(image.id) ? image.id : createId('asset');
      knownIds.add(id);
      const { widthMm } = suggestedSizeMm(image, project);
      assets.push({
        id, name: image.name || '未命名素材', relativePath: image.relativePath, libraryId,
        mime: image.mime, dataUrl: image.dataUrl, pixelWidth: image.pixelWidth, pixelHeight: image.pixelHeight,
        sizeBasis: 'full-image', suggestedWidthMm: widthMm,
        dimensionSource: { kind: 'reference', label: '产品试排初值：最长边最多 25 cm，并限制在当前墙面内；含透明边距，可修改' },
      });
      embeddedCharacters += image.dataUrl.length;
    } catch (error) {
      rejected.push({ name: image.name || '未命名素材', reason: error instanceof Error ? error.message : '无法读取图片' });
    }
  }
  const libraries=project.libraries.some(l=>l.id===libraryId)?project.libraries.map(l=>l.id===libraryId?{...l,assetIds:[...l.assetIds,...assets.map(a=>a.id)]}:l):[...project.libraries,{id:libraryId,name:'我的素材',assetIds:assets.map(a=>a.id)}];
  return { project: assets.length ? touch(project, { assets: [...project.assets, ...assets],libraries,activeLibraryId:libraryId }) : project,
    addedAssetIds: assets.map((asset) => asset.id), rejected };
}

export function getAsset(project: Project, id: string): Asset {
  const asset = project.assets.find((entry) => entry.id === id);
  if (!asset) throw new Error('找不到对应素材，请重新导入');
  return asset;
}

export function getPlacement(project: Project, id: string): Placement {
  const placement = project.placements.find((entry) => entry.id === id);
  if (!placement) throw new Error('找不到选中的素材实例');
  return placement;
}

export function addPlacement(project: Project, assetId: string, point?: PointMm): Project {
  const asset = getAsset(project, assetId);
  const widthMm = asset.suggestedWidthMm;
  const heightMm = widthMm * asset.pixelHeight / asset.pixelWidth;
  const offset = (project.placements.length % 6) * 10;
  const xMm = point?.xMm ?? Math.max(0, (project.surface.widthMm - widthMm) / 2 + offset);
  const yMm = point?.yMm ?? Math.max(0, (project.surface.heightMm - heightMm) / 2 + offset);
  assertFinite(xMm, '横向位置');
  assertFinite(yMm, '纵向位置');
  const placement: Placement = {
    id: createId('placement'), assetId, xMm, yMm, widthMm, heightMm,
    zIndex: nextZIndex(project), locked: false, aspectLocked: true,
    dimensionSource: { ...asset.dimensionSource },
  };
  return touch(project, { placements: [...project.placements, placement] });
}

export function movePlacement(project: Project, id: string, point: PointMm): Project {
  assertFinite(point.xMm, '横向位置');
  assertFinite(point.yMm, '纵向位置');
  const original=getPlacement(project,id);
  if(original.groupId)return movePlacements(project,[id],{xMm:point.xMm-original.xMm,yMm:point.yMm-original.yMm});
  return updatePlacement(project, id, (placement) => ({ ...placement, ...point }));
}

export function resizePlacement(project: Project, id: string, axis: 'width' | 'height', valueMm: number): Project {
  assertPositive(valueMm, axis === 'width' ? '素材宽度' : '素材高度');
  if (axis !== 'width' && axis !== 'height') throw new Error('未知的缩放维度');
  const original=getPlacement(project,id);
  if(original.groupId)return scalePlacements(project,[id],valueMm/(axis==='width'?original.widthMm:original.heightMm));
  const asset = getAsset(project, getPlacement(project, id).assetId);
  const ratio = placementAspectRatio(asset,getPlacement(project,id));
  const widthMm = axis === 'width' ? valueMm : valueMm * ratio;
  const heightMm = axis === 'height' ? valueMm : valueMm / ratio;
  return updatePlacement(project, id, (placement) => ({
    ...placement, widthMm, heightMm, aspectLocked: true, dimensionSource: { ...USER_DIMENSION },
  }));
}

/** Transform gesture: preserve original aspect ratio, commit position + size together. */
export function transformPlacement(project: Project, id: string, input: PointMm & { widthMm: number }): Project {
  const resized = resizePlacement(project, id, 'width', input.widthMm);
  return movePlacement(resized, id, { xMm: input.xMm, yMm: input.yMm });
}

export function removePlacement(project: Project, id: string): Project {
  const placement = getPlacement(project, id);
  if(placement.groupId)return removePlacements(project,[id]);
  if (placement.locked) throw new Error('此素材已锁定，请先解锁');
  return touch(project, { placements: project.placements.filter((entry) => entry.id !== id) });
}

export function duplicatePlacement(project: Project, id: string): Project {
  const original = getPlacement(project, id);
  if(original.groupId)return duplicatePlacements(project,[id]);
  const copy: Placement = { ...original, id: createId('placement'), xMm: original.xMm + 10,
    yMm: original.yMm + 10, zIndex: nextZIndex(project), locked: false, isBackground: false,
    dimensionSource: { ...original.dimensionSource } };
  return touch(project, { placements: [...project.placements, copy] });
}

export function setPlacementZIndex(project: Project, id: string, zIndex: number): Project {
  if (!Number.isInteger(zIndex)) throw new Error('图层顺序必须是整数');
  if(getPlacement(project,id).groupId)throw new Error('固定组合请使用整组图层操作');
  return updatePlacement(project, id, (placement) => ({ ...placement, zIndex }));
}

export function setPlacementLocked(project: Project, id: string, locked: boolean): Project {
  if(getPlacement(project,id).groupId)return setPlacementsLocked(project,[id],locked);
  return updatePlacement(project, id, (placement) => ({ ...placement, locked }), true);
}

export function setAssetSuggestedWidth(project: Project, assetId: string, widthMm: number): Project {
  assertPositive(widthMm, '建议宽度');
  getAsset(project, assetId);
  return touch(project, { assets: project.assets.map((asset) => asset.id === assetId
    ? { ...asset, suggestedWidthMm: widthMm, dimensionSource: { ...USER_DIMENSION } } : asset) });
}

export function touch(project: Project, change: Partial<Omit<Project, 'id' | 'schemaVersion' | 'createdAt'>>): Project {
  return { ...project, ...change, updatedAt: new Date().toISOString() };
}

function nextZIndex(project: Project): number {
  return project.placements.reduce((highest, placement) => Math.max(highest, placement.zIndex), -1) + 1;
}

function updatePlacement(project: Project, id: string, update: (placement: Placement) => Placement, allowLocked = false): Project {
  const placement = getPlacement(project, id);
  if (placement.locked && !allowLocked) throw new Error('此素材已锁定，请先解锁');
  const next = update(placement);
  return touch(project, { placements: project.placements.map((entry) => entry.id === id ? next : entry) });
}
