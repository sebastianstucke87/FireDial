// Keeps the phone page itself on the phone, so it opens without a connection. The network comes
// first: a new version is there the next time the page is opened. It never sees the user's data: what goes
// to Google or Microsoft passes it by.

interface FetchEvent extends Event {
  readonly request: Request
  respondWith(response: Promise<Response>): void
}
interface LifeEvent extends Event {
  waitUntil(work: Promise<unknown>): void
}
declare const self: {
  readonly registration: { readonly scope: string }
  addEventListener(type: 'fetch', listener: (event: FetchEvent) => void): void
  addEventListener(type: 'install' | 'activate', listener: (event: LifeEvent) => void): void
}

const CACHE = 'firedial-page'
const PATIENCE = 3000 // ms the network has before the phone's own copy is shown
const FILES = [
  './',
  'main.js',
  'paint.js',
  'mobile.css',
  'manifest.webmanifest',
  'fonts/onest-latin.woff2',
  'fonts/onest-latin-ext.woff2',
  'icons/icon-192.png'
]

async function fromNetwork(request: Request): Promise<Response> {
  const response = await fetch(request, { cache: 'no-cache' })
  if (response.ok) await (await caches.open(CACHE)).put(request, response.clone())
  return response
}

async function respond(request: Request): Promise<Response> {
  const network = fromNetwork(request)
  const kept = await (await caches.open(CACHE)).match(request, { ignoreSearch: true })
  if (!kept) return network
  const late = new Promise<Response>((resolve) => {
    setTimeout(() => {
      resolve(kept)
    }, PATIENCE)
  })
  return Promise.race([network.catch(() => kept), late])
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'no-cache' })))))
})
self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method === 'GET' && request.url.startsWith(self.registration.scope)) event.respondWith(respond(request))
})
