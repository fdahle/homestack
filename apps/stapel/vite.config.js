import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// Stapel opens without a network (to look things up in a comic shop): the service worker keeps
// the app itself and the last answers of its pages (web/sw.js). This writes dist/sw.js from
// web/sw.js with the list of built files, and a version that changes with them, so a new build
// replaces the old copy.
function serviceWorker() {
  return {
    name: 'stapel-service-worker',
    apply: 'build',
    // After Vite's own plugins, so index.html is in the bundle too
    enforce: 'post',
    generateBundle(options, bundle) {
      const built = Object.keys(bundle).filter((f) => !f.endsWith('.map')).map((f) => `/${f}`);
      const files = [...built, '/theme-init.js', '/manifest.webmanifest', '/icon.svg', '/icon-192.png'];
      const version = createHash('sha256').update(built.join('\n')).digest('hex').slice(0, 12);
      const source = readFileSync(new URL('./web/sw.js', import.meta.url), 'utf8')
        .replace('__FILES__', JSON.stringify(files))
        .replace('__VERSION__', version);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  root: 'web',
  plugins: [vue(), serviceWorker()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: {
    port: 5167,
    // `npm run dev` (API on :3067) + `npm run dev:web` (this, with hot reload)
    proxy: { '/api': 'http://localhost:3067', '/covers': 'http://localhost:3067' },
  },
});
