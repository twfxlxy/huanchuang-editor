import type { Placement, Project } from './contracts.ts';
import { setSurfaceSize, touch } from './project.ts';
import { placementBounds } from './rotation.ts';

/**
 * 1.1.0: change the finished size without redoing the layout.
 * - keep:   pieces keep their real size; the whole layout moves to the chosen anchor.
 * - scale:  the whole layout scales uniformly to fit the new board, then sits at the anchor.
 * - spread: spacing follows the new width/height separately; pieces scale uniformly by the
 *           smaller factor so nothing is distorted. Pieces touching an edge stay on that edge.
 * Background pieces always cover the new board. Fixed groups move and scale as one unit.
 */
export type ResizeMode = 'keep' | 'scale' | 'spread';
export type AnchorStep = 0 | 0.5 | 1;
export interface ResizeAnchor { x: AnchorStep; y: AnchorStep }
export interface ResizeSummary { pieceScale: number; spacingX: number; spacingY: number; overflowCount: number }

const EDGE_MM = 2;

interface Box { x: number; y: number; w: number; h: number }
function unionBox(items: Placement[]): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of items) { const b = placementBounds(p); x0 = Math.min(x0, b.xMm); y0 = Math.min(y0, b.yMm); x1 = Math.max(x1, b.xMm + b.widthMm); y1 = Math.max(y1, b.yMm + b.heightMm); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
function scaleAbout(p: Placement, k: number, fromX: number, fromY: number, toX: number, toY: number): Placement {
  const cx = p.xMm + p.widthMm / 2, cy = p.yMm + p.heightMm / 2;
  const w = p.widthMm * k, h = p.heightMm * k;
  const ncx = toX + (cx - fromX) * k, ncy = toY + (cy - fromY) * k;
  return { ...p, xMm: ncx - w / 2, yMm: ncy - h / 2, widthMm: w, heightMm: h };
}
/** Place one axis of a unit: centre follows the spacing factor; edge-touching units keep the edge. */
function placeAxis(start: number, size: number, oldLen: number, newLen: number, factor: number, k: number): number {
  const newSize = size * k, before = start, after = oldLen - (start + size);
  if (before <= EDGE_MM && after <= EDGE_MM) return (newLen - newSize) / 2;
  if (before <= EDGE_MM) return before * k;
  if (after <= EDGE_MM) return newLen - newSize - after * k;
  let next = (start + size / 2) * factor - newSize / 2;
  if (start >= 0 && start + size <= oldLen) next = Math.min(Math.max(next, 0), Math.max(0, newLen - newSize));
  return next;
}

export function resizeSummary(project: Project, widthMm: number, heightMm: number, mode: ResizeMode): ResizeSummary {
  const sx = widthMm / project.surface.widthMm, sy = heightMm / project.surface.heightMm;
  const pieceScale = mode === 'keep' ? 1 : Math.min(sx, sy);
  const spacingX = mode === 'spread' ? sx : pieceScale, spacingY = mode === 'spread' ? sy : pieceScale;
  let overflowCount = 0;
  if (mode === 'keep') {
    const content = project.placements.filter(p => !p.isBackground);
    if (content.length) { const b = unionBox(content); if (b.w > widthMm + 0.01 || b.h > heightMm + 0.01) overflowCount = content.length; }
  }
  return { pieceScale, spacingX, spacingY, overflowCount };
}

export function resizeSurfaceKeepingLayout(project: Project, widthMm: number, heightMm: number, mode: ResizeMode, anchor: ResizeAnchor = { x: 0.5, y: 0.5 }): Project {
  const W = project.surface.widthMm, H = project.surface.heightMm;
  const sized = setSurfaceSize(project, widthMm, heightMm, { ...project.surface.dimensionSource, ...(project.surface.dimensionSource.kind === 'reference' ? { kind: 'user-input' as const, label: '用户调整尺寸；请按现场复核' } : {}) });
  if (!project.placements.length) return sized;
  const sx = widthMm / W, sy = heightMm / H, k = Math.min(sx, sy);
  const content = project.placements.filter(p => !p.isBackground);
  const next = new Map<string, Placement>();
  // Backgrounds: cover the new board, centred.
  for (const p of project.placements.filter(p => p.isBackground)) {
    const asset = project.assets.find(a => a.id === p.assetId);
    if (!asset) continue;
    // Crop the full image (centred) to the new board's proportions, so the background fills it exactly.
    const imageRatio = asset.pixelWidth / asset.pixelHeight, boardRatio = widthMm / heightMm;
    const crop = Math.abs(imageRatio - boardRatio) < 1e-9 ? undefined
      : imageRatio > boardRatio ? { x: (1 - boardRatio / imageRatio) / 2, y: 0, width: boardRatio / imageRatio, height: 1 }
      : { x: 0, y: (1 - imageRatio / boardRatio) / 2, width: 1, height: imageRatio / boardRatio };
    const { crop: _old, ...rest } = p;
    const ratio = crop ? (asset.pixelWidth * crop.width) / (asset.pixelHeight * crop.height) : imageRatio;
    next.set(p.id, { ...rest, ...(crop ? { crop } : {}), xMm: 0, yMm: 0, widthMm, heightMm: widthMm / ratio, rotationDeg: 0 });
  }
  if (content.length) {
    if (mode === 'keep') {
      const dx = anchorOffset(W, widthMm, anchor.x), dy = anchorOffset(H, heightMm, anchor.y);
      for (const p of content) next.set(p.id, { ...p, xMm: p.xMm + dx, yMm: p.yMm + dy });
    } else if (mode === 'scale') {
      const ox = anchor.x * (widthMm - W * k), oy = anchor.y * (heightMm - H * k);
      for (const p of content) next.set(p.id, scaleAbout(p, k, 0, 0, ox, oy));
    } else {
      const units = new Map<string, Placement[]>();
      for (const p of content) { const key = p.groupId ? `g:${p.groupId}` : `p:${p.id}`; units.set(key, [...(units.get(key) || []), p]); }
      for (const members of units.values()) {
        const b = unionBox(members);
        const nx = placeAxis(b.x, b.w, W, widthMm, sx, k), ny = placeAxis(b.y, b.h, H, heightMm, sy, k);
        for (const p of members) next.set(p.id, scaleAbout(p, k, b.x, b.y, nx, ny));
      }
    }
  }
  return touch(sized, { placements: project.placements.map(p => next.get(p.id) || p) });
}

/** keep mode: the old board's frame moves to the anchor inside the new one (margins on the anchored side stay). */
function anchorOffset(oldLen: number, newLen: number, a: AnchorStep): number {
  return a * (newLen - oldLen);
}
