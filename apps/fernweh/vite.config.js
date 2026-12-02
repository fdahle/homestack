import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { kitPage } from './scripts/kit/kit-page.js'

// The frontend lives in web/, as in every homestack app; the build goes to dist/, which the
// server sends (server/server.js). web/ and server/ both use shared/ (dates, marker fields).
export default defineConfig({
  root: 'web',
  envDir: '..',
  // The settings are pages in the kit's look over the map (scripts/kit/kit-page.js)
  plugins: [vue(), kitPage(new URL('web/src/kit/base.css', import.meta.url))],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    modulePreload: { polyfill: false },
  },
  server: {
    host: true,
    port: 5163,
    // shared/ is next to web/, outside Vite's root
    fs: { allow: ['..'] },
    // `npm run dev` (API on :3063) + `npm run dev:web` (this, with hot reload)
    proxy: {
      '/api': 'http://localhost:3063',
    },
  },
})
