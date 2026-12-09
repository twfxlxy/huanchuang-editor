const { app, BrowserWindow, dialog, ipcMain, nativeImage, session } = require('electron');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createWorkStore } = require('./work-store.cjs');
const { collectImageInputs } = require('./image-inputs.cjs');
const { createProductRegistry, programRoot } = require('./products.cjs');
let products;

const IMAGE_TYPES = new Map([['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg']]);
const MAX_IMAGE_BYTES = 40 * 1024 * 1024;
const MAX_IMPORT_BYTES = 160 * 1024 * 1024;
const MAX_PROJECT_BYTES = 256 * 1024 * 1024;
const MAX_IMAGE_COUNT = 300;
const smokeOutput = process.env.DECOR_SMOKE_OUTPUT;
const rendererErrors = [];
let mainWindow;
let autosaveQueue = Promise.resolve();
let finishedSavingOnQuit = false;
let workStore;
let closeGuard = false;
let allowClose = false;

// Test data lives in the workspace when the verification launcher sets this variable.
if (process.env.DECOR_USER_DATA_DIR) app.setPath('userData', path.resolve(process.env.DECOR_USER_DATA_DIR));
// Keep the existing profile directory when changing the visible product name.
if (!process.env.DECOR_USER_DATA_DIR) {
 let key='blank';try {const file=path.join(path.dirname(app.getPath('exe')),'预设.decor.json');const st=fsSync.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size>8*1024*1024)throw new Error('bad preset');const preset=JSON.parse(fsSync.readFileSync(file,'utf8'));if(preset.format==='tianxing-decor-preset'&&preset.version===1&&/^[a-f0-9-]{36}$/.test(preset.productId))key=preset.productId;}catch{}
 app.setPath('userData',path.join(process.env.DECOR_TEST_DATA_ROOT || app.getPath('appData'),'天行者预设交付',key));
}
app.setName('环创编辑神器');

function assertSender(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
    throw new Error('无法识别的文件操作请求。');
  }
}

function handle(channel, callback) {
  ipcMain.handle(channel, async (event, ...args) => {
    assertSender(event);
    return callback(...args);
  });
}

function cleanName(value, extension) {
  if (typeof value !== 'string') throw new Error('请填写文件名。');
  const name = path.basename(value).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 160).trim() || '环创方案';
  return name.toLowerCase().endsWith(extension) ? name : `${name}${extension}`;
}

async function atomicWrite(filePath, content) {
  const temporaryPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporaryPath, content, { flag: 'wx' });
    await fs.rename(temporaryPath, filePath);
  } finally {
    await fs.unlink(temporaryPath).catch(() => {});
  }
}

function projectContent(value) {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > MAX_PROJECT_BYTES) {
    throw new Error('方案文件过大（上限 256 MB），请分成多个方案。');
  }
  try { JSON.parse(value); } catch { throw new Error('方案文件不是有效的 JSON。'); }
  return value;
}

async function readImages(filePaths, baseDirectory, initialFailures = []) {
  if (filePaths.length > MAX_IMAGE_COUNT) throw new Error(`一次最多导入 ${MAX_IMAGE_COUNT} 张图片，请缩小文件夹范围。`);
  let totalBytes = 0;
  const images = [];
  const failures = [...initialFailures];
  for (const filePath of filePaths) {
    const mime = IMAGE_TYPES.get(path.extname(filePath).toLowerCase());
    if (!mime) continue;
    try {
    const info = await fs.stat(filePath);
    if (info.size > MAX_IMAGE_BYTES) throw new Error(`${path.basename(filePath)} 超过单张 40 MB 的导入上限。`);
    if (totalBytes + info.size > MAX_IMPORT_BYTES) throw new Error('本批原图合计超过 160 MB，请分批导入。');
    const originalBytes = await fs.readFile(filePath);
    const decoded = nativeImage.createFromBuffer(originalBytes);
    if (decoded.isEmpty()) throw new Error(`${path.basename(filePath)} 无法解码，请检查是否为有效的 PNG/JPG 图片。`);
    const { width, height } = decoded.getSize();
    images.push({
      id: crypto.randomUUID(),
      name: path.basename(filePath),
      relativePath: baseDirectory ? path.relative(baseDirectory, filePath) : path.basename(filePath),
      mime, dataUrl: `data:${mime};base64,${originalBytes.toString('base64')}`,
      pixelWidth: width, pixelHeight: height, sourcePath: filePath,
    });
    totalBytes += info.size;
    } catch (error) { failures.push(`${path.basename(filePath)}：${error.message}`); }
  }
  if (failures.length) await dialog.showMessageBox(mainWindow, {
    type: 'warning', title: '部分内容未能导入', message: `已导入 ${images.length} 张图片，有 ${failures.length} 项读取提示。`,
    detail: failures.slice(0, 40).join('\n') + (failures.length > 40 ? `\n另有 ${failures.length - 40} 项，请分批重试。` : ''),
    buttons: ['继续'], noLink: true,
  });
  return images;
}

async function importImageInputs(paths, includeRootName = true) {
  const collected = await collectImageInputs(paths, { maxCount: MAX_IMAGE_COUNT, includeRootName });
  const relativePaths = new Map(collected.files.map(file => [file.filePath, file.relativePath]));
  const images = await readImages(collected.files.map(file => file.filePath), undefined, collected.failures);
  return {
    images: images.map(({ sourcePath, ...image }) => ({ ...image, relativePath: relativePaths.get(sourcePath) || image.name })),
    libraryName: collected.singleDirectory ? path.basename(collected.singleDirectory) : collected.directories.length > 1 ? `${collected.directories.length} 个文件夹的素材` : '拖入的素材',
    ...(collected.singleDirectory ? await readDirectoryTemplate(collected.singleDirectory) : {}),
  };
}

async function readDirectoryTemplate(directory) {
  const filePath = path.join(directory, '默认版式.decor.json');
  try {
    const info = await fs.lstat(filePath);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('模板不是普通文件。');
    if (info.size > MAX_PROJECT_BYTES) throw new Error('默认版式超过 256 MB。');
    return { templateContent: projectContent(await fs.readFile(filePath, 'utf8')) };
  } catch (error) {
    return error.code === 'ENOENT' ? {} : { templateError: `默认版式无法读取：${error.message}` };
  }
}

/** Load one product folder (预设.decor.json + relative images) into a project JSON with embedded images. Throws on any problem. */
async function loadPresetFromDir(root) {
  const file=path.join(root,'预设.decor.json');
  const stat=await fs.lstat(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>8*1024*1024)throw new Error('预设不是普通文件或超过 8 MB');const raw=JSON.parse(await fs.readFile(file,'utf8'));
  if(!['tianxing-decor-preset','tianxing-handcopy-preset'].includes(raw.format)||raw.version!==1||!(/^[a-f0-9-]{36}$/.test(raw.productId))||!raw.project||!Array.isArray(raw.project.assets))throw new Error('预设格式或版本不支持');
  if(raw.project.assets.length>MAX_IMAGE_COUNT)throw new Error('素材数量超过上限');let totalBytes=0;const items=[...raw.project.assets,...(raw.project.referenceImage?[raw.project.referenceImage]:[])];
  const realRoot=await fs.realpath(root);
  for(const a of items){if(typeof a.file!=='string'||path.isAbsolute(a.file)||a.file.split(/[\\/]/).includes('..'))throw new Error('素材路径无效');
   const realFile=await fs.realpath(path.resolve(root,a.file)).catch(()=>{throw new Error('缺少素材文件：'+a.file)});
   if(!realFile.toLowerCase().startsWith((realRoot+path.sep).toLowerCase()))throw new Error('素材路径超出产品目录');
   const info=await fs.stat(realFile);totalBytes+=info.size;if(info.size>MAX_IMAGE_BYTES||totalBytes>MAX_IMPORT_BYTES)throw new Error('素材文件大小超过上限');const bytes=await fs.readFile(realFile);if(bytes.length>MAX_IMAGE_BYTES)throw new Error('素材过大');const img=nativeImage.createFromBuffer(bytes);if(img.isEmpty()||img.getSize().width!==a.pixelWidth||img.getSize().height!==a.pixelHeight)throw new Error('素材损坏或尺寸不匹配：'+a.file);
   a.dataUrl=`data:${a.mime};base64,${bytes.toString('base64')}`;delete a.file;}
  return {content:JSON.stringify(raw.project),format:raw.format};
}
/** Built-in product: 预设.decor.json beside the real exe (1.0.x delivery packages). */
async function readPreset() {
 const root=path.dirname(app.getPath('exe')), file=path.join(root,'预设.decor.json');
 try { return await loadPresetFromDir(root); }
 catch(e){return e.code==='ENOENT'&&!(await fs.stat(file).catch(()=>null))?{}:{error:'预设无法载入：'+e.message+'。已打开空白工作台。'};}
}
async function pickDirectory(title){const result=await dialog.showOpenDialog(mainWindow,{title,properties:['openDirectory']});return result.canceled||!result.filePaths[0]?null:result.filePaths[0];}
function registerFiles() {
 handle('decor:read-preset',readPreset);
 handle('decor:products-list',()=>products.list());
 handle('decor:products-open',id=>products.open(String(id)));
 handle('decor:products-pick',async()=>{const dir=await pickDirectory('选择产品文件夹（里面有「预设.decor.json」）');if(!dir)return null;const ids=await products.register(dir);if(!ids.length)throw new Error('这个文件夹里没有找到产品：产品文件夹里应有「预设.decor.json」。');return {ids};});
 handle('decor:products-relocate',id=>products.relocate(String(id),pickDirectory));
 handle('decor:products-forget',id=>products.forget(String(id)));
 handle('decor:export-delivery-preset',async payload=>{
  const project=JSON.parse(projectContent(payload?.content));const result=await dialog.showOpenDialog(mainWindow,{title:'选择空的预设输出文件夹',properties:['openDirectory','createDirectory']});if(result.canceled||!result.filePaths[0])return null;
  const root=result.filePaths[0];if((await fs.readdir(root)).length)throw new Error('请选择空文件夹，避免覆盖已有文件。');await fs.mkdir(path.join(root,'素材'));
  for(const [i,a] of [...project.assets,...(project.referenceImage?[project.referenceImage]:[])].entries()){const m=/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(a.dataUrl);if(!m)throw new Error('素材图片无效');const filename=`素材/${String(i+1).padStart(3,'0')}.${m[1]==='image/png'?'png':'jpg'}`;await fs.writeFile(path.join(root,filename),Buffer.from(m[2],'base64'),{flag:'wx'});a.file=filename;delete a.dataUrl;}
  await fs.writeFile(path.join(root,'预设.decor.json'),JSON.stringify({format:'tianxing-decor-preset',version:1,productId:crypto.randomUUID(),project},null,2),{flag:'wx'});return {path:root};
 });
  handle('decor:works-list', includeDeleted => workStore.list(includeDeleted === true));
  handle('decor:works-read', id => workStore.read(id));
  handle('decor:works-write', input => workStore.write(input));
  handle('decor:works-trash', id => workStore.trash(id));
  handle('decor:works-restore', id => workStore.restore(id));
  handle('decor:works-migration-done', () => workStore.migrationDone());
  handle('decor:works-mark-migration', () => workStore.markMigrationDone());
  handle('decor:set-fullscreen', value => {if(typeof value!=='boolean')throw new Error('全屏设置无效。');mainWindow.setFullScreen(value);return mainWindow.isFullScreen();});
  handle('decor:is-fullscreen', () => mainWindow.isFullScreen());
  handle('decor:set-close-guard', value => {closeGuard = value === true;});
  handle('decor:close-window', async () => {await workStore.flush();allowClose=true;mainWindow.close();});
  handle('decor:pick-images', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '导入原始图片', properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'PNG / JPG 图片', extensions: ['png', 'jpg', 'jpeg'] }],
    });
    return result.canceled ? [] : readImages(result.filePaths);
  });
  handle('decor:pick-directory', async () => {
    const result = await dialog.showOpenDialog(mainWindow, { title: '选择素材文件夹（含子文件夹中的 PNG / JPG）', properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths.length) return { images: [], libraryName: '' };
    return importImageInputs(result.filePaths.slice(0, 1), false);
  });
  handle('decor:pick-directories', async () => {
    const result = await dialog.showOpenDialog(mainWindow, { title: '选择一个或多个素材文件夹（含子文件夹中的 PNG / JPG）', properties: ['openDirectory', 'multiSelections'] });
    return result.canceled || !result.filePaths.length ? { images: [], libraryName: '' } : importImageInputs(result.filePaths);
  });
  handle('decor:import-dropped', async (paths, singleImage = false) => {
    if (singleImage === true) {
      if (!Array.isArray(paths) || paths.length !== 1 || typeof paths[0] !== 'string' || !path.isAbsolute(paths[0])) throw new Error('参考图请只拖入一张 PNG / JPG 图片。');
      const info = await fs.lstat(paths[0]);
      if (!info.isFile() || info.isSymbolicLink() || !IMAGE_TYPES.has(path.extname(paths[0]).toLowerCase())) throw new Error('参考图只接受一张 PNG / JPG 图片，不读取文件夹。');
    }
    if (Array.isArray(paths) && paths.length === 1 && typeof paths[0] === 'string' && path.isAbsolute(paths[0])) {
      const info = await fs.lstat(paths[0]).catch(() => null);
      if (info?.isDirectory() && !info.isSymbolicLink()) {
        const ids = await products.register(paths[0]);
        if (ids.length) return { images: [], libraryName: '', productIds: ids };
      }
    }
    return importImageInputs(paths);
  });
  handle('decor:open-project', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '打开环创方案', properties: ['openFile'], filters: [{ name: '环创方案', extensions: ['json'] }],
    });
    if (result.canceled) return null;
    const filePath = result.filePaths[0];
    if ((await fs.stat(filePath)).size > MAX_PROJECT_BYTES) throw new Error('方案文件超过 256 MB。');
    return { path: filePath, content: projectContent(await fs.readFile(filePath, 'utf8')) };
  });
  handle('decor:save-project', async payload => {
    const content = projectContent(payload?.content);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '保存环创方案（包含原始图片）', defaultPath: cleanName(payload?.name, '.json'),
      filters: [{ name: '环创方案', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return null;
    await atomicWrite(result.filePath, content);
    return { path: result.filePath };
  });
  handle('decor:export-png', async payload => {
    const dataUrl = payload?.dataUrl;
    if (typeof dataUrl !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/=\r\n]+$/.test(dataUrl)) throw new Error('导出内容不是有效的 PNG 图片。');
    if (dataUrl.length > MAX_PROJECT_BYTES * 1.4) throw new Error('导出图片过大，请降低预览导出分辨率。');
    const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
    if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('PNG 文件头无效。');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出摆放参考图（不是 1:1 打印文件）', defaultPath: cleanName(payload?.name, '.png'),
      filters: [{ name: 'PNG 图片', extensions: ['png'] }],
    });
    if (result.canceled || !result.filePath) return null;
    await atomicWrite(result.filePath, bytes);
    return { path: result.filePath };
  });
  handle('decor:save-default-template', async payload => {
    const content = projectContent(payload?.content);
    const result = await dialog.showOpenDialog(mainWindow, { title: '选择保存默认版式的素材文件夹', properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    const target = path.join(result.filePaths[0], '默认版式.decor.json');
    try {
      await fs.lstat(target);
      const confirmation = await dialog.showMessageBox(mainWindow, { type: 'question', title: '替换默认版式', message: '该文件夹已有默认版式，是否替换？', detail: target, buttons: ['取消', '替换'], defaultId: 0, cancelId: 0, noLink: true });
      if (confirmation.response !== 1) return null;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await atomicWrite(target, content);
    return { path: target };
  });
  handle('decor:export-pdf', async payload => {
    const base64 = payload?.base64;
    if (typeof base64 !== 'string' || base64.length > MAX_PROJECT_BYTES * 1.4 || !/^[A-Za-z0-9+/=\r\n]+$/.test(base64)) throw new Error('PDF 内容无效或超过 256 MB。');
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error('PDF 文件头无效。');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '保存实际尺寸打印 PDF', defaultPath: cleanName(payload?.name, '.pdf'),
      filters: [{ name: 'PDF 打印文件', extensions: ['pdf'] }],
    });
    if (result.canceled || !result.filePath) return null;
    await atomicWrite(result.filePath, bytes);
    return { path: result.filePath };
  });
  handle('decor:save-autosave', content => {
    const checked = projectContent(content);
    const output = path.join(app.getPath('userData'), 'autosave.json');
    autosaveQueue = autosaveQueue.catch(() => {}).then(async () => {
      await fs.mkdir(path.dirname(output), { recursive: true });
      await atomicWrite(output, checked);
    });
    return autosaveQueue;
  });
  handle('decor:load-autosave', async () => {
    const filePath = path.join(app.getPath('userData'), 'autosave.json');
    try {
      if ((await fs.stat(filePath)).size > MAX_PROJECT_BYTES) throw new Error('自动保存文件超过 256 MB。');
      return projectContent(await fs.readFile(filePath, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  });
}

async function smokeCapture() {
  await new Promise(resolve => setTimeout(resolve, 1600));
  const state = await mainWindow.webContents.executeJavaScript(`({ title: document.title, body: document.body.innerText.slice(0, 12000), canvasCount: document.querySelectorAll('canvas').length, setupReady: !!document.querySelector('[data-testid="create-project"]'), bridge: Object.keys(window.desktop || {}), nodeAvailable: typeof window.require !== 'undefined' })`);
  const result = { ...state, rendererErrors, electron: process.versions.electron, appPath: app.getAppPath(), userData: app.getPath('userData') };
  await fs.mkdir(path.dirname(smokeOutput), { recursive: true });
  await fs.writeFile(smokeOutput, JSON.stringify(result, null, 2));
  await fs.writeFile(smokeOutput.replace(/\.json$/i, '.png'), (await mainWindow.webContents.capturePage()).toPNG());
  app.exit(rendererErrors.length || (!state.canvasCount && !state.setupReady) || state.nodeAvailable ? 1 : 0);
}

app.whenReady().then(async () => {
  workStore = createWorkStore(path.join(app.getPath('userData'), 'works'));
  const registryBase = process.env.DECOR_TEST_DATA_ROOT || (process.env.DECOR_USER_DATA_DIR ? path.resolve(process.env.DECOR_USER_DATA_DIR) : path.join(app.getPath('appData'), '天行者预设交付'));
  products = createProductRegistry({ registryFile: path.join(registryBase, '产品记录.json'), root: programRoot(app.getPath('exe')), nativeImage, loadPresetFromDir });
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  mainWindow = new BrowserWindow({
    title: '环创编辑神器', width: 1440, height: 950, minWidth: 1100, minHeight: 720,
    show: !smokeOutput && process.env.DECOR_TEST_HIDDEN !== '1', backgroundColor: '#f3f1ea',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  mainWindow.removeMenu();
  mainWindow.on('close', event => {if(closeGuard&&!allowClose){event.preventDefault();mainWindow.webContents.send('decor:close-requested');}});
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', event => event.preventDefault());
  mainWindow.webContents.on('console-message', (_event, level, message) => { if (level >= 3) rendererErrors.push(message); });
  mainWindow.webContents.on('render-process-gone', (_event, details) => rendererErrors.push(`Renderer exited: ${details.reason}`));
  mainWindow.webContents.on('did-fail-load', (_event, code, description) => rendererErrors.push(`Load failed ${code}: ${description}`));
  registerFiles();
  const devUrl = process.env.DECOR_DEV_URL;
  if (!app.isPackaged && devUrl && /^http:\/\/127\.0\.0\.1:5188\/?$/.test(devUrl)) await mainWindow.loadURL(devUrl);
  else await mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  if (smokeOutput) await smokeCapture();
}).catch(async error => {
  if (smokeOutput) {
    await fs.mkdir(path.dirname(smokeOutput), { recursive: true });
    await fs.writeFile(smokeOutput, JSON.stringify({ error: error.stack, rendererErrors }));
  } else dialog.showErrorBox('环创编辑神器未能启动', error.message);
  app.exit(1);
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', event => {
  if (finishedSavingOnQuit) return;
  event.preventDefault();
  Promise.allSettled([autosaveQueue,workStore?.flush()]).finally(() => {
    finishedSavingOnQuit = true;
    app.quit();
  });
});
