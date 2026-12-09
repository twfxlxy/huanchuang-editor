const fs = require('node:fs/promises');
const path = require('node:path');

const IMAGE_PATTERN = /\.(png|jpe?g)$/i;
const pathKey = value => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);

/** Only receives paths from the native chooser or preload's user-dropped File objects. */
async function collectImageInputs(inputs, { maxCount = 300, includeRootName = true } = {}) {
  if (!Array.isArray(inputs) || inputs.length > 300 || inputs.some(value => typeof value !== 'string' || !path.isAbsolute(value))) {
    throw new Error('导入内容无效，请选择或拖入图片和文件夹。');
  }
  const files = new Map(), visitedDirectories = new Set(), directories = [], failures = [];
  const roots = [...new Map(inputs.map(input => [pathKey(input), path.resolve(input)])).values()];
  let limitReached = false;
  function add(filePath, relativePath) {
    const key = pathKey(filePath);
    if (files.has(key) || limitReached) return;
    if (files.size >= maxCount) {
      limitReached = true;
      failures.push(`一次最多读取 ${maxCount} 张图片，剩余内容未读取，请分批导入。`);
      return;
    }
    files.set(key, { filePath, relativePath });
  }
  async function walk(directory, prefix) {
    const key = pathKey(directory);
    if (visitedDirectories.has(key) || limitReached) return;
    visitedDirectories.add(key);
    let entries;
    try { entries = await fs.readdir(directory, { withFileTypes: true }); }
    catch { failures.push(`${prefix || path.basename(directory)}：文件夹无法读取，已跳过。`); return; }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
    for (const entry of entries) {
      if (limitReached) break;
      // Includes Windows junctions; never follow a link outside the selected roots or around a loop.
      if (entry.isSymbolicLink()) continue;
      const filePath = path.join(directory, entry.name);
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(filePath, relativePath);
      else if (entry.isFile() && IMAGE_PATTERN.test(entry.name)) add(filePath, relativePath);
    }
  }
  for (const input of roots) {
    if (limitReached) break;
    try {
      const info = await fs.lstat(input);
      if (info.isSymbolicLink()) { failures.push(`${path.basename(input)}：不读取快捷链接。`); continue; }
      if (info.isDirectory()) {
        directories.push(input);
        await walk(input, includeRootName ? path.basename(input) : '');
      } else if (info.isFile() && IMAGE_PATTERN.test(input)) add(input, path.basename(input));
    } catch (error) { failures.push(`${path.basename(input)}：${error.message}`); }
  }
  return { files: [...files.values()], directories, failures, singleDirectory: roots.length === 1 && directories.length === 1 ? directories[0] : undefined };
}

module.exports = { collectImageInputs };
