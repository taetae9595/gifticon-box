/* 내 기프티콘함 — 오프라인에서도 열리도록 앱 껍데기를 캐시한다.
   사진·정보는 IndexedDB에 있고, 여기서는 화면 파일(Cache Storage)만 다룬다.
   · 같은 오리진 화면 파일: stale-while-revalidate — 캐시에 있으면 즉시 내주고,
     새 버전은 뒤에서 조용히 받아 캐시를 갱신한다. (느린 네트워크를 기다리지 않음)
   · 캐시에 없는 요청만 네트워크로 가고, 실패하면 index.html로 대체한다. */
const CACHE = 'gifticon-box-v4';
const SHELL = [
  './',
  './index.html',
  './styles.css?v=4',
  './app.js?v=4',
  './ocr-date.js?v=4',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png'
];
const OCR_ASSET = /cdn\.jsdelivr\.net\/npm\/tesseract\.js(-core)?@/;
const REVALIDATE_TIMEOUT_MS = 15000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== CACHE + '-ocr').map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* 네트워크에서 새 버전을 받아(HTTP 캐시 건너뜀) 성공하면 캐시에 덮어쓴다.
   응답이 오래 걸리면 스스로 끊는다. */
function fetchFresh(req, cache) {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), REVALIDATE_TIMEOUT_MS) : null;
  return fetch(req, { cache: 'no-cache', signal: ctrl ? ctrl.signal : undefined })
    .then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        cache.put(req, copy).catch(() => {});
      }
      return res;
    })
    .finally(() => { if (timer) clearTimeout(timer); });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // OCR 도구(스크립트·WASM)는 한 번 받아두면 오프라인에서도 다시 쓸 수 있게
  if (OCR_ASSET.test(url.href)) {
    event.respondWith(
      caches.open(CACHE + '-ocr').then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
        return res;
      }).catch(() => fetch(req))
    );
    return;
  }

  if (url.origin !== location.origin) return;

  // 화면 파일: 캐시 우선(stale) + 뒤에서 갱신(while-revalidate)
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      let hit = await cache.match(req);
      if (!hit && req.mode === 'navigate') hit = await cache.match('./index.html');

      // 캐시에 없을 때만 네트워크에서 기다린다
      const fromNetwork = fetchFresh(req, cache)
        .catch(async () => {
          if (req.mode === 'navigate') {
            const fallback = await cache.match('./index.html');
            if (fallback) return fallback;
          }
          return cache.match(req).then((c) => c || Response.error());
        });

      if (hit) {
        // 이미 받아 둔 화면을 바로 보여 주고, 새 버전 받기는 백그라운드에서 이어 간다
        event.waitUntil(fromNetwork.catch(() => {}));
        return hit;
      }
      return fromNetwork;
    })
  );
});
