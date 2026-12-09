import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_CONFIG, APP_VARIANT, appSurfacePresets } from '../config/app-variant.ts';
import { getPresetsForSpace, SURFACE_PRESETS } from './presets.ts';
import { handcopyProject } from './handcopy-fixtures.ts';
import { placementsForVariant, projectForLineArt, setActiveVariant, visiblePlacementsForVariant } from './variants.ts';

test('variant config selects the requested build and its handcopy defaults', () => {
  assert.equal(APP_VARIANT, process.env.TIANXING_APP_VARIANT === 'handcopy' ? 'handcopy' : 'decor');
  if (APP_VARIANT === 'handcopy') {
    assert.equal(APP_CONFIG.name, '手抄报编辑神器');
    assert.equal(APP_CONFIG.version, '1.1.0');
    assert.equal(APP_CONFIG.defaultPreset?.widthMm, 210);
    assert.equal(APP_CONFIG.defaultPreset?.heightMm, 297);
    assert.equal(APP_CONFIG.defaultWorkKind, 'newspaper');
    assert.equal(APP_CONFIG.defaultOverflowMm, 50);
    assert.deepEqual(appSurfacePresets(getPresetsForSpace('classroom')), [APP_CONFIG.defaultPreset]);
  } else {
    assert.equal(APP_CONFIG.name, '环创编辑神器');
    assert.equal(APP_CONFIG.version, '1.3.1');
    assert.equal(appSurfacePresets(SURFACE_PRESETS).length, SURFACE_PRESETS.length);
  }
});

test('handcopy variant switch filters language and figure while legacy placements remain visible', () => {
  const project = handcopyProject();
  assert.deepEqual(placementsForVariant(project).map(item => item.id), ['bottom', 'girl-card']);
  assert.deepEqual(visiblePlacementsForVariant(project).map(item => item.id), ['bottom', 'girl-card']);
  assert.deepEqual(placementsForVariant(setActiveVariant(project, 'zh-boy')).map(item => item.id), ['bottom', 'boy-card']);
  assert.throws(() => setActiveVariant(project, 'missing'), /版本不存在/);
  const legacy = { ...project, variants: undefined, activeVariant: undefined };
  assert.deepEqual(placementsForVariant(legacy).map(item => item.id), ['bottom', 'girl-card', 'boy-card', 'en-card']);
});

test('line art view keeps only placements with a linked line image and leaves the original alone', () => {
  const project = handcopyProject(), lineArt = projectForLineArt(project);
  assert.deepEqual(lineArt.placements.map(item => [item.id, item.assetId]), [['girl-card', 'line'], ['boy-card', 'line'], ['en-card', 'line']]);
  assert.equal(project.placements.find(item => item.id === 'girl-card')?.assetId, 'color');
  const resolved = handcopyProject();
  const source = resolved.assets.find(item => item.id === 'color')!;
  const line = resolved.assets.find(item => item.id === 'line')!;
  source.lineArtPpi = 300; line.pixelWidth = 3000; line.pixelHeight = 1500;
  const resolvedLineArt = projectForLineArt(resolved);
  assert.equal(resolvedLineArt.placements[0].widthMm, 254);
  assert.equal(resolvedLineArt.placements[0].heightMm, 127);
});

test('a hidden full-size line-art background gets its own print sheet', () => {
  const project = handcopyProject();
  project.placements.push({
    ...project.placements[0], id: 'line-board', assetId: 'line', role: 'middle',
    widthMm: 210, heightMm: 297, hidden: true, fullPage: false, includeInLineArt: true, isBackground: true,
  });
  const sheet = projectForLineArt(project).placements.find(item => item.id === 'line-board');
  assert.equal(sheet?.role, 'bottom');
  assert.equal(sheet?.fullPage, true);
  assert.equal(visiblePlacementsForVariant(project).some(item => item.id === 'line-board'), false);
});
