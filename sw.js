// 인계 메모 서비스 워커: 앱 파일을 캐시해 오프라인에서도 열리게 합니다.
// 앱을 수정해서 다시 올릴 때는 아래 VER와 index.html의 APP_VER를 같이 올려 주세요 (예: v1.5 → v1.6).
// 그러면 앱을 쓰는 사람 화면 위쪽에 "새 버전이 있어요 · 업데이트" 알림이 뜹니다.
const VER = 'v1.9';
const CACHE = 'handover-memo-' + VER;
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', e => {
  // 브라우저 캐시를 거치지 않고 서버에서 새로 받아 저장
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('handover-memo-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// 화면에서 버전을 물으면 답하기 (새 버전 알림용)
self.addEventListener('message', e => {
  if (e.data === 'ver' && e.ports[0]) e.ports[0].postMessage(VER);
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    // 페이지: 온라인이면 최신 버전, 오프라인이면 캐시
    e.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); return res; })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }
  e.respondWith(caches.match(req).then(hit => hit || fetch(req)));
});
