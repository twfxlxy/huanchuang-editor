import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { handcopyProject } from './handcopy-fixtures.ts';
import { planPrint } from './printing.ts';
import { validatePrintPlan } from './manual-print.ts';
import { directPrintPlacements, projectForLineArt } from './variants.ts';
import { buildPrintPdf } from '../printing/pdf-export.ts';

test('full-page bottom gets a dedicated 100% page and clip pieces use the ordinary page planner', async () => {
  const base = handcopyProject();
  const project = { ...base, placements: base.placements.map(item => item.id === 'bottom' ? { ...item, widthMm: 210, heightMm: 297 } : item) };
  const result = planPrint(project);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.plan.pages[0].fullPage, true);
  assert.deepEqual([result.plan.pages[0].items[0].xMm, result.plan.pages[0].items[0].yMm,
    result.plan.pages[0].items[0].widthMm, result.plan.pages[0].items[0].heightMm], [0, 0, 210, 297]);
  assert.ok(result.plan.pages.slice(1).every(page => !page.fullPage));
  assert.equal(validatePrintPlan(result.plan, project).valid, true);
  const bytes = await buildPrintPdf(project, result.plan, async () => null);
  const pdf = await PDFDocument.load(bytes);
  assert.equal(pdf.getPageCount(), result.plan.pages.length);
  assert.ok(Math.abs(pdf.getPages()[0].getWidth() - 210 * 72 / 25.4) < 1e-6);
  assert.ok(Math.abs(pdf.getPages()[0].getHeight() - 297 * 72 / 25.4) < 1e-6);
});

test('line-art project maps each printable placement to its lineArtAssetId', () => {
  const lineArt = projectForLineArt(handcopyProject()), result = planPrint(lineArt);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.plan.selectedPlacementIds, ['girl-card', 'boy-card', 'en-card']);
  assert.ok(result.plan.pages.flatMap(page => page.items).every(item => item.assetId === 'line'));
});

test('registered scenery and seasonal outlines print at their original geometry', () => {
  const project = handcopyProject();
  const replacement = project.placements.find(item => item.role === 'replacement')!;
  replacement.includeInLineArt = true;
  const scene = { ...project.placements[3], id: 'scene', assetId: 'line', hidden: true, includeInLineArt: true };
  project.placements.push(scene);
  assert.ok(!directPrintPlacements(project, 'en').some(item => item.id === scene.id));
  const line = projectForLineArt(project);
  for (const original of [scene, replacement]) {
    const actual = line.placements.find(item => item.id === original.id)!;
    assert.equal(actual.assetId, 'line');
    assert.equal(actual.hidden, false);
    assert.equal(actual.xMm, original.xMm);
    assert.equal(actual.widthMm, original.widthMm);
  }
});
