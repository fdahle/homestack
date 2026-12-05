// Light or dark as chosen in the settings, before the first paint (kit/theme.js). A file, not
// inline in index.html: the page's Content-Security-Policy runs scripts from the app itself only.
try{var t=localStorage.getItem('theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}
