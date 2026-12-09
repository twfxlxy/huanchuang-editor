import type { ImportedImage } from '../core/contracts';

export interface ImportFailure { name: string; reason: string }
export interface DropImportResult { images: ImportedImage[]; failures: ImportFailure[]; unsupportedDirectory: boolean; libraryName?: string; templateContent?: string; templateError?: string }
interface DropEntry {
  name: string; isFile: boolean; isDirectory: boolean;
  file?(success: (file: File) => void, failure: (error: Error) => void): void;
  createReader?(): { readEntries(success: (entries: DropEntry[]) => void, failure: (error: Error) => void): void };
}
type EntryItem = DataTransferItem & { webkitGetAsEntry?: () => DropEntry | null };
const IMAGE_PATTERN = /\.(png|jpe?g)$/i;
const MAX_COUNT = 300;
const MAX_IMAGE_BYTES = 40 * 1024 * 1024;
const MAX_BATCH_BYTES = 160 * 1024 * 1024;

/** Reads all batches: Chromium directory readers may return only 100 entries per call. */
export async function collectDroppedEntries(entries: DropEntry[]): Promise<{ files: Array<{ file: File; relativePath: string }>; failures: ImportFailure[]; templateFile?: File }> {
  const files: Array<{ file: File; relativePath: string }> = [];
  const failures: ImportFailure[] = [];
  let templateFile: File | undefined;
  let limitReached = false;
  const visited = new Set<DropEntry>();
  const walk = async (entry: DropEntry, prefix: string): Promise<void> => {
    if (limitReached || visited.has(entry)) return;
    visited.add(entry);
    const relativePath = prefix + entry.name;
    try {
      if (entry.isDirectory && entry.createReader) {
        const reader = entry.createReader();
        for (;;) {
          const batch = await new Promise<DropEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
          if (!batch.length) break;
          for (const child of batch) await walk(child, relativePath + '/');
          if (limitReached) break;
        }
      } else if (entry.isFile && entry.file && entry.name === '默认版式.decor.json' && entries.length === 1 && entries[0].isDirectory && prefix === `${entries[0].name}/`) {
        templateFile = await new Promise<File>((resolve, reject) => entry.file!(resolve, reject));
      } else if (entry.isFile && entry.file && IMAGE_PATTERN.test(entry.name)) {
        const file = await new Promise<File>((resolve, reject) => entry.file!(resolve, reject));
        if (files.length >= MAX_COUNT) { limitReached = true; throw new Error(`一次最多读取 ${MAX_COUNT} 张图片，剩余内容未读取，请分批导入。`); }
        files.push({ file, relativePath });
      } else if (entry.isDirectory) throw new Error('当前浏览器无法读取此文件夹，请使用“导入文件夹”。');
    } catch (error) { failures.push({ name: relativePath, reason: error instanceof Error ? error.message : '无法读取' }); }
  };
  for (const entry of entries) await walk(entry, '');
  files.sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'zh-CN', { numeric: true }));
  return { files, failures, ...(templateFile ? { templateFile } : {}) };
}

async function decodeFiles(files: Array<{ file: File; relativePath: string }>, failures: ImportFailure[]): Promise<ImportedImage[]> {
  const images: ImportedImage[] = [];
  let bytes = 0;
  for (const { file, relativePath } of files) {
    if (!IMAGE_PATTERN.test(file.name)) continue;
    try {
      if (images.length >= MAX_COUNT) throw new Error('一次最多导入 300 张图片。');
      if (file.size > MAX_IMAGE_BYTES) throw new Error('单张图片超过 40 MB。');
      if (bytes + file.size > MAX_BATCH_BYTES) throw new Error('本批原图超过 160 MB，请分批导入。');
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('文件无法读取。')); reader.readAsDataURL(file);
      });
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const value = new Image(); value.onload = () => resolve(value);
        value.onerror = () => reject(new Error('图片无法解码。')); value.src = dataUrl;
      });
      const mime = /\.png$/i.test(file.name) ? 'image/png' : 'image/jpeg';
      images.push({ id: crypto.randomUUID(), name: file.name, relativePath, mime, dataUrl: dataUrl.replace(/^data:[^;]*;/, `data:${mime};`), pixelWidth: image.naturalWidth, pixelHeight: image.naturalHeight });
      bytes += file.size;
    } catch (error) { failures.push({ name: relativePath, reason: error instanceof Error ? error.message : '图片无法读取。' }); }
  }
  return images;
}

/** Call synchronously inside drop: snapshot browser-owned drag items before the first await. */
export async function importDroppedDataTransfer(dataTransfer: DataTransfer, options: { singleImage?: boolean } = {}): Promise<DropImportResult> {
  const items = Array.from(dataTransfer.items || []) as EntryItem[];
  const nativeFiles = Array.from(dataTransfer.files || []);
  const snapshots: Array<{ entry: DropEntry | null; file: File | null }> = items.filter(item => item.kind === 'file').map(item => ({ entry: item.webkitGetAsEntry?.() || null, file: item.getAsFile?.() || null }));
  // Snapshot every root before awaiting: the browser may clear its DataTransfer after drop returns.
  const droppedFiles = snapshots.length && snapshots.every(item => item.file) ? snapshots.map(item => item.file!) : nativeFiles;
  if (window.desktop?.importDroppedFiles) {
    return { ...await window.desktop.importDroppedFiles(droppedFiles, options), failures: [], unsupportedDirectory: false };
  }
  const failures: ImportFailure[] = [];
  const entries = snapshots.map(item => item.entry).filter((entry): entry is DropEntry => !!entry);
  if (options.singleImage && (entries.some(entry => entry.isDirectory) || droppedFiles.length !== 1 || !IMAGE_PATTERN.test(droppedFiles[0]?.name || ''))) {
    return { images: [], failures: [{ name: '参考图', reason: '参考图请只拖入一张 PNG / JPG 图片，不读取文件夹。' }], unsupportedDirectory: false };
  }
  const unknownFiles = droppedFiles.filter(file => !IMAGE_PATTERN.test(file.name) && file.size === 0 && !file.type);
  if (entries.length) {
    const collected = await collectDroppedEntries(entries);
    failures.push(...collected.failures);
    // Some drag providers expose entries for folders but only File objects for loose images.
    const fallbackFiles = snapshots.filter(item => !item.entry && item.file).map(item => item.file!);
    const unsupportedDirectory = snapshots.some(item => !item.entry && (!item.file || (!IMAGE_PATTERN.test(item.file.name) && item.file.size === 0 && !item.file.type)));
    if (unsupportedDirectory) failures.push({ name: '文件夹', reason: '当前浏览器无法读取部分拖入的文件夹，请点击“导入文件夹”选择。' });
    let templateContent: string | undefined, templateError: string | undefined;
    if (collected.templateFile) {
      try {
        if (collected.templateFile.size > 256 * 1024 * 1024) throw new Error('默认版式超过 256 MB。');
        templateContent = await collected.templateFile.text(); JSON.parse(templateContent);
      } catch (error) { templateContent = undefined; templateError = error instanceof Error ? error.message : '默认版式无法读取。'; }
    }
    return { images: await decodeFiles([...collected.files, ...fallbackFiles.map(file => ({ file, relativePath: file.webkitRelativePath || file.name }))], failures), failures, unsupportedDirectory,
      libraryName: entries.length === 1 && entries[0].isDirectory ? entries[0].name : '拖入的素材', templateContent, templateError };
  }
  const unsupportedDirectory = unknownFiles.length > 0 || (droppedFiles.length === 0 && items.some(item => item.kind === 'file'));
  if (unsupportedDirectory) failures.push({ name: '文件夹', reason: '当前浏览器无法读取拖入的文件夹，请点击“导入文件夹”选择。' });
  return { images: await decodeFiles(droppedFiles.map(file => ({ file, relativePath: file.webkitRelativePath || file.name })), failures), failures, unsupportedDirectory };
}
