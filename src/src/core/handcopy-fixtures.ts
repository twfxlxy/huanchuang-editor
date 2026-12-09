import type { Asset, Placement, Project } from './contracts.ts';
import { createProject } from './project.ts';
import { SURFACE_PRESETS } from './presets.ts';

export const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1WQAAAAASUVORK5CYII=';
const source = { kind: 'reference' as const, label: '测试素材' };
export const variants = [
  { id: 'zh-girl', label: '语文版 · 女孩', lang: 'zh' as const, figure: 'girl' as const },
  { id: 'zh-boy', label: '语文版 · 男孩', lang: 'zh' as const, figure: 'boy' as const },
  { id: 'en-girl', label: '英文版 · 女孩', lang: 'en' as const, figure: 'girl' as const },
  { id: 'en-boy', label: '英文版 · 男孩', lang: 'en' as const, figure: 'boy' as const },
];

export function handcopyProject(): Project {
  const color: Asset = { id: 'color', name: '彩色图.png', mime: 'image/png', dataUrl: PNG, pixelWidth: 1, pixelHeight: 1,
    sizeBasis: 'full-image', suggestedWidthMm: 10, dimensionSource: source, lineArtAssetId: 'line' };
  const line: Asset = { ...color, id: 'line', name: '线稿.png', lineArtAssetId: undefined };
  const placement = (id: string, assetId: string, xMm: number, yMm: number, widthMm: number, heightMm: number,
    variant: Placement['variant'], role: Placement['role'] = 'card', extra: Partial<Placement> = {}): Placement => ({
    id, assetId, xMm, yMm, widthMm, heightMm, zIndex: id === 'bottom' ? 0 : 1, locked: role === 'bottom',
    aspectLocked: true, dimensionSource: source, role, variant, ...extra,
  });
  const project = createProject(SURFACE_PRESETS[0], '测试手抄报');
  return {
    ...project,
    assets: [color, line],
    placements: [
      placement('bottom', 'color', 0, 0, 10, 10, { lang: 'both', figure: 'none' }, 'bottom', { fullPage: true, home: { xMm: 0, yMm: 0 }, marks: ['fold'] }),
      placement('girl-card', 'color', 20, 20, 10, 10, { lang: 'zh', figure: 'girl' }, 'card'),
      placement('boy-card', 'color', 30, 20, 10, 10, { lang: 'zh', figure: 'boy' }, 'card'),
      placement('en-card', 'color', 40, 20, 10, 10, { lang: 'en', figure: 'none' }, 'middle'),
      placement('replacement-card', 'color', 0, 0, 10, 10, { lang: 'both', figure: 'none' }, 'replacement', { hidden: true }),
    ],
    variants, activeVariant: 'zh-girl',
  };
}
