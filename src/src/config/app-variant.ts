import type { SurfacePreset } from '../core/contracts.ts';

export type AppVariant = 'decor' | 'handcopy';
interface AppConfig {
  variant: AppVariant;
  name: string;
  version: string;
  defaultPreset?: SurfacePreset;
  defaultOverflowMm?: number;
  defaultWorkKind?: 'newspaper';
  guideText: string;
  hiddenSpaceKeys: string[];
  hiddenPresetIds: string[];
}

declare const __TIANXING_APP_VARIANT__: AppVariant;
const runtime = globalThis as typeof globalThis & { process?: { env?: Record<string, string | undefined> } };
const buildVariant = typeof __TIANXING_APP_VARIANT__ === 'undefined' ? undefined : __TIANXING_APP_VARIANT__;
const requested = buildVariant || runtime.process?.env?.TIANXING_APP_VARIANT;
export const APP_VARIANT: AppVariant = requested === 'handcopy' ? 'handcopy' : 'decor';

const handcopyDefault: SurfacePreset = {
  id: 'handcopy-a4-portrait', label: 'A4 竖版手抄报', spaceKey: 'display', functionKey: 'newspaper',
  widthMm: 210, heightMm: 297,
  dimensionSource: { kind: 'reference', label: 'A4 竖版参考尺寸，可按任务要求修改' },
};

export const APP_CONFIG: AppConfig = APP_VARIANT === 'handcopy' ? {
  variant: 'handcopy' as const,
  name: '手抄报编辑神器',
  version: '1.1.0',
  defaultPreset: handcopyDefault,
  defaultOverflowMm: 50,
  defaultWorkKind: 'newspaper' as const,
  guideText: '先选好底纸和尺寸，再按原位摆放剪贴件。',
  hiddenSpaceKeys: ['classroom'],
  hiddenPresetIds: ['large-blackboard'],
} : {
  variant: 'decor' as const,
  name: '环创编辑神器',
  version: '1.3.1',
  defaultPreset: undefined,
  defaultOverflowMm: undefined,
  defaultWorkKind: undefined,
  guideText: '先选位置、填尺寸，再把自己的图片拖进来。',
  hiddenSpaceKeys: [],
  hiddenPresetIds: [],
};

export function appSurfacePresets(presets: SurfacePreset[]): SurfacePreset[] {
  if (APP_VARIANT === 'handcopy') {
    if (presets.some(preset => preset.spaceKey === 'custom')) return presets.filter(preset => preset.spaceKey === 'custom');
    return [APP_CONFIG.defaultPreset!];
  }
  return presets.filter(preset => !APP_CONFIG.hiddenPresetIds.includes(preset.id));
}
