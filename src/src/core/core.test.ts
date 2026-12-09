import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addPlacement, checkGeometry, commitHistory, createHistory, createProject, duplicatePlacement,
  importAssets, movePlacement, parseProject, proposeAutoLayout, redoHistory, resizePlacement,
  serializeProject, setSurfaceSize, undoHistory, validateProject,
} from './index.ts';
import type { ImportedImage, Project } from './contracts.ts';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1WQAAAAASUVORK5CYII=';
function image(id = 'image-1', width = 1, height = 1): ImportedImage {
  return { id, name: `${id}.png`, relativePath: `${id}.png`, mime: 'image/png', dataUrl: PNG, pixelWidth: width, pixelHeight: height };
}
function projectWithImage(width = 1, height = 1): Project {
  const imported = importAssets(setSurfaceSize(createProject(), 600, 800), [image('test', width, height)]);
  return addPlacement(imported.project, imported.addedAssetIds[0], { xMm: 30, yMm: 40 });
}

test('centimetre edits preserve original ratio and reject invalid dimensions', () => {
  const project = projectWithImage(2, 1);
  const id = project.placements[0].id;
  const resized = resizePlacement(project, id, 'width', 300);
  assert.equal(resized.placements[0].heightMm, 150);
  assert.equal(resized.placements[0].xMm, 30);
  assert.equal(resized.placements[0].dimensionSource.kind, 'user-input');
  assert.equal(resized.assets, project.assets);
  assert.equal(resizePlacement(project, id, 'height', 125).placements[0].widthMm, 250);
  for (const invalid of [0, -1, Number.NaN, Infinity]) assert.throws(() => resizePlacement(project, id, 'width', invalid));
});

test('changing wall dimensions does not resize or move images and reports exact overflow', () => {
  const project = projectWithImage();
  const resized = setSurfaceSize(project, 100, 100);
  assert.equal(resized.placements, project.placements);
  const issues = checkGeometry(resized);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].code, 'outside-surface');
  assert.deepEqual(issues[0].overflowMm, { left: 0, top: 0, right: 140, bottom: 150 });
  const moved = movePlacement(project, project.placements[0].id, { xMm: -12, yMm: -23 });
  assert.equal(checkGeometry(moved)[0].overflowMm?.left, 12);
  assert.equal(checkGeometry(moved)[0].overflowMm?.top, 23);
});

test('imports use reference sizes, cap both surface axes, and report individual failures', () => {
  const base = setSurfaceSize(createProject(), 200, 100);
  const imported = importAssets(base, [image('portrait', 1, 4), { ...image('bad'), pixelWidth: 0 }]);
  assert.equal(imported.addedAssetIds.length, 1);
  assert.equal(imported.rejected.length, 1);
  const asset = imported.project.assets[0];
  assert.equal(asset.sizeBasis, 'full-image');
  assert.equal(asset.dimensionSource.kind, 'reference');
  assert.ok(asset.suggestedWidthMm <= 70);
  assert.ok(asset.suggestedWidthMm * 4 <= 35);
});

test('cumulative import budget keeps accepted assets and individually reports excess images', () => {
  const first = importAssets(createProject(), [image('one')]);
  const imported = importAssets(first.project, [image('two'), image('three')], { maxEmbeddedImageCharacters: PNG.length * 2 });
  assert.deepEqual(imported.project.assets.map((asset) => asset.id), ['one', 'two']);
  assert.deepEqual(imported.addedAssetIds, ['two']);
  assert.equal(imported.rejected[0].name, 'three.png');
  assert.match(imported.rejected[0].reason, /保存容量/);
  assert.equal(first.project.assets.length, 1);
});

test('history supports undo/redo and rebranching while sharing original image contents', () => {
  const project = projectWithImage();
  let history = createHistory(project);
  const moved = movePlacement(project, project.placements[0].id, { xMm: 80, yMm: 90 });
  history = commitHistory(history, moved);
  assert.equal(history.past[0].assets, history.present.assets);
  assert.equal(history.past[0].assets[0], history.present.assets[0]);
  history = undoHistory(history);
  assert.equal(history.present, project);
  history = redoHistory(history);
  assert.equal(history.present, moved);
  history = undoHistory(history);
  history = commitHistory(history, duplicatePlacement(project, project.placements[0].id));
  assert.equal(history.future.length, 0);
  assert.equal(history.present.placements.length, 2);
  assert.equal(history.present.assets.length, 1);
});

test('auto layout is deterministic, bounded, spaced, and preserves dimensions and source', () => {
  let project = projectWithImage();
  project = resizePlacement(project, project.placements[0].id, 'width', 100);
  for (let i = 0; i < 7; i++) project = duplicatePlacement(project, project.placements[0].id);
  const original = JSON.stringify(project);
  const first = proposeAutoLayout(project, { marginMm: 20, gapMm: 15 });
  const second = proposeAutoLayout(project, { marginMm: 20, gapMm: 15 });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  if (!first.ok || !second.ok) return;
  assert.deepEqual(first.project.placements, second.project.placements);
  assert.equal(checkGeometry(first.project).length, 0);
  assert.equal(JSON.stringify(project), original);
  for (const placed of first.project.placements) {
    const before = project.placements.find((item) => item.id === placed.id)!;
    assert.equal(placed.widthMm, before.widthMm);
    assert.equal(placed.heightMm, before.heightMm);
    assert.deepEqual(placed.dimensionSource, before.dimensionSource);
    assert.ok(placed.xMm >= 20 && placed.yMm >= 20);
  }
  for (let i = 0; i < first.project.placements.length; i++) for (let j = i + 1; j < first.project.placements.length; j++) {
    const a = first.project.placements[i], b = first.project.placements[j];
    assert.ok(a.xMm + a.widthMm + 15 <= b.xMm + 0.001 || b.xMm + b.widthMm + 15 <= a.xMm + 0.001
      || a.yMm + a.heightMm + 15 <= b.yMm + 0.001 || b.yMm + b.heightMm + 15 <= a.yMm + 0.001);
  }
});

test('original 400 cm example fails with 30 cm sides and fits with 10 cm sides', () => {
  let project = setSurfaceSize(createProject(), 4000, 1200);
  const inputs = [image('left', 1000, 800), image('center', 1500, 800), image('right', 1100, 800)];
  project = importAssets(project, inputs).project;
  for (const [index, width] of [1000, 1500, 1100].entries()) {
    project = addPlacement(project, inputs[index].id);
    project = resizePlacement(project, project.placements.at(-1)!.id, 'width', width);
  }
  const failed = proposeAutoLayout(project, { marginMm: 300, gapMm: 100 });
  assert.equal(failed.ok, false);
  assert.equal(proposeAutoLayout(project, { marginMm: 100, gapMm: 100 }).ok, true);
  assert.deepEqual(project.placements.map((item) => item.widthMm), [1000, 1500, 1100]);
});

test('oversized and infeasible arrangements fail without returning a partially modified project', () => {
  let project = projectWithImage();
  const id = project.placements[0].id;
  project = resizePlacement(project, id, 'width', 900);
  const before = JSON.stringify(project);
  const failed = proposeAutoLayout(project);
  assert.equal(failed.ok, false);
  if (!failed.ok) { assert.equal(failed.reason, 'oversized'); assert.deepEqual(failed.unplacedIds, [id]); }
  assert.equal(JSON.stringify(project), before);
  assert.equal('project' in failed, false);
  assert.equal(proposeAutoLayout(createProject()).ok, false);
  assert.equal(proposeAutoLayout(project, { marginMm: -1 }).ok, false);
});

test('serialization preserves geometry and original pixels with no temporary paths', () => {
  let project = projectWithImage();
  project = movePlacement(project, project.placements[0].id, { xMm: -15, yMm: 40 });
  const saved = serializeProject(project);
  assert.ok(saved.includes(PNG));
  assert.ok(!saved.includes('blob:'));
  const result = parseProject(saved);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.project, project);
  assert.equal(result.warnings.length, 1);
});

test('corrupt saves, missing references, duplicate IDs and incompatible aspect ratios are rejected', () => {
  const project = projectWithImage();
  assert.equal(parseProject('{broken').ok, false);
  assert.equal(validateProject({ ...project, schemaVersion: 99 }).ok, false);
  assert.equal(validateProject({ ...project, assets: [{ ...project.assets[0], dataUrl: 'blob:temporary' }] }).ok, false);
  assert.equal(validateProject({ ...project, assets: [{ ...project.assets[0], pixelWidth: 99 }] }).ok, false);
  assert.equal(validateProject({ ...project, assets: [...project.assets, ...project.assets] }).ok, false);
  assert.equal(validateProject({ ...project, placements: [{ ...project.placements[0], assetId: 'missing' }] }).ok, false);
  assert.equal(validateProject({ ...project, placements: [{ ...project.placements[0], widthMm: -1 }] }).ok, false);
  assert.equal(validateProject({ ...project, placements: [{ ...project.placements[0], heightMm: 20 }] }).ok, false);
  assert.equal(validateProject({ ...project, assets: [{ ...project.assets[0], id: '\"><img src=x>' }] }).ok, false);
  assert.equal(validateProject({ ...project, placements: [{ ...project.placements[0], xMm: Number.NaN }] }).ok, false);
  assert.equal(validateProject({ ...project, surface: { ...project.surface, widthMm: 0 } }).ok, false);
});
