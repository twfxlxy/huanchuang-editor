#!/usr/bin/env node
// 检查产品包：程序能不能原样打开它。Claude 写，2026-11-21。只用 Node 自带模块。
// 用法：node 检查产品包.cjs <产品文件夹>       （可一次给多个，或给「产品」总文件夹）
// 退出码 0 = 全部通过；1 = 有问题（逐条列出）。
const fs = require('node:fs'), path = require('node:path');
function size(file) { const b = fs.readFileSync(file); if (b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return [b.readUInt32BE(16), b.readUInt32BE(20)]; if (b[0] === 0xff && b[1] === 0xd8) { let i = 2; while (i < b.length) { if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1], len = b.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + len; } } return null; }
function check(dir) {
  const errs = [], warns = [], file = path.join(dir, '预设.decor.json');
  if (!fs.existsSync(file)) return { errs: ['没有 预设.decor.json'], warns };
  const st = fs.statSync(file); if (st.size > 8 * 1024 * 1024) errs.push('预设.decor.json 超过 8 MB');
  let raw; try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return { errs: ['预设.decor.json 不是有效 JSON：' + e.message], warns }; }
  if (!['tianxing-decor-preset','tianxing-handcopy-preset'].includes(raw.format) || raw.version !== 1) errs.push('format/version 应为已支持的预设格式 / 1');
  if (!/^[a-f0-9-]{36}$/.test(raw.productId || '')) errs.push('productId 应为小写 UUID');
  const p = raw.project || {}; if (p.schemaVersion !== 2) errs.push('project.schemaVersion 应为 2');
  const W = p.surface?.widthMm, H = p.surface?.heightMm, over = p.surface?.overflowMm || 0;
  if (!(W > 0 && H > 0 && W <= 20000 && H <= 20000)) errs.push('画布尺寸无效（1～2000 cm）');
  const ids = new Set(), dup = id => { if (ids.has(id)) errs.push('id 重复：' + id); ids.add(id); };
  const assets = new Map(); let total = 0;
  if (!Array.isArray(p.assets) || p.assets.length > 300) errs.push('assets 缺失或超过 300 个');
  for (const a of [...(p.assets || []), ...(p.referenceImage ? [p.referenceImage] : [])]) {
    dup(a.id);
    if (typeof a.file !== 'string' || path.isAbsolute(a.file) || a.file.split(/[\\/]/).includes('..')) { errs.push(`${a.name}：file 必须是产品文件夹内的相对路径`); continue; }
    const f = path.join(dir, a.file); if (!fs.existsSync(f)) { errs.push('缺少文件：' + a.file); continue; }
    const bytes = fs.statSync(f).size; total += bytes; if (bytes > 40 * 1024 * 1024) errs.push(a.file + ' 超过 40 MB');
    const s = size(f); if (!s) errs.push(a.file + ' 不是 PNG / JPG'); else if (s[0] !== a.pixelWidth || s[1] !== a.pixelHeight) errs.push(`${a.file} 实际 ${s[0]}×${s[1]}，预设写的 ${a.pixelWidth}×${a.pixelHeight}`);
    if (a !== p.referenceImage) assets.set(a.id, a);
  }
  for (const a of p.assets || []) if (a.lineArtAssetId && !assets.has(a.lineArtAssetId)) errs.push(`${a.name}：lineArtAssetId 指向不存在的素材`);
  for (const a of p.assets || []) if (a.lineArtPpi !== undefined && !(Number.isFinite(a.lineArtPpi) && a.lineArtPpi >= 36 && a.lineArtPpi <= 2400)) errs.push(`${a.name}：lineArtPpi 应在 36–2400 之间`);
  if (total > 160 * 1024 * 1024) errs.push(`图片合计 ${(total / 1048576).toFixed(0)} MB，超过 160 MB`);
  for (const lib of p.libraries || []) { dup(lib.id); for (const id of lib.assetIds || []) if (!assets.has(id)) errs.push(`素材库 ${lib.name} 引用了不存在的素材 ${id}`); }
  let bg = 0;
  for (const q of p.placements || []) {
    dup(q.id); const a = assets.get(q.assetId); if (!a) { errs.push('摆放引用了不存在的素材：' + q.assetId); continue; }
    const c = q.crop || { width: 1, height: 1 }, expect = q.widthMm * a.pixelHeight * c.height / (a.pixelWidth * c.width);
    if (Math.abs(q.heightMm - expect) > 0.001) errs.push(`${a.name}：高度与原图比例不一致（应为 ${expect.toFixed(4)} mm）`);
    if (q.aspectLocked !== true) errs.push(`${a.name}：aspectLocked 必须为 true`);
    if (q.role !== undefined && !['bottom','middle','card','span','replacement'].includes(q.role)) errs.push(`${a.name}：role 无效`);
    if (q.fullPage && q.role !== 'bottom') errs.push(`${a.name}：fullPage 只能用于 bottom`);
    if (q.role === 'replacement' && !q.hidden) errs.push(`${a.name}：replacement 必须从画布隐藏`);
    if (q.isBackground) { bg++; if (!q.locked) warns.push(`${a.name}：背景建议同时 locked`); continue; }
    const r = (q.rotationDeg || 0) * Math.PI / 180, bw = q.widthMm * Math.abs(Math.cos(r)) + q.heightMm * Math.abs(Math.sin(r)), bh = q.widthMm * Math.abs(Math.sin(r)) + q.heightMm * Math.abs(Math.cos(r));
    const x = q.xMm + (q.widthMm - bw) / 2, y = q.yMm + (q.heightMm - bh) / 2;
    if (x < -over - 0.001 || y < -over - 0.001 || x + bw > W + over + 0.001 || y + bh > H + over + 0.001) warns.push(`${a.name}：伸出画布（程序会提示“超出”）`);
  }
  if (raw.format === 'tianxing-handcopy-preset') {
    const variants = p.variants || [];
    if (variants.length !== 4 || !variants.some(v => v.id === p.activeVariant)) errs.push('手抄报预设应包含四个有效版本和当前版本');
    for (const v of variants) {
      const pieces = (p.placements || []).filter(q => {
        if (q.hidden || q.role === 'replacement') return false;
        const lang = !q.variant || q.variant.lang === 'both' || q.variant.lang === v.lang;
        const figure = !q.variant || q.variant.figure === 'none' || q.variant.figure === v.figure;
        return lang && figure;
      });
      if (pieces.filter(q => q.fullPage && q.role === 'bottom').length !== 1) errs.push(`${v.label}：应有且仅有一张整页底纸`);
    }
  }
  if (!p.referenceImage) warns.push('没有效果图（referenceImage），老师无法对照原版');
  return { errs, warns, name: p.name, n: (p.placements || []).length, bg, total };
}
const targets = process.argv.slice(2).map(a => path.resolve(a)); if (!targets.length) targets.push(process.cwd());
const dirs = []; for (const t of targets) { if (fs.existsSync(path.join(t, '预设.decor.json'))) dirs.push(t); else for (const e of fs.readdirSync(t, { withFileTypes: true })) if (e.isDirectory() && fs.existsSync(path.join(t, e.name, '预设.decor.json'))) dirs.push(path.join(t, e.name)); }
if (!dirs.length) { console.error('没有找到产品文件夹（应含 预设.decor.json）'); process.exit(1); }
let bad = 0;
for (const d of dirs) { const r = check(d); bad += r.errs.length ? 1 : 0; console.log(`${r.errs.length ? '✗' : '✓'} ${d}\n  ${r.name || ''}：${r.n ?? 0} 处摆放${r.bg ? `（含背景 ${r.bg}）` : ''}，图片 ${((r.total || 0) / 1048576).toFixed(1)} MB`); for (const e of r.errs) console.log('  错误：' + e); for (const w of r.warns) console.log('  提醒：' + w); }
process.exit(bad ? 1 : 0);
