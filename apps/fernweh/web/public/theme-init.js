// Light or dark before the first paint, as the kit's theme.js keeps it (a file, not inline in
// index.html: Fernweh's Content-Security-Policy allows scripts from itself only)
try { var t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t } catch (e) {}
