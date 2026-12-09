import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handcopyProject } from './handcopy-fixtures.ts';
import { createProject } from './project.ts';
import { planPrint } from './printing.ts';
import { directPrintPlacements, setActiveVariant, toggleReplacement } from './variants.ts';
import { returnPlacementsHome, snapDeltaToHome } from './handcopy-ux.ts';

test('switching language and figure preserves every arranged coordinate', () => {
  const project = handcopyProject();
  project.placements[1]!.xMm = 24;
  project.placements[1]!.yMm = 31;
  const before = project.placements.map(({ id, xMm, yMm, widthMm, heightMm }) => ({ id, xMm, yMm, widthMm, heightMm }));
  const switched = setActiveVariant(project, 'en-boy');
  assert.deepEqual(switched.placements.map(({ id, xMm, yMm, widthMm, heightMm }) => ({ id, xMm, yMm, widthMm, heightMm })), before);
  assert.equal(switched.activeVariant, 'en-boy');
});

test('home snapping accepts a drag under 4 mm and leaves the exact boundary alone', () => {
  const piece = { xMm: 10, yMm: 10, home: { xMm: 10, yMm: 10 } };
  assert.deepEqual(snapDeltaToHome(piece, { xMm: 2, yMm: 2 }), { snapped: true, delta: { xMm: 0, yMm: 0 } });
  assert.equal(snapDeltaToHome(piece, { xMm: 4, yMm: 0 }).snapped, false);
  assert.equal(snapDeltaToHome(piece, { xMm: 2.9, yMm: 2.9 }).snapped, false);
});

test('return home restores only selected movable pieces and can restore the complete board', () => {
  const project = handcopyProject();
  const piece = project.placements.find(item => item.id === 'girl-card')!;
  piece.xMm = 33; piece.yMm = 44; piece.home = { xMm: 20, yMm: 20 };
  const other = project.placements.find(item => item.id === 'boy-card')!;
  other.xMm = 55; other.yMm = 66; other.home = { xMm: 30, yMm: 20 };
  const selected = returnPlacementsHome(project, ['girl-card']);
  assert.deepEqual([selected.placements[1]!.xMm, selected.placements[1]!.yMm], [20, 20]);
  assert.deepEqual([selected.placements[2]!.xMm, selected.placements[2]!.yMm], [55, 66]);
  const all = returnPlacementsHome(selected);
  assert.deepEqual([all.placements[2]!.xMm, all.placements[2]!.yMm], [30, 20]);
});

test('activating a replacement covers its target and toggling it off restores the target', () => {
  const project = handcopyProject();
  const target = { ...project.placements[1]!, id: 'poem', hidden: false };
  const replacement = { ...project.placements[4]!, id: 'replace-a', hidden: true, replacementTarget: 'poem', replacementHideIds: ['poem'] };
  const alternate = { ...replacement, id: 'replace-b' };
  const prepared = { ...project, placements: [target, replacement, alternate] };
  const on = toggleReplacement(prepared, 'replace-a');
  assert.equal(on.placements.find(item => item.id === 'poem')?.hidden, true);
  assert.equal(on.placements.find(item => item.id === 'replace-a')?.hidden, false);
  assert.equal(on.placements.find(item => item.id === 'replace-b')?.hidden, true);
  const off = toggleReplacement(on, 'replace-a');
  assert.equal(off.placements.find(item => item.id === 'poem')?.hidden, false);
  assert.equal(off.placements.find(item => item.id === 'replace-a')?.hidden, true);
});

test('full color set includes both figures and hidden replacement cards; reference images never become print pieces', () => {
  const project = handcopyProject();
  assert.deepEqual(directPrintPlacements(project, 'zh').map(item => item.id), ['bottom', 'girl-card', 'boy-card', 'replacement-card']);
  assert.deepEqual(directPrintPlacements(project, 'en').map(item => item.id), ['bottom', 'en-card']);
  const printProject = { ...createProject(), ...project, placements: [project.placements[1]!], referenceImage: { id: 'effect', name: '效果图.png', mime: 'image/png' as const, dataUrl: project.assets[0]!.dataUrl, pixelWidth: 1, pixelHeight: 1 } };
  const result = planPrint(printProject, { selectedPlacementIds: ['girl-card'] });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.plan.selectedPlacementIds, ['girl-card']);
    assert.deepEqual(result.plan.pages.flatMap(page => page.items.map(item => item.placementId)), ['girl-card']);
  }
});
