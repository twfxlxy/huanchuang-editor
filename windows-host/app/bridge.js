// 轻量版桥接层（Claude 写，2026-11-21）：在 WebView2 里提供与 Electron preload 相同的 window.desktop。
// 界面代码不用改。消息格式：页面 → 宿主 {id,m,a}；宿主 → 页面 {id,ok,r|e}；事件 {ev:'close-requested'}。
(() => {
  const wv = window.chrome && window.chrome.webview;
  if (!wv || window.desktop) return;
  let seq = 0;
  const pending = new Map();
  const closeListeners = new Set();
  wv.addEventListener('message', event => {
    let msg;
    try { msg = typeof event.data === 'string' ? JSON.parse(event.data) : event.data; } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.ev === 'close-requested') { for (const listener of [...closeListeners]) { try { listener(); } catch (error) { console.error(error); } } return; }
    const waiter = pending.get(msg.id);
    if (!waiter) return;
    pending.delete(msg.id);
    if (msg.ok) waiter.resolve(msg.r === undefined ? null : msg.r);
    else waiter.reject(new Error(msg.e || '操作没有完成，请重试。'));
  });
  const send = (method, args, objects) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    const text = JSON.stringify({ id, m: method, a: args });
    try { objects ? wv.postMessageWithAdditionalObjects(text, objects) : wv.postMessage(text); }
    catch (error) { pending.delete(id); reject(error); }
  });
  const call = (method, ...args) => send(method, args);
  const voidCall = (method, ...args) => send(method, args).then(() => undefined);

  /** @type {import('../src/core/contracts').DesktopBridge} */
  const desktop = {
    readPreset: () => call('readPreset'),
    listProducts: () => call('listProducts'),
    openProduct: id => call('openProduct', id),
    pickProduct: () => call('pickProduct'),
    relocateProduct: id => call('relocateProduct', id),
    forgetProduct: id => voidCall('forgetProduct', id),
    exportDeliveryPreset: payload => call('exportDeliveryPreset', payload),
    listWorks: includeDeleted => call('listWorks', includeDeleted === true),
    readWork: id => call('readWork', id),
    writeWork: input => call('writeWork', input),
    trashWork: id => voidCall('trashWork', id),
    restoreWork: id => voidCall('restoreWork', id),
    workMigrationDone: () => call('workMigrationDone'),
    markWorkMigrationDone: () => voidCall('markWorkMigrationDone'),
    setFullscreen: value => call('setFullscreen', value),
    isFullscreen: () => call('isFullscreen'),
    setCloseGuard: value => voidCall('setCloseGuard', value === true),
    onCloseRequested: listener => { closeListeners.add(listener); return () => closeListeners.delete(listener); },
    closeWindow: () => voidCall('closeWindow'),
    pickImages: () => call('pickImages'),
    pickImageDirectory: () => call('pickImageDirectory'),
    pickImageDirectories: () => call('pickImageDirectories'),
    importDroppedFiles: (files, options) => {
      const list = Array.from(files || []);
      if (!list.length || list.length > 300) return Promise.reject(new Error('一次最多拖入 300 个文件或文件夹。'));
      // WebView2 hands the native paths of these File objects to the host; the page never sees a path.
      return send('importDropped', [options && options.singleImage === true], list);
    },
    openProject: () => call('openProject'),
    saveProject: payload => call('saveProject', payload),
    exportPng: payload => call('exportPng', payload),
    exportPdf: payload => call('exportPdf', payload),
    saveDefaultTemplate: payload => call('saveDefaultTemplate', payload),
    saveAutosave: content => voidCall('saveAutosave', content),
    loadAutosave: () => call('loadAutosave'),
  };
  Object.defineProperty(window, 'desktop', { value: Object.freeze(desktop), writable: false, configurable: false });
})();
