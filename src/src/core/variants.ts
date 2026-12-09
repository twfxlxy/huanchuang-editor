import type { Asset, HandcopyVariant, Placement, Project } from './contracts.ts';
import { touch } from './project.ts';

export function placementMatchesVariant(placement: Placement, variant: HandcopyVariant | undefined): boolean {
  if (!variant || !placement.variant) return true;
  const langMatches = placement.variant.lang === 'both' || placement.variant.lang === variant.lang;
  const figureMatches = placement.variant.figure === 'none' || placement.variant.figure === variant.figure;
  return langMatches && figureMatches;
}

export function activeVariant(project: Project): HandcopyVariant | undefined {
  if (!project.variants?.length) return undefined;
  return project.variants.find(variant => variant.id === project.activeVariant) || project.variants[0];
}

export function placementsForVariant(project: Project, variant = activeVariant(project)): Placement[] {
  return project.placements.filter(placement => (placement.role !== 'replacement' || !placement.hidden) && placementMatchesVariant(placement, variant));
}

export function visiblePlacementsForVariant(project: Project, variant = activeVariant(project)): Placement[] {
  return placementsForVariant(project, variant).filter(placement => !placement.hidden);
}

export function setActiveVariant(project: Project, id: string): Project {
  if (!project.variants?.some(variant => variant.id === id)) throw new Error('手抄报版本不存在');
  return touch(project, { activeVariant: id, manualPrintLayout: undefined });
}

export function directPrintPlacements(project: Project, lang: 'zh'|'en'): Placement[] {
  return project.placements.filter(placement => {
    if (placement.role === 'replacement') return lang === 'zh';
    if (placement.hidden) return false;
    const itemLang = placement.variant?.lang || 'both';
    return itemLang === 'both' || itemLang === lang;
  });
}

export function toggleReplacement(project: Project, id: string): Project {
  const target = project.placements.find(placement => placement.id === id && placement.role === 'replacement');
  if (!target) throw new Error('替换卡不存在');
  if (!target.replacementTarget) throw new Error('这张替换卡还没有设置对应位置');
  const activating = !!target.hidden;
  const placements = project.placements.map(placement => {
    if (placement.role === 'replacement' && placement.replacementTarget === target.replacementTarget) {
      return { ...placement, hidden: placement.id === id ? !activating : true };
    }
    if (target.replacementHideIds?.includes(placement.id)) return { ...placement, hidden: activating };
    return placement;
  });
  return touch(project, { placements, manualPrintLayout: undefined });
}

/** A drawing mode changes images, retaining the editable frames and stable placement IDs. */
export function handcopyView(project: Project): Project {
  if (project.handcopyArtMode !== 'line') return project;
  const byId = new Map(project.assets.map(asset => [asset.id, asset]));
  const legacyBoard = project.placements.find(p => p.includeInLineArt && p.isBackground && p.hidden
    && p.widthMm === project.surface.widthMm && p.heightMm === project.surface.heightMm);
  const placements = project.placements.flatMap(p => {
    if (p === legacyBoard) return [];
    const original = byId.get(p.assetId);
    const mapped = original?.lineArtAssetId ?? (p.role === 'bottom' ? legacyBoard?.assetId : undefined);
    if (mapped && byId.has(mapped)) return [{ ...p, assetId: mapped }];
    if (p.includeInLineArt) return [{ ...p, hidden: false }];
    return [];
  });
  return { ...project, placements };
}

export function projectForLineArt(project: Project): Project {
  const byId = new Map(project.assets.map(asset => [asset.id, asset]));
  const assets = new Map<string, Asset>(project.assets.map(asset => [asset.id, asset]));
  const placements = project.placements.flatMap(placement => {
    const source = byId.get(placement.assetId);
    const line = source?.lineArtAssetId ? byId.get(source.lineArtAssetId) : placement.includeInLineArt ? source : undefined;
    if (!line || placement.role === 'bottom') return [];
    if (!placement.includeInLineArt && (placement.role === 'replacement' || placement.hidden)) return [];
    assets.set(line.id, line);
    const lineSize = source?.lineArtPpi ? {
      widthMm: line.pixelWidth * 25.4 / source.lineArtPpi,
      heightMm: line.pixelHeight * 25.4 / source.lineArtPpi,
    } : undefined;
    const lineSheet = placement.includeInLineArt === true && placement.hidden === true && placement.isBackground === true
      && placement.widthMm === project.printSettings?.widthMm && placement.heightMm === project.printSettings?.heightMm;
    return [{ ...placement, assetId: line.id, fullPage: lineSheet, hidden: false,
      ...(lineSheet ? { role: 'bottom' as const } : {}),
      ...(lineSize ? lineSize : {}) }];
  });
  return { ...project, placements, assets: [...assets.values()], variants: undefined, activeVariant: undefined, manualPrintLayout: undefined };
}
