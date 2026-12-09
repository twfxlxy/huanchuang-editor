import type { Placement, PointMm, Project } from './contracts.ts';
import { touch } from './project.ts';

/** Return a home-coordinate drag delta only while the proposed top-left is inside the snap radius. */
export function snapDeltaToHome(placement: Pick<Placement, 'xMm'|'yMm'|'home'>, delta: PointMm, thresholdMm = 4): { snapped: boolean; delta: PointMm } {
  if (!placement.home || !Number.isFinite(thresholdMm) || thresholdMm <= 0) return { snapped: false, delta };
  const x = placement.xMm + delta.xMm, y = placement.yMm + delta.yMm;
  if (Math.hypot(x - placement.home.xMm, y - placement.home.yMm) >= thresholdMm) return { snapped: false, delta };
  return { snapped: true, delta: { xMm: placement.home.xMm - placement.xMm, yMm: placement.home.yMm - placement.yMm } };
}

/** Restore selected pieces, or every movable piece, to its saved home frame. */
export function returnPlacementsHome(project: Project, ids?: string[]): Project {
  const chosen = ids ? new Set(ids) : undefined;
  const placements = project.placements.map(placement => {
    if ((chosen && !chosen.has(placement.id)) || !placement.home || placement.locked || placement.role === 'replacement') return placement;
    return { ...placement, xMm: placement.home.xMm, yMm: placement.home.yMm };
  });
  if (placements.every((placement, index) => placement === project.placements[index])) return project;
  return touch(project, { placements, manualPrintLayout: undefined });
}
