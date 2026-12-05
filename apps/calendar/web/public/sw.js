// No offline caching: the data should always be the server's current state.
// The service worker is here so the app can be installed, and for the meeting reminders (push).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// --- the meeting reminders (server/reminders.js): a tap opens the event, "Teilnehmen" the meeting ---

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // shown with the defaults below
  }
  event.waitUntil(self.registration.showNotification(data.title || 'Calendar', {
    body: data.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: data.tag || 'calendar',
    data: { url: data.url || '/', join: data.join || null },
    ...(data.join && { actions: [{ action: 'join', title: data.joinLabel || 'Join' }] }),
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { url: path, join } = event.notification.data || {};
  if (event.action === 'join' && join) {
    event.waitUntil(self.clients.openWindow(join));
    return;
  }
  const url = new URL(path || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find((w) => w.url.startsWith(self.location.origin));
    if (open) {
      await open.focus();
      return open.navigate(url);
    }
    return self.clients.openWindow(url);
  })());
});
