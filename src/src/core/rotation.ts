import type { Placement, PointMm, SizeMm } from './contracts.ts';

export function normalizeAngle(degrees: number): number {
  if (!Number.isFinite(degrees)) throw new Error('旋转角度必须是有效数值');
  return ((degrees % 360) + 360) % 360;
}

/** Positive angles are clockwise in the screen/mm coordinate system. */
export function rotatePoint(point: PointMm, pivot: PointMm, degrees: number): PointMm {
  const radians = normalizeAngle(degrees) * Math.PI / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  const x = point.xMm - pivot.xMm, y = point.yMm - pivot.yMm;
  return { xMm: pivot.xMm + x * cos - y * sin, yMm: pivot.yMm + x * sin + y * cos };
}

/** Axis-aligned bounds of the visible (possibly cropped) image frame after rotation. */
export function placementBounds(item: Pick<Placement, 'xMm' | 'yMm' | 'widthMm' | 'heightMm' | 'rotationDeg'>): PointMm & SizeMm {
  const angle = normalizeAngle(item.rotationDeg ?? 0);
  if (angle === 0) return { xMm: item.xMm, yMm: item.yMm, widthMm: item.widthMm, heightMm: item.heightMm };
  const radians = angle * Math.PI / 180, cos = Math.abs(Math.cos(radians)), sin = Math.abs(Math.sin(radians));
  const widthMm = item.widthMm * cos + item.heightMm * sin;
  const heightMm = item.widthMm * sin + item.heightMm * cos;
  return { xMm: item.xMm + (item.widthMm - widthMm) / 2, yMm: item.yMm + (item.heightMm - heightMm) / 2, widthMm, heightMm };
}
