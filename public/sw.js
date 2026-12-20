// Only store the same-origin app shell. The UI manages the weather cache and its dates.
const cacheName = 'naijasky-shell-3'
const assetPattern = /\/?assets\/[\w.-]+\.(?:js|css|woff2?|webp|png|jpe?g|svg)/g
const assetsIn = (text) =>
  Array.from(text.matchAll(assetPattern), (m) => '/' + m[0].replace(/^\//, ''))
// Install icons: useful offline but never worth failing an install over.
const icons = ['/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png']

// Stores a page and every file it needs, then removes /assets/ files it no longer uses. Files
// named in the page are required; fonts in CSS and chunks imported by scripts are found by
// scanning those files, and icons are added, all stored when available. The page is stored last,
// so the cached shell never names files that are missing.
async function storeShell(cache, page) {
  const html = await page.clone().text()
  const required = new Set([...assetsIn(html), '/zuma.webp', '/logo.svg', '/app.webmanifest'])
  const found = new Set([...required, ...icons])
  for (const path of found) {
    try {
      // Hashed files never change, so a stored copy is reused.
      const stored = path.startsWith('/assets/') && (await cache.match(path))
      const response = stored || (await fetch(path))
      if (response.status !== 200) throw Error('App shell file unavailable')
      if (/\.(?:js|css)$/.test(path))
        for (const more of assetsIn(await response.clone().text())) found.add(more)
      if (!stored) await cache.put(path, response)
    } catch (error) {
      if (required.has(path)) throw error
    }
  }
  await cache.put('/', page)
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname
    if (path.startsWith('/assets/') && !found.has(path)) await cache.delete(request)
  }
}
// sw.js itself rarely changes between deploys, so a new shell is noticed on navigation.
async function refreshShell(cache, page) {
  const old = await cache.match('/')
  const files = assetsIn(await page.clone().text()).join()
  if (old && assetsIn(await old.text()).join() === files) return cache.put('/', page)
  await storeShell(cache, page)
}

self.addEventListener('install', (event) =>
  event.waitUntil(
    (async () => {
      const home = await fetch('/', { cache: 'reload' })
      if (home.status !== 200) throw Error('App shell unavailable')
      await storeShell(await caches.open(cacheName), home)
      await self.skipWaiting()
    })(),
  ),
)
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith('naijasky-') && name !== cacheName) await caches.delete(name)
      await self.clients.claim()
    })(),
  ),
)
// Storage failures (such as a full quota) must not break a response that arrived.
const store = (event, cache, key, response) =>
  event.waitUntil(cache.put(key, response).catch(() => {}))
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    event.request.method !== 'GET'
  )
    return
  event.respondWith(
    (async () => {
      const cache = await caches.open(cacheName)
      if (event.request.mode === 'navigate') {
        // The app uses hash routes, so the only page is the shell at '/'.
        const shell = url.pathname === '/' || url.pathname === '/index.html'
        try {
          const html = await fetch(event.request)
          if (shell && html.status === 200 && !html.redirected)
            event.waitUntil(refreshShell(cache, html.clone()).catch(() => {}))
          if (html.ok || !shell) return html
          return (await cache.match('/')) || html
        } catch {
          return (shell && (await cache.match('/'))) || Response.error()
        }
      }
      const cached = await cache.match(event.request)
      if (cached && url.pathname.startsWith('/assets/')) return cached
      let response
      try {
        response = await fetch(event.request)
      } catch {
        return cached || Response.error()
      }
      if (response.status === 200) store(event, cache, event.request, response.clone())
      return response
    })(),
  )
})
