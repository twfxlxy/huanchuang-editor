import type { Placement, Project } from './contracts.ts';
import { touch } from './project.ts';

/** 1.3.0 图层面板：隐藏、改名、组名、面板树、拖动重排。组只有一层，不嵌套。 */
export const LABEL_MAX = 60;
export const GROUP_NAME_MAX = 40;

export type LayerNode =
  | { type: 'group'; groupId: string; name: string; members: Placement[] }
  | { type: 'item'; placement: Placement };

export function layerLabel(project: Project, placement: Placement): string {
  if (placement.label) return placement.label;
  const asset = project.assets.find(a => a.id === placement.assetId);
  return asset ? asset.name.replace(/\.(png|jpe?g)$/i, '') : '未知素材';
}

/** Groups in panel order (top first); unnamed groups get 组合 1, 组合 2 … by that order. */
export function groupDisplayNames(project: Project): Map<string, string> {
  const names = new Map<string, string>();
  let n = 0;
  for (const p of [...project.placements].sort((a, b) => b.zIndex - a.zIndex)) {
    if (!p.groupId || names.has(p.groupId)) continue;
    n++;
    names.set(p.groupId, project.groupNames?.[p.groupId] || `组合 ${n}`);
  }
  return names;
}

/** Top → bottom. A group sits where its topmost member is; its members follow, top first. */
export function layerTree(project: Project): LayerNode[] {
  const sorted = [...project.placements].sort((a, b) => b.zIndex - a.zIndex);
  const names = groupDisplayNames(project), out: LayerNode[] = [], emitted = new Set<string>();
  for (const p of sorted) {
    if (!p.groupId) { out.push({ type: 'item', placement: p }); continue; }
    if (emitted.has(p.groupId)) continue;
    emitted.add(p.groupId);
    out.push({ type: 'group', groupId: p.groupId, name: names.get(p.groupId)!, members: sorted.filter(v => v.groupId === p.groupId) });
  }
  return out;
}

/** Flat top → bottom order as the panel shows it. */
export function panelOrder(project: Project): Array<{ id: string; groupId?: string }> {
  return layerTree(project).flatMap(node => node.type === 'item'
    ? [{ id: node.placement.id }]
    : node.members.map(m => ({ id: m.id, groupId: node.groupId })));
}

export function setPlacementsHidden(project: Project, ids: string[], hidden: boolean): Project {
  const chosen = new Set(ids);
  if (!project.placements.some(p => chosen.has(p.id) && !!p.hidden !== hidden)) return project;
  return touch(project, { placements: project.placements.map(p => {
    if (!chosen.has(p.id)) return p;
    if (hidden) return { ...p, hidden: true };
    const { hidden: _h, ...rest } = p; return rest;
  }) });
}

export function setPlacementLabel(project: Project, id: string, label: string): Project {
  const text = label.trim().slice(0, LABEL_MAX);
  const target = project.placements.find(p => p.id === id);
  if (!target) throw new Error('图层已不存在');
  const asset = project.assets.find(a => a.id === target.assetId);
  const useDefault = !text || (!!asset && text === asset.name.replace(/\.(png|jpe?g)$/i, ''));
  if ((useDefault && !target.label) || text === target.label) return project;
  return touch(project, { placements: project.placements.map(p => {
    if (p.id !== id) return p;
    if (useDefault) { const { label: _l, ...rest } = p; return rest; }
    return { ...p, label: text };
  }) });
}

export function setGroupName(project: Project, groupId: string, name: string): Project {
  if (!project.placements.some(p => p.groupId === groupId)) throw new Error('组合已不存在');
  const text = name.trim().slice(0, GROUP_NAME_MAX);
  const names = { ...(project.groupNames || {}) };
  if (!text) delete names[groupId]; else names[groupId] = text;
  if ((project.groupNames?.[groupId] || '') === (names[groupId] || '')) return project;
  return touch(project, Object.keys(names).length ? { groupNames: names } : { groupNames: undefined });
}

/**
 * Apply a full top → bottom order from the layers panel. zIndex follows the order; groupId follows each entry.
 * A group left with one member dissolves; names of vanished groups are dropped.
 */
export function reorderLayers(project: Project, order: Array<{ id: string; groupId?: string }>): Project {
  const byId = new Map(project.placements.map(p => [p.id, p]));
  if (order.length !== project.placements.length || new Set(order.map(o => o.id)).size !== order.length || order.some(o => !byId.has(o.id)))
    throw new Error('图层顺序无效，请重试');
  const counts = new Map<string, number>();
  for (const o of order) if (o.groupId) counts.set(o.groupId, (counts.get(o.groupId) || 0) + 1);
  const n = order.length;
  const next = new Map<string, Placement>();
  order.forEach((o, i) => {
    const p = byId.get(o.id)!;
    const groupId = o.groupId && (counts.get(o.groupId) || 0) >= 2 ? o.groupId : undefined;
    const { groupId: _g, ...rest } = p;
    next.set(p.id, { ...rest, zIndex: n - 1 - i, ...(groupId ? { groupId } : {}) });
  });
  const placements = project.placements.map(p => next.get(p.id)!);
  const unchanged = placements.every((p, i) => p.zIndex === project.placements[i].zIndex && p.groupId === project.placements[i].groupId);
  if (unchanged) return project;
  return touch(project, { placements, ...pruneGroupNames(project.groupNames, placements) });
}

export function pruneGroupNames(names: Record<string, string> | undefined, placements: Placement[]): { groupNames?: Record<string, string> } {
  if (!names) return {};
  const used = new Set(placements.map(p => p.groupId).filter(Boolean));
  const kept = Object.fromEntries(Object.entries(names).filter(([k]) => used.has(k)));
  return { groupNames: Object.keys(kept).length ? kept : undefined };
}

/** Members of each group become neighbours in the stacking order, at the topmost member's place. */
export function compactGroups(project: Project): Project {
  const order: Array<{ id: string; groupId?: string }> = [];
  const sorted = [...project.placements].sort((a, b) => b.zIndex - a.zIndex), emitted = new Set<string>();
  for (const p of sorted) {
    if (!p.groupId) { order.push({ id: p.id }); continue; }
    if (emitted.has(p.groupId)) continue;
    emitted.add(p.groupId);
    for (const m of sorted) if (m.groupId === p.groupId) order.push({ id: m.id, groupId: p.groupId });
  }
  return reorderLayers(project, order);
}

export function hiddenCount(project: Project): number { return project.placements.filter(p => p.hidden).length; }
