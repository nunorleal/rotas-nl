const cacheName = 'rotas-nl-__VERSION__'
const assets = __FILES__
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(assets)))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('rotas-nl-') && key !== cacheName)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin ||
      url.pathname.startsWith('/api/')) return
  if (event.request.mode === 'navigate') {
    event.respondWith(caches.open(cacheName).then(async cache =>
      await cache.match('/index.html') ?? fetch(event.request)))
  } else if (assets.includes(url.pathname)) {
    event.respondWith(caches.open(cacheName).then(async cache =>
      await cache.match(url.pathname) ?? fetch(event.request)))
  }
})
