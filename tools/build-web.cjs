#!/usr/bin/env node
// 组装「网页版」：把界面构建结果（src/dist）、网页版宿主（web/web-host.js）和产品打成一个能双击打开的文件夹。
// 用法：node tools/build-web.cjs <界面构建目录 dist> <输出文件夹> [产品文件夹 ...]
//   输出：<输出文件夹>/环创编辑神器.html  +  data/products.js（有产品时）
// 只用 Node 自带模块。输出文件夹必须不存在，避免覆盖。
const fs = require('node:fs'), path = require('node:path');
const [dist, out, ...productDirs] = process.argv.slice(2);
if (!dist || !out) { console.error('用法：node tools/build-web.cjs <dist> <输出文件夹> [产品文件夹 ...]'); process.exit(2); }
if (fs.existsSync(out)) { console.error('输出文件夹已存在，请换一个新名字：' + out); process.exit(1); }

const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const jsSrc = /<script[^>]*type="module"[^>]*src="([^"]+)"[^>]*><\/script>/.exec(html);
const cssHref = /<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/.exec(html);
if (!jsSrc || !cssHref) throw new Error('dist/index.html 里没找到脚本或样式');
const js = fs.readFileSync(path.join(dist, jsSrc[1]), 'utf8');
const css = fs.readFileSync(path.join(dist, cssHref[1]), 'utf8');
if (/<\/script/i.test(js)) throw new Error('脚本里含有 </script，无法内联');
if (/import\(|new Worker|import\.meta/.test(js)) throw new Error('脚本里有动态加载，离线单文件无法运行，请检查构建');
const host = fs.readFileSync(path.join(__dirname, '..', 'web', 'web-host.js'), 'utf8');

function imageSize(file) {
  const b = fs.readFileSync(file);
  if (b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return { mime: 'image/png', w: b.readUInt32BE(16), h: b.readUInt32BE(20), b };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1], len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { mime: 'image/jpeg', h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7), b };
      i += 2 + len;
    }
  }
  throw new Error('不是 PNG / JPG：' + file);
}

const products = [];
for (const dir of productDirs) {
  const raw = JSON.parse(fs.readFileSync(path.join(dir, '预设.decor.json'), 'utf8'));
  if (!['tianxing-decor-preset', 'tianxing-handcopy-preset'].includes(raw.format) || raw.version !== 1) throw new Error(dir + '：预设格式不支持');
  const items = [...raw.project.assets, ...(raw.project.referenceImage ? [raw.project.referenceImage] : [])];
  for (const a of items) {
    const rel = String(a.file).replace(/\\/g, '/');
    if (path.isAbsolute(rel) || rel.split('/').includes('..')) throw new Error(dir + '：素材路径无效 ' + rel);
    const s = imageSize(path.join(dir, rel));
    if (a.pixelWidth && (s.w !== a.pixelWidth || s.h !== a.pixelHeight)) throw new Error(`${dir}：尺寸不匹配 ${rel}（预设 ${a.pixelWidth}×${a.pixelHeight}，实际 ${s.w}×${s.h}）`);
    a.dataUrl = `data:${s.mime};base64,${s.b.toString('base64')}`; delete a.file;
  }
  products.push({ id: raw.productId, name: raw.project.name, format: raw.format, content: JSON.stringify(raw.project), thumbnail: raw.project.referenceImage ? raw.project.referenceImage.dataUrl : undefined });
  console.log('产品：' + raw.project.name + '，' + items.length + ' 张图');
}

fs.mkdirSync(out, { recursive: true });
let dataTag = '';
if (products.length) {
  fs.mkdirSync(path.join(out, 'data'));
  const body = products.map(p => `(window.__HC_BUILTIN_PRODUCTS__=window.__HC_BUILTIN_PRODUCTS__||[]).push(${JSON.stringify(p)});`).join('\n');
  fs.writeFileSync(path.join(out, 'data', 'products.js'), '// 网页版自带的产品（图片已内嵌）。由 tools/build-web.cjs 生成，请勿手改。\n' + body + '\n');
  dataTag = '<script src="data/products.js"></script>\n    ';
}
const page = html
  .replace(/\s*<meta http-equiv="Content-Security-Policy"[^>]*>/, '')
  .replace(/<title>[^<]*<\/title>/, '<title>环创编辑神器 · 网页版</title>')
  .replace(jsSrc[0], () => `${dataTag}<script>\n${host}\n</script>\n    <script type="module">\n${js}\n</script>`)
  .replace(cssHref[0], () => `<style>\n${css}\n</style>`);
fs.writeFileSync(path.join(out, '环创编辑神器.html'), page);
console.log('完成：' + path.join(out, '环创编辑神器.html'));
