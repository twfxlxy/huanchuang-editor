#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const only = process.argv[2];
const variants = only ? [only] : ['decor', 'handcopy'];
if (variants.some(value => !['decor', 'handcopy'].includes(value))) {
  console.error('Usage: node scripts/test-variants.cjs [decor|handcopy]');
  process.exit(2);
}
const tests = ['src/core', 'src/imports', 'src/library'].flatMap(dir =>
  fs.readdirSync(path.join(root, dir)).filter(file => file.endsWith('.test.ts')).map(file => path.join(dir, file))
);
let failed = false;
for (const variant of variants) {
  const result = spawnSync(process.execPath, ['--experimental-strip-types', '--test', '--test-reporter=tap', ...tests], {
    cwd: root, encoding: 'utf8', env: { ...process.env, TIANXING_APP_VARIANT: variant },
  });
  process.stdout.write(result.stdout || '');
  if (result.stderr) process.stderr.write(result.stderr);
  const total = Number(result.stdout?.match(/^1\.\.(\d+)/m)?.[1] || 0);
  const passed = Number(result.stdout?.match(/^# pass (\d+)/m)?.[1] || 0);
  const errors = Number(result.stdout?.match(/^# fail (\d+)/m)?.[1] || 0);
  console.log(`[${variant}] ${passed}/${total} passed${errors ? `, ${errors} failed` : ''}`);
  if (result.status !== 0 || errors || !total || passed !== total) failed = true;
}
process.exit(failed ? 1 : 0);
