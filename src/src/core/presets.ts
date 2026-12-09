import type { DimensionSource, SpaceOption, SurfacePreset } from './contracts.ts';

const reference: DimensionSource = {
  kind: 'reference',
  label: '参考尺寸，可按现场测量修改；不是统一标准',
};

export const SPACE_OPTIONS: SpaceOption[] = [
  { key: 'classroom', label: '教室内部' },
  { key: 'corridor', label: '走廊 / 公共区域' },
  { key: 'display', label: '独立展示面' },
  { key: 'custom', label: '自定义区域' },
];

export const SURFACE_PRESETS: SurfacePreset[] = [
  { id: 'large-blackboard', label: '大黑板 / 后墙', spaceKey: 'classroom', functionKey: 'theme', widthMm: 4000, heightMm: 1200, dimensionSource: { ...reference } },
  { id: 'reading-corner', label: '阅读角 / 图书角', spaceKey: 'classroom', functionKey: 'reading', widthMm: 600, heightMm: 800, dimensionSource: { ...reference } },
  { id: 'class-agreement', label: '班级公约 / 班务栏', spaceKey: 'classroom', functionKey: 'agreement', widthMm: 800, heightMm: 1200, dimensionSource: { ...reference } },
  { id: 'honor-board', label: '荣誉榜 / 评比栏', spaceKey: 'classroom', functionKey: 'honor', widthMm: 600, heightMm: 800, dimensionSource: { ...reference } },
  { id: 'plant-corner', label: '植物角 / 自然角', spaceKey: 'classroom', functionKey: 'plants', widthMm: 400, heightMm: 550, dimensionSource: { ...reference } },
  { id: 'hygiene-corner', label: '卫生角', spaceKey: 'classroom', functionKey: 'hygiene', widthMm: 600, heightMm: 800, dimensionSource: { ...reference } },
  { id: 'learning-corner', label: '学习 / 互动区', spaceKey: 'classroom', functionKey: 'learning', widthMm: 800, heightMm: 1000, dimensionSource: { kind: 'reference', label: '产品试排初值，可修改；不是调查得出的常见尺寸' } },
  { id: 'corridor-wall', label: '走廊文化墙', spaceKey: 'corridor', functionKey: 'theme', widthMm: 4000, heightMm: 800, dimensionSource: { ...reference } },
  { id: 'squadron-corner', label: '中队角', spaceKey: 'corridor', functionKey: 'squadron', widthMm: 750, heightMm: 1000, dimensionSource: { ...reference } },
  { id: 'display-a1', label: 'A1 独立展示面', spaceKey: 'display', functionKey: 'competition', widthMm: 594, heightMm: 841, dimensionSource: { kind: 'reference', label: '采用 A1 纸型尺寸作为试排面；具体比赛以当届要求为准' } },
  { id: 'newspaper-a3', label: 'A3 手抄报（横版）', spaceKey: 'display', functionKey: 'newspaper', widthMm: 420, heightMm: 297, dimensionSource: {kind:'reference',label:'A3 横版作品尺寸；打印用纸可另选 A4/A3 或自定义'} },
  { id: 'display-board', label: '自定义展板', spaceKey: 'display', functionKey: 'display', widthMm: 600, heightMm: 800, dimensionSource: { ...reference } },
  { id: 'custom-area', label: '自定义区域', spaceKey: 'custom', functionKey: 'custom', widthMm: 1000, heightMm: 1000, dimensionSource: { kind: 'user-input', label: '自定义区域尺寸，请按实际需要填写' } },
];

export function getPresetsForSpace(spaceKey: string): SurfacePreset[] {
  return SURFACE_PRESETS.filter((preset) => preset.spaceKey === spaceKey);
}

export function getSurfacePreset(id: string): SurfacePreset | undefined {
  return SURFACE_PRESETS.find((preset) => preset.id === id);
}
