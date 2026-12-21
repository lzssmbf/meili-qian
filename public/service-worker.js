const CACHE_NAME = 'meili-money-shell-v2'
const APP_PATH = '/meili-qian/'

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(async (cache) => {
        const response = await fetch(APP_PATH)
        if (!response.ok) throw new Error('The app shell could not be cached for offline use.')
        await cache.put(APP_PATH, response.clone())
        const html = await response.text()
        const builtAssets = Array.from(html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g), (match) => match[1])
        await cache.addAll([
          ...builtAssets,
          `${APP_PATH}manifest.webmanifest`,
          `${APP_PATH}app-icon.svg`,
          `${APP_PATH}app-icon-192.png`,
          `${APP_PATH}app-icon-512.png`,
        ])
      })
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((name) => name.startsWith('meili-money-shell-') && name !== CACHE_NAME).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(APP_PATH)) return

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request)
        const copy = response.clone()
        void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy))
        return response
      } catch {
        const cache = await caches.open(CACHE_NAME)
        const cached = await cache.match(APP_PATH)
        return cached ?? new Response('You are offline. Reconnect to load Meili Money.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        })
      }
    })())
    return
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME)
    const cacheKey = new Request(`${url.origin}${url.pathname}`)
    const cached = await cache.match(cacheKey)
    if (cached) return cached
    try {
      const response = await fetch(request)
        if (response.ok) {
          const copy = response.clone()
          void cache.put(cacheKey, copy)
        }
        return response
    } catch {
      return new Response('This resource is not available offline.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    }
  })())
})
