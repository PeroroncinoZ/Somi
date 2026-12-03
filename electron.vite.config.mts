import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

// node:sqlite is a prefix-only builtin; keep it external explicitly.
const root = dirname(fileURLToPath(import.meta.url));
const nodeExternals = ['node:sqlite'];
// SOMI_EXCLUDE_ART=1 builds bundle no character art (required for any packaged
// or shared build; DECISIONS D-034). The renderer falls back to the vector portrait.
const excludeArt = process.env.SOMI_EXCLUDE_ART === '1';

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        external: nodeExternals,
        input: {
          index: resolve(root, 'src/main/index.ts'),
          runtime: resolve(root, 'src/runtime/worker.ts'),
          wake: resolve(root, 'src/wake/worker.ts'),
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
    resolve: {
      alias: excludeArt ? [{ find: /^(.*)\/art-files$/, replacement: '$1/art-files.empty' }] : [],
    },
  },
});
