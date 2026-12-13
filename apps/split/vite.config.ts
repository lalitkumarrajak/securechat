import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { federation } from '@module-federation/vite';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';
import { DEV_PROXY, FEDERATION, precompress, sharedCheck } from '../../vite.shared';

// The English model for reading receipt screenshots (ocr.ts), served by Sanga at /apps/split/ocr/
// rather than fetched from a CDN. Named without .gz: the server leaves .gz files out (they're the
// precompressed copies), and Tesseract unpacks it by its first bytes anyway.
const MODEL = createRequire(import.meta.url).resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');
function ocrModel(): Plugin {
  return {
    name: 'ocr-model',
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'ocr/eng.traineddata', source: fs.readFileSync(MODEL) }); },
    configureServer(server) {
      server.middlewares.use('/apps/split/ocr/eng.traineddata', (_req, res) => { res.setHeader('Content-Type', 'application/octet-stream'); res.end(fs.readFileSync(MODEL)); });
    },
  };
}

// Split, a separate app: served from /apps/split/. The shell loads remoteEntry.js and './App' when
// the Split tab is opened; index.html runs it on its own. Nothing of it is downloaded before that.
export default defineConfig({
  root: import.meta.dirname,
  base: '/apps/split/',
  plugins: [
    react(), tailwindcss(),
    federation({ name: 'split', filename: 'remoteEntry.js', exposes: { './App': './src/App.tsx' }, ...FEDERATION }),
    precompress(), sharedCheck(), ocrModel(),
  ],
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
  server: { port: 5176, proxy: DEV_PROXY },
  test: { include: ['src/**/*.test.ts'] },
});
