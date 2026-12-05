// Pictures and files shared from another app on the phone (the manifest's share_target posts
// them to /share). The service worker (web/sw.js) puts them into the cache "notizbuch-share"
// as /shared/0, /shared/1, …, with the name in X-Name; this takes them out again, once.

export const SHARE_CACHE = 'notizbuch-share';

const index = (request) => Number(new URL(request.url).pathname.split('/').pop()) || 0;

// → File[] (empty when nothing waits or the browser has no caches)
export async function takeSharedFiles(cacheStorage = globalThis.caches) {
  if (!cacheStorage) return [];
  const cache = await cacheStorage.open(SHARE_CACHE);
  const requests = [...(await cache.keys())].sort((a, b) => index(a) - index(b));
  const files = [];
  for (const request of requests) {
    const response = await cache.match(request);
    if (response) {
      const blob = await response.blob();
      const name = decodeURIComponent(response.headers.get('X-Name') || '') || `Datei ${files.length + 1}`;
      files.push(new File([blob], name, { type: response.headers.get('Content-Type') || blob.type }));
    }
    await cache.delete(request);
  }
  return files;
}
