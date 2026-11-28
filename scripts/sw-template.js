const scope = new URL(self.registration.scope)
const cachePrefix = 'rotas-nl:' + scope.pathname + ':'
const cacheName = cachePrefix + '__VERSION__'
const assets = __FILES__.map(file => new URL(file, scope).pathname)
const shell = new URL('index.html', scope).pathname
const apiPath = new URL('api/', scope).pathname
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(assets)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => (key.startsWith(cachePrefix) || (scope.pathname === '/' && key.startsWith('rotas-nl-'))) &&
      key !== cacheName)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin ||
      !url.pathname.startsWith(scope.pathname) || url.pathname.startsWith(apiPath)) return
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request, { cache: 'no-cache' }).catch(async error => {
      const cache = await caches.open(cacheName)
      const offline = await cache.match(shell)
      if (offline) return offline
      throw error
    }))
  } else if (assets.includes(url.pathname)) {
    event.respondWith(caches.open(cacheName).then(async cache =>
      await cache.match(url.pathname) ?? fetch(event.request)))
  }
})
