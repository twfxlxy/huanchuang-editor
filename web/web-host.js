/*
 * 环创编辑神器 · 网页版宿主（web-host.js）
 *
 * Windows 版由 C# 外壳给界面提供 window.desktop 接口（读产品、存作品、存文件）。
 * 网页版没有外壳，这个文件用浏览器自带的能力实现同一套接口：
 *   - 产品：网页版自带的产品（data/products.js）+ 老师用「打开产品文件夹」选进来的产品
 *   - 作品：存在浏览器的 IndexedDB 里；浏览器不允许时退回内存，并提醒老师另存备份
 *   - 文件：打开用文件选择框，保存 / 导出一律走浏览器下载
 * 不联网，不上传任何东西。界面代码（src/）和 Windows 版完全相同。
 */
(function () {
  'use strict';

  // ---------- 小工具 ----------
  if (!window.crypto) throw new Error('浏览器太旧，请换 Chrome、Edge 或 Safari 新版本。');
  if (!crypto.randomUUID) {
    crypto.randomUUID = function () {
      const b = crypto.getRandomValues(new Uint8Array(16));
      b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
      const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    };
  }
  const IMAGE = /\.(png|jpe?g)$/i;
  const MAX_COUNT = 300, MAX_IMAGE_BYTES = 40 * 1024 * 1024, MAX_BATCH_BYTES = 160 * 1024 * 1024;
  const PRESET_FORMATS = ['tianxing-decor-preset', 'tianxing-handcopy-preset'];
  const byPath = (a, b) => a.localeCompare(b, 'zh-CN', { numeric: true });
  const safeName = name => String(name || '未命名').replace(/[\\/:*?"<>|\r\n]+/g, '_').trim().slice(0, 100) || '未命名';

  function readAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error(`${file.name}：文件无法读取。`));
      reader.readAsDataURL(file);
    });
  }
  function decode(dataUrl, label) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`${label}：图片无法解码。`));
      img.src = dataUrl;
    });
  }
  const mimeOf = name => /\.png$/i.test(name) ? 'image/png' : 'image/jpeg';
  const withMime = (dataUrl, mime) => dataUrl.replace(/^data:[^;,]*;/, `data:${mime};`);

  function chooseFiles({ accept = '', multiple = false, directory = false } = {}) {
    return new Promise(resolve => {
      const input = document.createElement('input');
      input.type = 'file'; input.multiple = multiple;
      if (accept) input.accept = accept;
      if (directory) input.setAttribute('webkitdirectory', '');
      input.style.display = 'none';
      document.body.append(input);
      const done = files => { input.remove(); resolve(files); };
      input.addEventListener('change', () => done(Array.from(input.files || [])), { once: true });
      input.addEventListener('cancel', () => done([]), { once: true });
      input.click();
    });
  }
  function download(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.style.display = 'none';
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return { path: filename };
  }
  function dataUrlBytes(dataUrl) {
    const m = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
    if (!m) throw new Error('素材图片无效');
    const bin = atob(m[2]), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return { mime: m[1], bytes: out };
  }
  async function thumbnailOf(dataUrl) {
    try {
      const img = await decode(dataUrl, '缩略图');
      const scale = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * scale)); c.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.85);
    } catch { return undefined; }
  }

  // ---------- 存储：IndexedDB，失败时退回内存 ----------
  const STORES = ['summaries', 'contents', 'settings', 'products', 'productContents'];
  const memory = Object.fromEntries(STORES.map(n => [n, new Map()]));
  let dbPromise = null, warned = false;
  function warnStorage() {
    if (warned) return; warned = true;
    const show = () => {
      const bar = document.createElement('div');
      bar.setAttribute('role', 'alert');
      bar.style.cssText = 'position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:100000;max-width:min(680px,92vw);background:#b3261e;color:#fff;padding:10px 40px 10px 14px;border-radius:10px;font:14px/1.5 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.25)';
      bar.textContent = '这个浏览器不允许网页版在本机保存作品，关掉页面后改动会丢失。建议换 Chrome 或 Edge 打开；或者随时点「文件 → 另存为作品文件」备份。';
      const x = document.createElement('button');
      x.textContent = '×'; x.setAttribute('aria-label', '关闭提示');
      x.style.cssText = 'position:absolute;right:8px;top:6px;background:none;border:0;color:#fff;font-size:20px;cursor:pointer';
      x.onclick = () => bar.remove(); bar.append(x); document.body.append(bar);
    };
    if (document.body) show(); else document.addEventListener('DOMContentLoaded', show, { once: true });
  }
  function openDb() {
    return new Promise((resolve, reject) => {
      let request;
      try { request = indexedDB.open('huanchuang-web', 1); } catch (error) { reject(error); return; }
      request.onupgradeneeded = () => { for (const n of STORES) if (!request.result.objectStoreNames.contains(n)) request.result.createObjectStore(n); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('请先关闭其他环创编辑神器网页再试。'));
    });
  }
  function db() {
    if (!dbPromise) dbPromise = openDb().catch(() => { warnStorage(); return null; });
    return dbPromise;
  }
  const req = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  /** 在一个事务里读写；fn 拿到 {get, put, del, all}。没有 IndexedDB 时在内存里做同样的事。 */
  async function tx(names, mode, fn) {
    const database = await db();
    if (!database) {
      const api = {
        get: (s, k) => Promise.resolve(memory[s].get(k)),
        put: (s, k, v) => { memory[s].set(k, v); return Promise.resolve(); },
        del: (s, k) => { memory[s].delete(k); return Promise.resolve(); },
        all: s => Promise.resolve([...memory[s].values()]),
      };
      return fn(api);
    }
    const t = database.transaction(names, mode);
    const done = new Promise((resolve, reject) => { t.oncomplete = resolve; t.onerror = () => reject(t.error); t.onabort = () => reject(t.error || new Error('保存已取消。')); });
    done.catch(() => {});
    const api = {
      get: (s, k) => req(t.objectStore(s).get(k)),
      put: (s, k, v) => req(t.objectStore(s).put(v, k)),
      del: (s, k) => req(t.objectStore(s).delete(k)),
      all: s => req(t.objectStore(s).getAll()),
    };
    try { const value = await fn(api); await done; return value; }
    catch (error) {
      try { t.abort(); } catch { /* 已结束 */ }
      if (error && error.name === 'QuotaExceededError') throw new Error('浏览器存储空间不足，作品尚未保存。请点「文件 → 另存为作品文件」备份。');
      throw error;
    }
  }

  // ---------- 作品（与 src/library/indexed-db.ts 的规则一致） ----------
  const works = {
    list: async (includeDeleted = false) => (await tx(['summaries'], 'readonly', t => t.all('summaries')))
      .filter(s => includeDeleted || !s.deletedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    read: id => tx(['summaries', 'contents'], 'readonly', async t => {
      const entry = await t.get('summaries', id); if (!entry) return null;
      const content = await t.get('contents', id);
      if (typeof content !== 'string') throw new Error('作品内容无法读取，请使用导出的作品文件。');
      return { ...entry, content };
    }),
    write: input => tx(['summaries', 'contents'], 'readwrite', async t => {
      const previous = await t.get('summaries', input.id);
      if (((previous && previous.revision) || 0) !== input.expectedRevision) throw new Error('这份作品已被其他页面更新，请另存为新作品后再打开最新版本。');
      if (previous && previous.deletedAt) throw new Error('作品已在回收站，请先恢复。');
      const now = new Date().toISOString();
      const entry = { id: input.id, name: String(input.name).trim(), createdAt: (previous && previous.createdAt) || now, updatedAt: now, thumbnailDataUrl: input.thumbnailDataUrl, widthMm: input.widthMm, heightMm: input.heightMm, placementCount: input.placementCount, revision: ((previous && previous.revision) || 0) + 1 };
      await t.put('summaries', entry.id, entry); await t.put('contents', entry.id, input.content);
      return entry;
    }),
    trash: id => tx(['summaries'], 'readwrite', async t => {
      const entry = await t.get('summaries', id); if (!entry) throw new Error('作品不存在。');
      await t.put('summaries', id, { ...entry, deletedAt: new Date().toISOString(), revision: entry.revision + 1 });
    }),
    restore: id => tx(['summaries'], 'readwrite', async t => {
      const entry = await t.get('summaries', id); if (!entry) throw new Error('作品不存在。');
      const next = { ...entry, updatedAt: new Date().toISOString(), revision: entry.revision + 1 }; delete next.deletedAt;
      await t.put('summaries', id, next);
    }),
  };

  // ---------- 产品 ----------
  const builtin = () => (window.__HC_BUILTIN_PRODUCTS__ || []);
  /** 读一个选中的文件夹（webkitdirectory 的文件列表），找出里面所有「预设.decor.json」并转成产品。 */
  async function productsFromFiles(files) {
    const map = new Map(files.map(f => [f.webkitRelativePath || f.name, f]));
    const presets = files.filter(f => f.name === '预设.decor.json').sort((a, b) => byPath(a.webkitRelativePath, b.webkitRelativePath));
    const out = [];
    for (const presetFile of presets) {
      const base = (presetFile.webkitRelativePath || presetFile.name).split('/').slice(0, -1).join('/');
      if (presetFile.size > 8 * 1024 * 1024) throw new Error(`${base}：预设超过 8 MB。`);
      const raw = JSON.parse(await presetFile.text());
      if (!PRESET_FORMATS.includes(raw.format) || raw.version !== 1 || !/^[a-f0-9-]{36}$/.test(raw.productId || '') || !raw.project || !Array.isArray(raw.project.assets)) throw new Error(`${base}：预设格式或版本不支持。`);
      if (raw.project.assets.length > MAX_COUNT) throw new Error(`${base}：素材数量超过 ${MAX_COUNT} 张。`);
      const items = [...raw.project.assets, ...(raw.project.referenceImage ? [raw.project.referenceImage] : [])];
      let total = 0;
      for (const a of items) {
        const rel = String(a.file || '').replace(/\\/g, '/');
        if (!rel || rel.startsWith('/') || rel.split('/').includes('..')) throw new Error(`${base}：素材路径无效。`);
        const file = map.get(base ? `${base}/${rel}` : rel);
        if (!file) throw new Error(`${base}：缺少素材文件 ${rel}`);
        total += file.size;
        if (file.size > MAX_IMAGE_BYTES || total > MAX_BATCH_BYTES) throw new Error(`${base}：素材文件大小超过上限。`);
        const dataUrl = withMime(await readAsDataUrl(file), a.mime || mimeOf(file.name));
        const img = await decode(dataUrl, rel);
        if (a.pixelWidth && (img.naturalWidth !== a.pixelWidth || img.naturalHeight !== a.pixelHeight)) throw new Error(`${base}：素材损坏或尺寸不匹配：${rel}`);
        a.dataUrl = dataUrl; delete a.file;
      }
      const ref = raw.project.referenceImage && raw.project.referenceImage.dataUrl;
      out.push({ id: raw.productId, name: raw.project.name || base.split('/').pop() || '产品', format: raw.format, dir: base || '所选文件夹', content: JSON.stringify(raw.project), thumbnail: ref ? await thumbnailOf(ref) : undefined });
    }
    return out;
  }
  async function rememberProducts(list) {
    await tx(['products', 'productContents'], 'readwrite', async t => {
      for (const p of list) {
        await t.put('products', p.id, { id: p.id, name: p.name, format: p.format, dir: p.dir, thumbnail: p.thumbnail, lastOpened: new Date().toISOString() });
        await t.put('productContents', p.id, p.content);
      }
    });
    return list.map(p => p.id);
  }
  async function pickProductFolder() {
    const files = await chooseFiles({ directory: true });
    if (!files.length) return null;
    return productsFromFiles(files);
  }

  // ---------- 关窗保护 ----------
  const closeListeners = new Set();
  let guard = false;
  const flushNow = () => { if (guard) for (const fn of closeListeners) { try { fn(); } catch { /* 尽力保存 */ } } };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushNow(); });
  window.addEventListener('pagehide', flushNow);

  // ---------- 简单 ZIP（只存储不压缩，用于「导出交付预设」） ----------
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = bytes => { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function zip(entries) {
    const enc = new TextEncoder(), parts = [], central = []; let offset = 0;
    for (const { name, data } of entries) {
      const n = enc.encode(name), crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, 0, true);
      local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true); local.setUint16(26, n.length, true);
      parts.push(new Uint8Array(local.buffer), n, data);
      const cd = new DataView(new ArrayBuffer(46));
      cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true);
      cd.setUint32(16, crc, true); cd.setUint32(20, data.length, true); cd.setUint32(24, data.length, true); cd.setUint16(28, n.length, true); cd.setUint32(42, offset, true);
      central.push(new Uint8Array(cd.buffer), n);
      offset += 30 + n.length + data.length;
    }
    const size = central.reduce((s, p) => s + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
  }

  // ---------- 导入图片 ----------
  async function decodeImages(files) {
    const images = []; let bytes = 0;
    for (const file of files.filter(f => IMAGE.test(f.name)).sort((a, b) => byPath(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name))) {
      if (images.length >= MAX_COUNT) throw new Error(`一次最多导入 ${MAX_COUNT} 张图片，请分批导入。`);
      if (file.size > MAX_IMAGE_BYTES) throw new Error(`${file.name}：单张图片超过 40 MB。`);
      if (bytes + file.size > MAX_BATCH_BYTES) throw new Error('本批原图超过 160 MB，请分批导入。');
      const mime = mimeOf(file.name), dataUrl = withMime(await readAsDataUrl(file), mime), img = await decode(dataUrl, file.name);
      images.push({ id: crypto.randomUUID(), name: file.name, relativePath: file.webkitRelativePath || file.name, mime, dataUrl, pixelWidth: img.naturalWidth, pixelHeight: img.naturalHeight });
      bytes += file.size;
    }
    return images;
  }

  // ---------- window.desktop ----------
  window.desktop = {
    readPreset: async () => ({}),

    listProducts: async () => {
      const own = builtin().map(p => ({ id: p.id, name: p.name, dir: '网页版自带', location: 'program', status: 'ok', thumbnail: p.thumbnail }));
      const ids = new Set(own.map(p => p.id));
      const saved = (await tx(['products'], 'readonly', t => t.all('products'))).filter(p => !ids.has(p.id))
        .sort((a, b) => String(b.lastOpened || '').localeCompare(String(a.lastOpened || '')))
        .map(p => ({ id: p.id, name: p.name, dir: p.dir, location: 'external', status: 'ok', thumbnail: p.thumbnail, lastOpened: p.lastOpened }));
      return [...own, ...saved];
    },
    openProduct: async id => {
      const own = builtin().find(p => p.id === id);
      if (own) return { content: own.content, format: own.format, product: { id: own.id, name: own.name, dir: '网页版自带' } };
      const found = await tx(['products', 'productContents'], 'readwrite', async t => {
        const meta = await t.get('products', id), content = await t.get('productContents', id);
        if (meta) await t.put('products', id, { ...meta, lastOpened: new Date().toISOString() });
        return meta && typeof content === 'string' ? { meta, content } : null;
      });
      if (!found) throw new Error('找不到这个产品了，请点「打开产品文件夹」重新选择。');
      return { content: found.content, format: found.meta.format, product: { id, name: found.meta.name, dir: found.meta.dir } };
    },
    pickProduct: async () => {
      const list = await pickProductFolder();
      if (!list) return null;
      if (!list.length) throw new Error('这个文件夹里没有找到产品：产品文件夹里应有「预设.decor.json」。');
      return { ids: await rememberProducts(list) };
    },
    relocateProduct: async id => {
      const list = await pickProductFolder();
      if (!list) return null;
      if (!list.length) throw new Error('这个文件夹里没有找到产品：产品文件夹里应有「预设.decor.json」。');
      await rememberProducts(list);
      const same = list.find(p => p.id === id);
      return same ? { id, dir: same.dir, auto: false } : { id: list[0].id, dir: list[0].dir, auto: false, different: true };
    },
    forgetProduct: async id => {
      if (builtin().some(p => p.id === id)) return;
      await tx(['products', 'productContents'], 'readwrite', async t => { await t.del('products', id); await t.del('productContents', id); });
    },

    exportDeliveryPreset: async ({ content }) => {
      const project = JSON.parse(content), folder = safeName(project.name), enc = new TextEncoder(), entries = [];
      [...project.assets, ...(project.referenceImage ? [project.referenceImage] : [])].forEach((a, i) => {
        const { mime, bytes } = dataUrlBytes(a.dataUrl), file = `素材/${String(i + 1).padStart(3, '0')}.${mime === 'image/png' ? 'png' : 'jpg'}`;
        entries.push({ name: `${folder}/${file}`, data: bytes }); a.file = file; delete a.dataUrl;
      });
      entries.unshift({ name: `${folder}/预设.decor.json`, data: enc.encode(JSON.stringify({ format: 'tianxing-decor-preset', version: 1, productId: crypto.randomUUID(), project }, null, 2)) });
      return download(`${folder}_产品文件夹.zip`, zip(entries));
    },

    listWorks: includeDeleted => works.list(includeDeleted),
    readWork: id => works.read(id),
    writeWork: input => works.write(input),
    trashWork: id => works.trash(id),
    restoreWork: id => works.restore(id),
    workMigrationDone: async () => true,
    markWorkMigrationDone: async () => {},

    setFullscreen: async value => {
      try {
        if (value && !document.fullscreenElement) await document.documentElement.requestFullscreen();
        if (!value && document.fullscreenElement) await document.exitFullscreen();
      } catch { /* 浏览器不允许时保持原样 */ }
      return !!document.fullscreenElement;
    },
    isFullscreen: async () => !!document.fullscreenElement,
    setCloseGuard: async value => { guard = !!value; },
    onCloseRequested: listener => { closeListeners.add(listener); return () => closeListeners.delete(listener); },
    closeWindow: async () => {},

    pickImages: async () => decodeImages(await chooseFiles({ accept: 'image/png,image/jpeg', multiple: true })),
    pickImageDirectory: async () => {
      const files = await chooseFiles({ directory: true });
      const libraryName = (files[0] && files[0].webkitRelativePath.split('/')[0]) || '';
      if (files.some(f => f.name === '预设.decor.json')) {
        const list = await productsFromFiles(files);
        if (list.length) return { images: [], libraryName, productIds: await rememberProducts(list) };
      }
      const template = files.find(f => f.name === '默认版式.decor.json' && f.webkitRelativePath.split('/').length === 2);
      let templateContent, templateError;
      if (template) { try { templateContent = await template.text(); JSON.parse(templateContent); } catch (e) { templateContent = undefined; templateError = e instanceof Error ? e.message : '默认版式无法读取。'; } }
      return { images: await decodeImages(files), libraryName, ...(templateContent ? { templateContent } : {}), ...(templateError ? { templateError } : {}) };
    },

    openProject: async () => {
      const [file] = await chooseFiles({ accept: '.json,.decor,.hcproj' });
      return file ? { path: file.name, content: await file.text() } : null;
    },
    saveProject: async ({ name, content }) => download(`${safeName(name)}.decor.json`, new Blob([content], { type: 'application/json' })),
    exportPng: async ({ name, dataUrl }) => { const { bytes } = dataUrlBytes(dataUrl); return download(`${safeName(name)}.png`, new Blob([bytes], { type: 'image/png' })); },
    exportPdf: async ({ name, base64 }) => {
      const bin = atob(base64), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return download(`${safeName(name)}.pdf`, new Blob([bytes], { type: 'application/pdf' }));
    },
    saveDefaultTemplate: async ({ content }) => download('默认版式.decor.json', new Blob([content], { type: 'application/json' })),
    saveAutosave: content => tx(['settings'], 'readwrite', t => t.put('settings', 'autosave', content)),
    loadAutosave: async () => null,
  };

  // 提前打开存储：Safari 等不允许时，一打开页面就给出提醒。
  void db();
})();
