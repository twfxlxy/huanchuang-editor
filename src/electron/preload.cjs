const { contextBridge, ipcRenderer, webUtils } = require('electron');

/** @type {import('../src/core/contracts').DesktopBridge} */
const desktop = {
  readPreset: () => ipcRenderer.invoke('decor:read-preset'),
  listProducts: () => ipcRenderer.invoke('decor:products-list'),
  openProduct: id => ipcRenderer.invoke('decor:products-open', id),
  pickProduct: () => ipcRenderer.invoke('decor:products-pick'),
  relocateProduct: id => ipcRenderer.invoke('decor:products-relocate', id),
  forgetProduct: id => ipcRenderer.invoke('decor:products-forget', id),
  exportDeliveryPreset: payload => ipcRenderer.invoke('decor:export-delivery-preset', payload),
  listWorks: includeDeleted => ipcRenderer.invoke('decor:works-list', includeDeleted),
  readWork: id => ipcRenderer.invoke('decor:works-read', id),
  writeWork: input => ipcRenderer.invoke('decor:works-write', input),
  trashWork: id => ipcRenderer.invoke('decor:works-trash', id),
  restoreWork: id => ipcRenderer.invoke('decor:works-restore', id),
  workMigrationDone: () => ipcRenderer.invoke('decor:works-migration-done'),
  markWorkMigrationDone: () => ipcRenderer.invoke('decor:works-mark-migration'),
  setFullscreen: value => ipcRenderer.invoke('decor:set-fullscreen', value),
  isFullscreen: () => ipcRenderer.invoke('decor:is-fullscreen'),
  setCloseGuard: value => ipcRenderer.invoke('decor:set-close-guard', value),
  onCloseRequested: listener => {const callback=()=>listener();ipcRenderer.on('decor:close-requested',callback);return ()=>ipcRenderer.removeListener('decor:close-requested',callback);},
  closeWindow: () => ipcRenderer.invoke('decor:close-window'),
  pickImages: () => ipcRenderer.invoke('decor:pick-images'),
  pickImageDirectory: () => ipcRenderer.invoke('decor:pick-directory'),
  pickImageDirectories: () => ipcRenderer.invoke('decor:pick-directories'),
  importDroppedFiles: (files, options) => {
    if (!Array.isArray(files) || files.length > 300) return Promise.reject(new Error('一次最多拖入 300 个文件或文件夹。'));
    // Only native File objects can provide a path. Never expose a path-taking API.
    const paths = files.map(file => webUtils.getPathForFile(file)).filter(Boolean);
    return ipcRenderer.invoke('decor:import-dropped', paths, options?.singleImage === true);
  },
  openProject: () => ipcRenderer.invoke('decor:open-project'),
  saveProject: payload => ipcRenderer.invoke('decor:save-project', payload),
  exportPng: payload => ipcRenderer.invoke('decor:export-png', payload),
  exportPdf: payload => ipcRenderer.invoke('decor:export-pdf', payload),
  saveDefaultTemplate: payload => ipcRenderer.invoke('decor:save-default-template', payload),
  saveAutosave: content => ipcRenderer.invoke('decor:save-autosave', content),
  loadAutosave: () => ipcRenderer.invoke('decor:load-autosave'),
};
contextBridge.exposeInMainWorld('desktop', desktop);
