import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// The settings are pages in the kit's look, as in every homestack app, but the map has a look of
// its own: `import 'virtual:kit-page.css'` brings the kit's base.css for what's inside .kit-page
// only, so it can't reach the map's panels and dialogs (body and :root become .kit-page itself).
function kitPageCss() {
  const id = 'virtual:kit-page.css'
  const file = fileURLToPath(new URL('web/src/kit/base.css', import.meta.url))
  return {
    name: 'kit-page-css',
    resolveId: (source) => (source === id ? `\0${id}` : null),
    load(resolved) {
      if (resolved !== `\0${id}`) return null
      this.addWatchFile(file)
      const css = readFileSync(file, 'utf8')
        .replace(/^html \{[^}]*\}$/m, '')
        .replace(/^body \{/m, '& {')
        .replaceAll(':root', '&')
      return `.kit-page {\n${css}\n}\n`
    },
  }
}

// The frontend lives in web/, as in every homestack app; the build goes to dist/, which the
// server sends (server/server.js). web/ and server/ both use shared/ (dates, marker fields).
export default defineConfig({
  root: 'web',
  envDir: '..',
  plugins: [vue(), kitPageCss()],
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
