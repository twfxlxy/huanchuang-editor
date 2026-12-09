#!/usr/bin/env node
// 生成产品包（环创编辑神器 1.1.0 起；1.0.x 也能读）。Claude 写，2026-11-21。只用 Node 自带模块。
// 用法：node 生成产品包.cjs <产品文件夹>
// 产品文件夹里先放好：布局.json、素材\*.png（或 jpg）、可选的效果图。脚本写出 预设.decor.json。
// 已有 预设.decor.json 时保留原 productId（同一产品更新后，老师电脑上的作品仍归在一起）。
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const dir = path.resolve(process.argv[2] || '.');
const layoutFile = path.join(dir, '布局.json');
if (!fs.existsSync(layoutFile)) { console.error('缺少 布局.json，格式见 产品包规范.md'); process.exit(1); }
const L = JSON.parse(fs.readFileSync(layoutFile, 'utf8'));
const uid = p => `${p}-${crypto.randomUUID()}`;
function imageSize(file) {
  const b = fs.readFileSync(file);
  if (b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return { mime: 'image/png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) { let i = 2; while (i < b.length) { if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1], len = b.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { mime: 'image/jpeg', h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) }; i += 2 + len; } }
  throw new Error('不是 PNG / JPG：' + file);
}
const rel = f => { const r = f.replace(/\\/g, '/'); if (path.isAbsolute(r) || r.split('/').includes('..')) throw new Error('路径必须在产品文件夹内：' + f); if (!fs.existsSync(path.join(dir, r))) throw new Error('找不到文件：' + r); return r; };
const W = L.board.widthCm * 10, H = L.board.heightCm * 10;
const lib = uid('library'), est = { kind: 'reference', label: L.sizeNote || '效果图位置及尺寸估算，非现场实测；完整图片含透明边' };
const assets = new Map(), order = [];
function asset(file, suggestedWidthMm) {
  const r = rel(file); if (assets.has(r)) return assets.get(r);
  const s = imageSize(path.join(dir, r));
  const a = { id: uid('asset'), name: path.basename(r), libraryId: lib, mime: s.mime, pixelWidth: s.w, pixelHeight: s.h, sizeBasis: 'full-image', suggestedWidthMm, dimensionSource: { ...est }, file: r };
  assets.set(r, a); order.push(r); return a;
}
const placements = [];
if (L.background) {
  const a = asset(L.background, W); const ratio = a.pixelWidth / a.pixelHeight, board = W / H;
  const crop = Math.abs(ratio - board) < 1e-6 ? undefined : ratio > board ? { x: (1 - board / ratio) / 2, y: 0, width: board / ratio, height: 1 } : { x: 0, y: (1 - ratio / board) / 2, width: 1, height: ratio / board };
  const r = crop ? a.pixelWidth * crop.width / (a.pixelHeight * crop.height) : ratio;
  placements.push({ id: uid('placement'), assetId: a.id, xMm: 0, yMm: 0, widthMm: W, heightMm: W / r, zIndex: 0, isBackground: true, locked: true, aspectLocked: true, ...(crop ? { crop } : {}), dimensionSource: { kind: 'reference', label: '背景，仅供屏幕预览，默认不打印' } });
}
for (const it of L.items || []) {
  const w = it.widthCm * 10, a = asset(it.file, w), h = w * a.pixelHeight / a.pixelWidth;
  const x = Math.min(Math.max(it.xCm * 10, 0), W - w), y = Math.min(Math.max(it.yCm * 10, 0), H - h);
  if (w > W || h > H) throw new Error(`${it.file} 比画布还大`);
  placements.push({ id: uid('placement'), assetId: a.id, xMm: x, yMm: y, widthMm: w, heightMm: h, zIndex: placements.length, ...(it.rotationDeg ? { rotationDeg: it.rotationDeg } : {}), locked: false, aspectLocked: true, dimensionSource: { ...est } });
}
for (const f of L.library || []) asset(f, (L.libraryWidthCm || 25) * 10);
let ref;
if (L.reference) { const r = rel(L.reference), s = imageSize(path.join(dir, r)); ref = { id: uid('reference'), name: path.basename(r), mime: s.mime, pixelWidth: s.w, pixelHeight: s.h, file: r }; }
const out = path.join(dir, '预设.decor.json');
let productId = crypto.randomUUID();
if (fs.existsSync(out)) { try { const old = JSON.parse(fs.readFileSync(out, 'utf8')); if (/^[a-f0-9-]{36}$/.test(old.productId)) productId = old.productId; } catch {} }
const now = new Date().toISOString();
const project = { schemaVersion: 2, id: uid('project'), name: L.name, surface: { id: uid('surface'), spaceKey: L.spaceKey || 'classroom', functionKey: L.functionKey || 'theme', ...(L.presetKey ? { presetKey: L.presetKey } : {}), widthMm: W, heightMm: H, dimensionSource: { kind: 'reference', label: L.boardNote || `按 ${L.board.widthCm}×${L.board.heightCm} cm 估算，非实测` }, overflowMm: 0 },
  workKind: L.workKind || 'decor', printSettings: { paperId: 'a4', paperLabel: 'A4', widthMm: 210, heightMm: 297, marginMm: 5, gapMm: 3, allowRotation: true },
  libraries: [{ id: lib, name: L.libraryName || `${L.name}单件`, assetIds: order.map(r => assets.get(r).id) }], assets: order.map(r => assets.get(r)), placements, createdAt: now, updatedAt: now, activeLibraryId: lib, ...(ref ? { referenceImage: ref } : {}) };
fs.writeFileSync(out, JSON.stringify({ format: 'tianxing-decor-preset', version: 1, productId, project }, null, 2));
console.log(`已写出 ${out}\n  ${order.length} 个素材，${placements.length} 处摆放，productId ${productId}`);
