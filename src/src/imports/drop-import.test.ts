import test from 'node:test';
import assert from 'node:assert/strict';
import { collectDroppedEntries } from './drop-import.ts';

const fileEntry = (name: string, fail = false) => ({
  name, isFile: true, isDirectory: false,
  file(success: (file: File) => void, failure: (error: Error) => void) { fail ? failure(new Error('模拟读取失败')) : success(new File(['bytes'], name)); },
});
const directory = (name: string, batches: ReturnType<typeof fileEntry>[][]) => ({
  name, isFile: false, isDirectory: true,
  createReader() { let index = 0; return { readEntries(success: (entries: ReturnType<typeof fileEntry>[]) => void) { success(batches[index++] || []); } }; },
});

test('reads repeated directory batches beyond 100 entries; handles subfolders, mixed formats and individual failures', async () => {
  const initial = Array.from({ length: 100 }, (_, i) => fileEntry(`${i}.PNG`));
  const tail = [fileEntry('最后一张.jpg'), fileEntry('忽略.txt'), fileEntry('坏项.png', true)];
  const sub = directory('子目录', [[fileEntry('嵌套.jpeg')]]);
  const root = { ...directory('根目录', []), createReader() { let index = 0; const batches = [initial, [...tail, sub], []]; return { readEntries(success: (entries: Array<ReturnType<typeof fileEntry> | typeof sub>) => void) { success(batches[index++] || []); } }; } };
  const result = await collectDroppedEntries([root]);
  assert.equal(result.files.length, 102);
  assert(result.files.some(item => item.relativePath === '根目录/子目录/嵌套.jpeg'));
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].name, '根目录/坏项.png');
});
test('empty folders and empty drag lists are harmless', async () => {
  assert.deepEqual(await collectDroppedEntries([]), { files: [], failures: [] });
  assert.deepEqual(await collectDroppedEntries([directory('空目录', [[]])]), { files: [], failures: [] });
});

test('merges every dropped root and nested folder, without choosing one of several root templates', async () => {
  const first = directory('素材包甲', [[fileEntry('同名.PNG'), fileEntry('默认版式.decor.json')]]);
  const nested = directory('子目录', [[fileEntry('另一张.jpeg')]]);
  const second = { ...directory('素材包乙', []), createReader() { let index = 0; return { readEntries(success: (entries: Array<ReturnType<typeof fileEntry> | typeof nested>) => void) { success(index++ ? [] : [fileEntry('同名.PNG'), nested, fileEntry('默认版式.decor.json'), fileEntry('坏项.jpg', true)]); } }; } };
  const result = await collectDroppedEntries([first, second, fileEntry('单张.jpg')]);
  assert.deepEqual(result.files.map(item => item.relativePath).sort(), ['单张.jpg', '素材包乙/同名.PNG', '素材包乙/子目录/另一张.jpeg', '素材包甲/同名.PNG'].sort());
  assert.equal(result.templateFile, undefined);
  assert.equal(result.failures.length, 1);
  const single = await collectDroppedEntries([directory('单个包', [[fileEntry('默认版式.decor.json')]])]);
  assert.equal(single.templateFile?.name, '默认版式.decor.json');
});

test('keeps readable images at the shared batch cap and reports the unscanned remainder once', async () => {
  const result = await collectDroppedEntries([
    directory('包一', [Array.from({ length: 200 }, (_, i) => fileEntry(`${i}.png`))]),
    directory('包二', [Array.from({ length: 150 }, (_, i) => fileEntry(`${i}.jpg`))]),
  ]);
  assert.equal(result.files.length, 300);
  assert.equal(result.failures.length, 1);
  assert.match(result.failures[0].reason, /剩余内容未读取/);
});
