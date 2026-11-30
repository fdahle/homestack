// Light or dark as chosen in the menu, before the first paint (kit/theme.js). A file, not inline
// in index.html: the server's Content-Security-Policy allows scripts from the app itself only.
// The single-file build (--mode single) puts it back inline, see vite.config.ts.
try { var t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t } catch (e) {}
