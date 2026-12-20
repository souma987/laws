// Service Workerの配置場所からベースパスを自動取得
const BASE_PATH = self.location.pathname.replace(/\/sw\.js$/, '');
const CACHE_PREFIX = `laws-pwa:${BASE_PATH}/:`;
// GitHub Pagesの配信成果物でのみ設定する。
const DEPLOYMENT_ID = '';
const CACHE_NAME = `${CACHE_PREFIX}${DEPLOYMENT_ID || 'v8'}`;
const IS_LOCAL = ['localhost', '127.0.0.1', '[::1]'].includes(self.location.hostname);

// キャッシュ対象のリソース
const ASSETS_TO_CACHE = [
  `${BASE_PATH}/`,
  `${BASE_PATH}/index.html`,
  `${BASE_PATH}/app.js`,
  `${BASE_PATH}/js/settings.js`,
  `${BASE_PATH}/js/law-data.js`,
  `${BASE_PATH}/js/law-reader.js`,
  `${BASE_PATH}/js/law-renderer.js`,
  `${BASE_PATH}/js/law-search.js`,
  `${BASE_PATH}/manifest.json`,
  `${BASE_PATH}/icons/favicon.ico`,
  `${BASE_PATH}/icons/favicon.svg`,
  `${BASE_PATH}/icons/favicon-96x96.png`,
  `${BASE_PATH}/icons/apple-touch-icon.png`,
  `${BASE_PATH}/icons/web-app-manifest-192x192.png`,
  `${BASE_PATH}/icons/web-app-manifest-512x512.png`
];

const CACHE_URLS = new Set(
  ASSETS_TO_CACHE.map((path) => new URL(path, self.location.href).href)
);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE.map((path) => new Request(path, {
        cache: 'reload',
        priority: 'low'
      })));
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cache) => {
          if (cache.startsWith(CACHE_PREFIX) && cache !== CACHE_NAME) {
            return caches.delete(cache);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

async function loadAsset(event, url) {
  let cache;
  let cachedResponse;
  try {
    cache = await caches.open(CACHE_NAME);
    cachedResponse = await cache.match(url);
  } catch (error) {
    console.warn('Failed to read cached asset:', url, error);
  }

  const networkResponse = fetch(event.request, { cache: 'no-cache' });
  const update = networkResponse.then((response) => {
    if (cache && response.status === 200 && response.type === 'basic') {
      return cache.put(url, response.clone()).catch((error) => {
        console.warn('Failed to cache asset:', url, error);
      });
    }
  });
  event.waitUntil(update.catch(() => {}));
  if (!IS_LOCAL && cachedResponse) return cachedResponse;
  return networkResponse.catch((error) => {
    if (cachedResponse) return cachedResponse;
    throw error;
  });
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const requestUrl = new URL(event.request.url);
  requestUrl.search = '';
  const cleanUrl = requestUrl.href;

  if (!CACHE_URLS.has(cleanUrl)) return;

  event.respondWith(loadAsset(event, cleanUrl));
});
