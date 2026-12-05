// Copied from kit/scripts/kit-page.js by kit/sync.mjs. Change it there, not here.
// A Vite plugin for apps that draw their main page their own way (Fernweh's map, Stammbaum's
// tree) but show some pages in the kit's look, like the settings: `import 'virtual:kit-page.css'`
// brings the kit's base.css for what's inside .kit-page only, so it can't reach the rest
// (body and :root become .kit-page itself).
//
// plugins: [vue(), kitPage(new URL('web/src/kit/base.css', import.meta.url))]

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ID = 'virtual:kit-page.css';

/** @param {URL | string} baseCss the app's copy of kit/web/base.css */
export function kitPage(baseCss) {
  const file = baseCss instanceof URL ? fileURLToPath(baseCss) : baseCss;
  return {
    name: 'kit-page-css',
    /** @param {string} source */
    resolveId: (source) => (source === ID ? `\0${ID}` : null),
    /** @param {string} resolved */
    load(resolved) {
      if (resolved !== `\0${ID}`) return null;
      // @ts-ignore Vite's plugin context
      this.addWatchFile(file);
      const css = readFileSync(file, 'utf8')
        .replace(/^html \{[^}]*\}$/m, '')
        .replace(/^body \{/m, '& {')
        .replaceAll(':root', '&');
      return `.kit-page {\n${css}\n}\n`;
    },
  };
}
