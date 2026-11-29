import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

// node:sqlite is a prefix-only builtin; keep it external explicitly.
const root = dirname(fileURLToPath(import.meta.url));
const nodeExternals = ['node:sqlite'];

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        external: nodeExternals,
        input: {
          index: resolve(root, 'src/main/index.ts'),
          runtime: resolve(root, 'src/runtime/worker.ts'),
        },
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        input: { index: resolve(root, 'src/preload/index.ts') },
        // Sandboxed preloads must be CommonJS.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve(root, 'src/renderer'),
    build: {
      rollupOptions: { input: { index: resolve(root, 'src/renderer/index.html') } },
    },
    plugins: [react()],
  },
});
