import type { AutoLayoutOptions, AutoLayoutResult, Placement, Project } from './contracts.ts';
import { checkGeometry, GEOMETRY_EPSILON_MM } from './geometry.ts';
import { placementBounds } from './rotation.ts';

interface Rect { x: number; y: number; w: number; h: number }
interface Packed { id: string; x: number; y: number }
interface Attempt { positions: Packed[]; unplacedIds: string[]; strategy: string }

/** Deterministic heuristic: original physical sizes never change. No AI/network. */
export function proposeAutoLayout(project: Project, options: AutoLayoutOptions = {}): AutoLayoutResult {
  const margin = options.marginMm ?? 20;
  const gap = options.gapMm ?? 15;
  if (![margin, gap].every((value) => Number.isFinite(value) && value >= 0)
    || !Number.isFinite(project.surface.widthMm) || !Number.isFinite(project.surface.heightMm)
    || project.surface.widthMm <= 0 || project.surface.heightMm <= 0) {
    return { ok: false, reason: 'invalid', message: '墙面尺寸必须为正，边距和间距必须为非负有效数字', unplacedIds: [] };
  }
  if (!project.placements.length) return { ok: false, reason: 'empty', message: '请先把素材加入画布，再进行试排', unplacedIds: [] };
  const units=new Map<string,Placement[]>();
  for(const p of project.placements){const key=p.groupId?`group:${p.groupId}`:`placement:${p.id}`;const members=units.get(key)??[];members.push(p);units.set(key,members)}
  for(const [key,members]of units)if(members.every(p=>p.locked&&p.isBackground))units.delete(key);
  if(!units.size)return {ok:false,reason:'empty',message:'只有锁定背景，没有需要试排的前景素材',unplacedIds:[]};
  const locked = [...units.values()].flat().filter((placement) => placement.locked);
  if (locked.length) return { ok: false, reason: 'locked', message: `有 ${locked.length} 项素材已锁定，请先解锁再整体试排`, unplacedIds: locked.map((item) => item.id) };
  const invalid = checkGeometry(project).filter((issue) => issue.code !== 'outside-surface');
  if (invalid.length) return { ok: false, reason: 'invalid', message: '有素材尺寸或引用无效，请先修复', unplacedIds: [...new Set(invalid.map((issue) => issue.placementId))] };
  const availableWidth = project.surface.widthMm - margin * 2;
  const availableHeight = project.surface.heightMm - margin * 2;
  if (availableWidth <= 0 || availableHeight <= 0) return { ok: false, reason: 'invalid',
    message: '边距占满了墙面，请减小边距或增大墙面', unplacedIds: project.placements.map((item) => item.id) };
  // Pack occupied bounds; original unrotated dimensions and display angles remain untouched.
  const boundsById = new Map([...units].map(([key,members])=>{
    const bounds=members.map(placementBounds),xMm=Math.min(...bounds.map(b=>b.xMm)),yMm=Math.min(...bounds.map(b=>b.yMm));
    return [key,{xMm,yMm,widthMm:Math.max(...bounds.map(b=>b.xMm+b.widthMm))-xMm,heightMm:Math.max(...bounds.map(b=>b.yMm+b.heightMm))-yMm}];
  }));
  const memberUnit=new Map([...units].flatMap(([key,members])=>members.map(p=>[p.id,key] as const)));
  const occupiedItems = [...units].map(([id,members])=>({...members[0],id,...boundsById.get(id)!}));
  const expandIds=(ids:string[])=>ids.flatMap(id=>(units.get(id)??[]).map(p=>p.id));
  const oversized = occupiedItems.filter((item) => item.widthMm > availableWidth + GEOMETRY_EPSILON_MM || item.heightMm > availableHeight + GEOMETRY_EPSILON_MM);
  if (oversized.length) {
    const names = oversized.slice(0, 3).map((item) => project.assets.find((asset) => asset.id === item.assetId)?.name || item.id);
    return { ok: false, reason: 'oversized', unplacedIds: expandIds(oversized.map((item) => item.id)),
      message: `${oversized.length} 项素材单独就超出扣除边距后的墙面：${names.join('、')}${oversized.length > 3 ? '等' : ''}。未改变原布局或尺寸。` };
  }

  const sorts: Array<{ name: string; compare: (a: Placement, b: Placement) => number }> = [
    { name: '按面积', compare: (a, b) => b.widthMm * b.heightMm - a.widthMm * a.heightMm },
    { name: '按高度', compare: (a, b) => b.heightMm - a.heightMm },
    { name: '按宽度', compare: (a, b) => b.widthMm - a.widthMm },
    { name: '按当前顺序', compare: (a, b) => a.zIndex - b.zIndex },
  ];
  const attempts: Attempt[] = [];
  for (const sort of sorts) {
    const items = [...occupiedItems].sort((a, b) => sort.compare(a, b) || compareId(a.id, b.id));
    attempts.push(packShelves(items, availableWidth, availableHeight, gap, false, `${sort.name}分行`));
    attempts.push(packShelves(items, availableWidth, availableHeight, gap, true, `${sort.name}分列`));
    attempts.push(packRects(items, availableWidth, availableHeight, gap, `${sort.name}紧凑排布`));
  }

  const complete = attempts.filter((attempt) => !attempt.unplacedIds.length);
  if (!complete.length) {
    const best = attempts.reduce((a, b) => a.positions.length >= b.positions.length ? a : b);
    return { ok: false, reason: 'no-fit', unplacedIds: expandIds(best.unplacedIds),
      message: `当前试排算法还有 ${best.unplacedIds.length} 项未能容纳。未改变原布局或尺寸；可增大墙面、减少素材，或自行调整尺寸/间距后再试。` };
  }

  // Prefer a compact group matching the surface proportions; fixed candidate order breaks ties.
  const sizes = new Map(occupiedItems.map((item) => [item.id, item]));
  let best = complete[0];
  let bestScore = candidateScore(best, sizes, availableWidth, availableHeight);
  for (const attempt of complete.slice(1)) {
    const score = candidateScore(attempt, sizes, availableWidth, availableHeight);
    if (score < bestScore - 1e-12) { best = attempt; bestScore = score; }
  }
  const extent = getExtent(best, sizes);
  const offsetX = margin + (availableWidth - extent.w) / 2;
  const offsetY = margin + (availableHeight - extent.h) / 2;
  const positions = new Map(best.positions.map((item) => [item.id, item]));
  const placements = project.placements.map((item) => {
    const unit=memberUnit.get(item.id);if(!unit)return item;
    const position = positions.get(unit)!;
    const bounds=boundsById.get(unit)!;
    return { ...item, xMm: position.x + offsetX + item.xMm-bounds.xMm, yMm: position.y + offsetY + item.yMm-bounds.yMm };
  });
  const next: Project = { ...project, placements };
  const overflow = checkGeometry(next).filter(issue=>memberUnit.has(issue.placementId));
  const unitPlacements=occupiedItems.map(item=>({...item,xMm:positions.get(item.id)!.x+offsetX,yMm:positions.get(item.id)!.y+offsetY,rotationDeg:0}));
  if (overflow.length || hasOverlap(unitPlacements, gap)) return { ok: false, reason: 'no-fit',
    unplacedIds: project.placements.map((item) => item.id), message: '候选布局未通过边界或间距检查，已保留原布局。' };
  return { ok: true, project: next, strategy: best.strategy,
    message: `已按原尺寸排布 ${memberUnit.size} 项素材${placements.length>memberUnit.size?`，保留 ${placements.length-memberUnit.size} 项锁定背景`:''}；组合内部位置不变，组间边距 ${(margin / 10).toFixed(1)} cm，间距至少 ${(gap / 10).toFixed(1)} cm。` };
}

function packShelves(items: Placement[], width: number, height: number, gap: number, transpose: boolean, strategy: string): Attempt {
  const maxWidth = transpose ? height : width;
  const maxHeight = transpose ? width : height;
  let x = 0, y = 0, rowHeight = 0;
  const positions: Packed[] = [], unplacedIds: string[] = [];
  for (const item of items) {
    const w = transpose ? item.heightMm : item.widthMm;
    const h = transpose ? item.widthMm : item.heightMm;
    if (x > 0 && x + w > maxWidth + GEOMETRY_EPSILON_MM) { x = 0; y += rowHeight + gap; rowHeight = 0; }
    if (y + h > maxHeight + GEOMETRY_EPSILON_MM) { unplacedIds.push(item.id); continue; }
    positions.push({ id: item.id, x: transpose ? y : x, y: transpose ? x : y });
    x += w + gap;
    rowHeight = Math.max(rowHeight, h);
  }
  return { positions, unplacedIds, strategy };
}

function packRects(items: Placement[], width: number, height: number, gap: number, strategy: string): Attempt {
  // Inflated rectangles keep the requested gap without requiring an outer trailing gap.
  let free: Rect[] = [{ x: 0, y: 0, w: width + gap, h: height + gap }];
  const positions: Packed[] = [], unplacedIds: string[] = [];
  for (const item of items) {
    const w = item.widthMm + gap, h = item.heightMm + gap;
    let winner: Rect | undefined;
    let score: number[] | undefined;
    for (const rect of free) {
      if (w > rect.w + GEOMETRY_EPSILON_MM || h > rect.h + GEOMETRY_EPSILON_MM) continue;
      const candidate = [Math.min(rect.w - w, rect.h - h), Math.max(rect.w - w, rect.h - h), rect.y, rect.x];
      if (!score || lexicographic(candidate, score) < 0) { winner = rect; score = candidate; }
    }
    if (!winner) { unplacedIds.push(item.id); continue; }
    const used = { x: winner.x, y: winner.y, w, h };
    positions.push({ id: item.id, x: used.x, y: used.y });
    const split: Rect[] = [];
    for (const rect of free) {
      if (!intersects(rect, used)) { split.push(rect); continue; }
      if (used.x > rect.x) split.push({ x: rect.x, y: rect.y, w: used.x - rect.x, h: rect.h });
      if (used.x + used.w < rect.x + rect.w) split.push({ x: used.x + used.w, y: rect.y, w: rect.x + rect.w - used.x - used.w, h: rect.h });
      if (used.y > rect.y) split.push({ x: rect.x, y: rect.y, w: rect.w, h: used.y - rect.y });
      if (used.y + used.h < rect.y + rect.h) split.push({ x: rect.x, y: used.y + used.h, w: rect.w, h: rect.y + rect.h - used.y - used.h });
    }
    free = split.filter((rect, i) => rect.w > GEOMETRY_EPSILON_MM && rect.h > GEOMETRY_EPSILON_MM
      && !split.some((other, j) => i !== j && contains(other, rect) && (!contains(rect, other) || j < i)));
  }
  return { positions, unplacedIds, strategy };
}

function getExtent(attempt: Attempt, sizes: Map<string, Placement>): { w: number; h: number } {
  return attempt.positions.reduce((extent, item) => ({
    w: Math.max(extent.w, item.x + sizes.get(item.id)!.widthMm),
    h: Math.max(extent.h, item.y + sizes.get(item.id)!.heightMm),
  }), { w: 0, h: 0 });
}

function candidateScore(attempt: Attempt, sizes: Map<string, Placement>, width: number, height: number): number {
  const extent = getExtent(attempt, sizes);
  const ratioDifference = Math.abs(Math.log((extent.w / extent.h) / (width / height)));
  return extent.w * extent.h / (width * height) + ratioDifference * 0.2;
}

function hasOverlap(items: Placement[], gap: number): boolean {
  const bounds=items.map(placementBounds);
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const a = bounds[i], b = bounds[j];
    if (a.xMm + a.widthMm + gap > b.xMm + GEOMETRY_EPSILON_MM
      && b.xMm + b.widthMm + gap > a.xMm + GEOMETRY_EPSILON_MM
      && a.yMm + a.heightMm + gap > b.yMm + GEOMETRY_EPSILON_MM
      && b.yMm + b.heightMm + gap > a.yMm + GEOMETRY_EPSILON_MM) return true;
  }
  return false;
}

function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
function contains(a: Rect, b: Rect): boolean {
  return a.x <= b.x + GEOMETRY_EPSILON_MM && a.y <= b.y + GEOMETRY_EPSILON_MM
    && a.x + a.w >= b.x + b.w - GEOMETRY_EPSILON_MM && a.y + a.h >= b.y + b.h - GEOMETRY_EPSILON_MM;
}
function compareId(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
function lexicographic(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
