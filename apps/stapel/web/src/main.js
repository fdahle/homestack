import { createApp } from 'vue';
import './i18n.js';
import './icons.js';
import App from './App.vue';
import { onLogout } from './kit/api.js';
import { router } from './router.js';
import './kit/tokens.css';
import './kit/base.css';
import './style.css';

createApp(App).use(router).mount('#app');

// The service worker keeps the app and the last answers of its pages for a shop without signal
// (web/sw.js). Those answers are yours: logging out deletes them.
if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js').catch(() => {});
onLogout({ after: async () => globalThis.caches?.delete('stapel-api') });
