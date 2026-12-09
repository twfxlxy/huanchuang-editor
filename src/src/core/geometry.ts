import type { GeometryIssue, Project } from './contracts.ts';
import { placementAspectRatio } from './extensions.ts';
import { placementBounds } from './rotation.ts';

export const GEOMETRY_EPSILON_MM = 0.001;

export function checkGeometry(project: Project): GeometryIssue[] {
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]));
  const issues: GeometryIssue[] = [];
  for (const placement of project.placements) {
    if (placement.hidden) continue; // 1.3.0: hidden pieces are not on the board — no range warnings for them
    const asset = assets.get(placement.assetId);
    if (!asset) {
      issues.push({ placementId: placement.id, code: 'missing-asset', message: '此实例缺少原始素材' });
      continue;
    }
    if (![placement.xMm, placement.yMm, placement.widthMm, placement.heightMm, placement.rotationDeg ?? 0].every(Number.isFinite)
      || placement.widthMm <= 0 || placement.heightMm <= 0) {
      issues.push({ placementId: placement.id, code: 'invalid-geometry', message: `${asset.name} 的位置或尺寸无效` });
      continue;
    }
    const expectedHeight = placement.widthMm / placementAspectRatio(asset,placement);
    if (Math.abs(placement.heightMm - expectedHeight) > GEOMETRY_EPSILON_MM) {
      issues.push({ placementId: placement.id, code: 'aspect-ratio', message: `${asset.name} 的比例与原图不一致` });
    }
    const allowed=project.surface.overflowMm;
    const bounds=placementBounds(placement);
    const overflowMm = {
      left: Math.max(0, -bounds.xMm-allowed), top: Math.max(0, -bounds.yMm-allowed),
      right: Math.max(0, bounds.xMm + bounds.widthMm - project.surface.widthMm-allowed),
      bottom: Math.max(0, bounds.yMm + bounds.heightMm - project.surface.heightMm-allowed),
    };
    if (Object.values(overflowMm).some((value) => value > GEOMETRY_EPSILON_MM)) {
      const labels = { left: '左侧', top: '顶部', right: '右侧', bottom: '底部' };
      const details = (Object.keys(overflowMm) as Array<keyof typeof overflowMm>)
        .filter((edge) => overflowMm[edge] > GEOMETRY_EPSILON_MM)
        .map((edge) => `${labels[edge]}超出 ${(overflowMm[edge] / 10).toFixed(2)} cm`);
      issues.push({ placementId: placement.id, code: 'outside-surface',
        message: `${asset.name}：${details.join('，')}`, overflowMm });
    }
  }
  return issues;
}

export function effectivePpi(project: Project, placementId: string): { x: number; y: number } | null {
  const placement = project.placements.find((entry) => entry.id === placementId);
  if (!placement || placement.widthMm <= 0 || placement.heightMm <= 0) return null;
  const asset = project.assets.find((entry) => entry.id === placement.assetId);
  return asset ? { x: asset.pixelWidth*(placement.crop?.width??1) / (placement.widthMm / 25.4), y: asset.pixelHeight*(placement.crop?.height??1) / (placement.heightMm / 25.4) } : null;
}

export function mmToCm(mm: number): number { return mm / 10; }
export function cmToMm(cm: number): number { return cm * 10; }
