import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export default defineConfig(({ mode }) => {
  const variant = mode === 'handcopy' ? 'handcopy' : 'decor';
  const appRoot = fileURLToPath(new URL('.', import.meta.url));
  const headless = process.env.TIANXING_HEADLESS_BUILD === '1';
  return {
  define: { __TIANXING_APP_VARIANT__: JSON.stringify(variant) },
  base: './',
  server: { host: '127.0.0.1', port: 5188, strictPort: true },
  build: { target: 'es2022', sourcemap: false, outDir: resolve(appRoot, 'dist', headless ? 'headless' : variant), emptyOutDir: false,
    ...(headless ? { rollupOptions: { input: resolve(appRoot, 'headless.html') } } : {}) },
  };
});
