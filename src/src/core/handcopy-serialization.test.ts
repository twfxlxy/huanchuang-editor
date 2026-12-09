import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handcopyProject } from './handcopy-fixtures.ts';
import { parseProject, serializeProject, validateProject } from './serialization.ts';

test('handcopy project fields serialize and old project files still load', () => {
  const project = handcopyProject();
  const parsed = parseProject(serializeProject(project));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.project.placements[0].role, 'bottom');
  assert.equal(parsed.project.placements[0].fullPage, true);
  assert.deepEqual(parsed.project.placements[0].home, { xMm: 0, yMm: 0 });
  assert.deepEqual(parsed.project.placements[0].marks, ['fold']);
  assert.equal(parsed.project.assets[0].lineArtAssetId, 'line');
  assert.equal(parsed.project.activeVariant, 'zh-girl');
  const legacy = { ...project, variants: undefined, activeVariant: undefined,
    placements: project.placements.map(({ role, variant, fullPage, home, marks, ...rest }) => rest),
    assets: project.assets.map(({ lineArtAssetId, ...rest }) => rest),
  };
  assert.equal(parseProject(JSON.stringify(legacy)).ok, true);
});

test('decor parser explicitly rejects the handcopy product wrapper', () => {
  const result = validateProject({ format: 'tianxing-handcopy-preset', version: 1, productId: '0'.repeat(36), project: {} });
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.errors[0], /这是手抄报编辑神器的产品/);
});

test('line art references and role fields are validated without changing old fields', () => {
  const raw = JSON.parse(serializeProject(handcopyProject()));
  raw.assets[0].lineArtAssetId = 'missing';
  const badLink = validateProject(raw);
  assert.equal(badLink.ok, false);
  if (!badLink.ok) assert.ok(badLink.errors.some(error => error.includes('线稿素材引用不存在')));
  const badRole = JSON.parse(serializeProject(handcopyProject()));
  badRole.placements[0].role = 'unknown';
  assert.equal(validateProject(badRole).ok, false);
});
