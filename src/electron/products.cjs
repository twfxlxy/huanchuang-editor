// 1.1.0 产品文件夹链路（Claude 写，2026-11-21）
// 产品文件夹 = 含「预设.decor.json」的文件夹（与“导出交付预设”的输出一致）。
// 发现顺序：程序根目录\产品\<任意名>\ → 记住打开过的产品（按 productId）→ 用户选的文件夹 / 拖进窗口的文件夹。
// 挪了位置：在 产品\ 里改名或换位置会自动跟上；挪到别处时先在常用位置自动找，找不到再让用户指一下。
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const PRODUCT_FILE = '预设.decor.json';
const PRODUCTS_DIR = '产品';
const MAX_PRESET_BYTES = 8 * 1024 * 1024;
const UUID = /^[a-f0-9-]{36}$/;

/** Folder the teacher sees: the launcher sits beside 程序文件\. */
function programRoot(exePath) {
  const dir = path.dirname(exePath);
  return path.basename(dir) === '程序文件' ? path.dirname(dir) : dir;
}

async function peekPreset(dir) {
  const file = path.join(dir, PRODUCT_FILE);
  const st = await fs.lstat(file);
  if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_PRESET_BYTES) throw new Error('预设不是普通文件或超过 8 MB');
  const raw = JSON.parse(await fs.readFile(file, 'utf8'));
  if (!['tianxing-decor-preset','tianxing-handcopy-preset'].includes(raw.format) || raw.version !== 1 || !UUID.test(raw.productId) || !raw.project || !Array.isArray(raw.project.assets)) throw new Error('预设格式或版本不支持');
  return raw;
}

function createProductRegistry({ registryFile, root, nativeImage, loadPresetFromDir }) {
  const productsDir = path.join(root, PRODUCTS_DIR);
  let cache = null;

  async function readRegistry() {
    if (cache) return cache;
    try { const raw = JSON.parse(await fs.readFile(registryFile, 'utf8')); cache = Array.isArray(raw.products) ? raw.products.filter(p => UUID.test(p.id) && typeof p.dir === 'string') : []; }
    catch { cache = []; }
    return cache;
  }
  async function writeRegistry(list) {
    cache = list;
    await fs.mkdir(path.dirname(registryFile), { recursive: true });
    const tmp = `${registryFile}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ version: 1, products: list }, null, 2));
    await fs.rename(tmp, registryFile);
  }
  async function remember(id, dir, name) {
    const list = (await readRegistry()).filter(p => p.id !== id);
    list.unshift({ id, dir, name, lastOpened: new Date().toISOString() });
    await writeRegistry(list.slice(0, 60));
  }

  async function scanProductsDir() {
    const found = [];
    let entries = [];
    try { entries = await fs.readdir(productsDir, { withFileTypes: true }); } catch { return found; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(productsDir, entry.name);
      try { const raw = await peekPreset(dir); found.push({ id: raw.productId, dir, name: raw.project.name || entry.name }); } catch {}
    }
    return found;
  }

  async function thumbnail(dir, raw) {
    const ref = raw.project.referenceImage?.file;
    if (typeof ref !== 'string' || path.isAbsolute(ref) || ref.split(/[\\/]/).includes('..')) return undefined;
    try {
      const image = nativeImage.createFromPath(path.join(dir, ref));
      if (image.isEmpty()) return undefined;
      const { width } = image.getSize();
      return image.resize({ width: Math.min(width, 420), quality: 'good' }).toDataURL();
    } catch { return undefined; }
  }

  /** Everything the start page shows. Products in 产品\ auto-heal remembered paths by productId. */
  async function list() {
    const scanned = await scanProductsDir();
    const registry = await readRegistry();
    let changed = false;
    for (const item of scanned) {
      const known = registry.find(p => p.id === item.id);
      if (known && path.resolve(known.dir) !== path.resolve(item.dir)) { known.dir = item.dir; changed = true; }
    }
    if (changed) await writeRegistry(registry);
    const out = [], seen = new Set();
    for (const item of scanned) {
      if (seen.has(item.id)) continue; seen.add(item.id);
      const raw = await peekPreset(item.dir).catch(() => null);
      out.push({ id: item.id, name: item.name, dir: item.dir, location: 'program', status: 'ok', thumbnail: raw ? await thumbnail(item.dir, raw) : undefined, lastOpened: registry.find(p => p.id === item.id)?.lastOpened });
    }
    for (const item of registry) {
      if (seen.has(item.id)) continue; seen.add(item.id);
      const raw = await peekPreset(item.dir).then(r => (r.productId === item.id ? r : null)).catch(() => null);
      out.push({ id: item.id, name: raw?.project.name || item.name, dir: item.dir, location: 'external', status: raw ? 'ok' : 'missing', thumbnail: raw ? await thumbnail(item.dir, raw) : undefined, lastOpened: item.lastOpened });
    }
    return out;
  }

  async function dirFor(id) {
    if (!UUID.test(id)) throw new Error('产品编号无效');
    const hit = (await list()).find(p => p.id === id);
    if (!hit) throw new Error('没有找到这个产品');
    if (hit.status !== 'ok') throw new Error(`产品「${hit.name}」不在原来的位置了，请点「重新找」`);
    return hit;
  }

  async function open(id) {
    const hit = await dirFor(id);
    const result = await loadPresetFromDir(hit.dir);
    const raw = await peekPreset(hit.dir);
    if (raw.productId !== id) throw new Error('产品文件夹里的产品已经换了，请重新打开');
    await remember(id, hit.dir, hit.name);
    return { ...result, product: { id, name: hit.name, dir: hit.dir } };
  }

  /** Register a folder chosen or dropped by the user. A folder of several products registers all of them. */
  async function register(dir) {
    const ids = [];
    try { const raw = await peekPreset(dir); await remember(raw.productId, dir, raw.project.name || path.basename(dir)); ids.push(raw.productId); }
    catch {
      let entries = [];
      try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch {}
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const sub = path.join(dir, entry.name);
        try { const raw = await peekPreset(sub); await remember(raw.productId, sub, raw.project.name || entry.name); ids.push(raw.productId); } catch {}
      }
    }
    return ids;
  }

  /** Look in the usual places for a moved product (same productId). */
  async function search(id, previousDir) {
    const home = os.homedir();
    const starts = [productsDir, root, path.dirname(root), path.join(home, 'Desktop'), path.join(home, '桌面'), path.join(home, 'Documents'), path.join(home, 'Downloads')];
    if (previousDir) { let up = path.dirname(previousDir); for (let i = 0; i < 3 && up && up !== path.dirname(up); i++, up = path.dirname(up)) starts.push(up); }
    const deadline = Date.now() + 4000, visited = new Set();
    let budget = 3000;
    const queue = [...new Set(starts.map(s => path.resolve(s)))].filter(s => fsSync.existsSync(s)).map(s => [s, 0]);
    while (queue.length && budget-- > 0 && Date.now() < deadline) {
      const [dir, depth] = queue.shift();
      if (visited.has(dir)) continue; visited.add(dir);
      try { const raw = await peekPreset(dir); if (raw.productId === id) return dir; } catch {}
      if (depth >= 3) continue;
      let entries = [];
      try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || ['node_modules', '程序文件', 'AppData', '$Recycle.Bin'].includes(entry.name)) continue;
        queue.push([path.join(dir, entry.name), depth + 1]);
      }
    }
    return null;
  }

  async function relocate(id, pickDirectory) {
    const registry = await readRegistry();
    const known = registry.find(p => p.id === id);
    const found = await search(id, known?.dir);
    if (found) { await remember(id, found, known?.name || path.basename(found)); return { id, dir: found, auto: true }; }
    const picked = await pickDirectory(`找一下「${known?.name || '这个产品'}」现在在哪个文件夹`);
    if (!picked) return null;
    const raw = await peekPreset(picked).catch(() => { throw new Error('这个文件夹里没有「预设.decor.json」，不是产品文件夹'); });
    if (raw.productId !== id) { await remember(raw.productId, picked, raw.project.name || path.basename(picked)); return { id: raw.productId, dir: picked, auto: false, different: true }; }
    await remember(id, picked, known?.name || raw.project.name); return { id, dir: picked, auto: false };
  }

  async function forget(id) { await writeRegistry((await readRegistry()).filter(p => p.id !== id)); }

  return { list, open, register, relocate, forget, productsDir };
}

module.exports = { createProductRegistry, programRoot, peekPreset, PRODUCT_FILE, PRODUCTS_DIR };
