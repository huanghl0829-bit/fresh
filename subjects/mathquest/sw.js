// MathQuest service worker: offline support with versioned caches.
//   - SHELL (mq-shell-<VERSION>): the app shell — index.html, CSS, every JS module the shell imports, the
//     catalogue, KaTeX and its fonts, Inter, icons (tests/precache.test.mjs checks the list against the imports
//     and the fonts KaTeX needs for the content). Served cache-first, so one version of the app is served as a
//     whole: a release (a new VERSION) installs a new SHELL next to the old one, and the new worker waits
//     until every tab has closed or the page asks it to take over (the "Reload" button in the update toast).
//     Each worker reads only its own caches, so an open tab never mixes old and new modules.
//   - page navigations: the shell's index.html (no network wait, so a stalled connection cannot hang the app);
//     other documents in scope (an mp3 or .vtt opened in a tab) go to the network and are never stored as the shell.
//   - CONTENT (mq-content, kept across releases): topic modules, stale-while-revalidate, so topics opened
//     before an update still work offline afterwards.
//   - RUNTIME (mq-runtime-<VERSION>): other JS/CSS (stale-while-revalidate) and vendor files, fonts, icons
//     (cache-first).
//   - MEDIA (mq-media-v2, kept across releases): narration .json/.vtt network-first with a timeout (they change
//     when narration is regenerated); mp3 cache-first. The player asks for <id>.mp3?h=<narration hash>, so new
//     narration is a new URL. <audio> sends Range requests: a request from byte 0 that is not cached is answered
//     with the whole file (streamed, 206) and a copy is kept; later ranges are cut from the cached copy.
//   - the parent site's shared files (gis-points.js …): network first with a timeout, then the cached copy.
// Registered by js/app.js only on the real site (not on localhost/127.0.0.1, not with ?nosw).
// Bump VERSION with every release; it must start with js/config.js VERSION (tests/precache.test.mjs checks).
const VERSION = '2.2.0-2';
const SHELL = `mq-shell-${VERSION}`;
const RUNTIME = `mq-runtime-${VERSION}`;
const CONTENT = 'mq-content';
const MEDIA = 'mq-media-v2';
const KEEP = new Set([SHELL, RUNTIME, CONTENT, MEDIA]);
/** Network wait before a cached copy is used instead (stalled school Wi-Fi, captive portals). */
const NETWORK_TIMEOUT = 3000;

const PRECACHE = [
  './', 'index.html', 'manifest.webmanifest', 'favicon.svg', 'icons/icon-192.png',
  'css/app.css', 'css/video.css',
  'js/app.js', 'js/config.js', 'js/router.js', 'js/ui.js', 'js/topics.js', 'js/tex.js', 'js/catalog.js', 'js/store.js',
  'js/mastery.js', 'js/review.js', 'js/cat.js', 'js/check.js', 'js/expr.js', 'js/gen.js',
  'js/components/search.js', 'js/components/course.js', 'js/components/progress.js', 'js/components/practice.js',
  'js/components/question.js', 'js/components/charts.js',
  'js/pages/home.js', 'js/pages/topics.js', 'js/pages/topic.js', 'js/pages/check.js', 'js/pages/test.js', 'js/pages/path.js',
  'js/pages/review.js', 'js/pages/formulas.js', 'js/pages/me.js', 'js/pages/gear.js', 'js/progress-export.js',
  'js/gear.js', 'js/avatar.js',
  'js/video/engine.js', 'js/video/figure.js', 'js/video/player.js',
  'content/index.js',
  'vendor/katex/katex.min.js', 'vendor/katex/katex.min.css',
  'vendor/katex/fonts/KaTeX_Main-Regular.woff2', 'vendor/katex/fonts/KaTeX_Math-Italic.woff2',
  'vendor/katex/fonts/KaTeX_Main-Bold.woff2', 'vendor/katex/fonts/KaTeX_Main-Italic.woff2',
  'vendor/katex/fonts/KaTeX_Size1-Regular.woff2', 'vendor/katex/fonts/KaTeX_Size2-Regular.woff2',
  'vendor/katex/fonts/KaTeX_Size3-Regular.woff2', 'vendor/katex/fonts/KaTeX_Size4-Regular.woff2',
  'vendor/katex/fonts/KaTeX_AMS-Regular.woff2', 'vendor/katex/fonts/KaTeX_Script-Regular.woff2',
  'fonts/InterVariable.woff2'
];
const SHELL_PATHS = new Set(PRECACHE.map(p => (p === './' ? '' : p)));

const scope = new URL(self.registration.scope);
const INDEX = new URL('index.html', scope).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    // First install: the page has just downloaded these files, so take them from the HTTP cache (default mode)
    // rather than downloading the shell twice. A later release revalidates each file (no-cache: a 304 when the
    // server has the same file), so a stale HTTP-cached copy never ends up in the new version.
    const mode = self.registration.active ? 'no-cache' : 'default';
    // One missing file must not break the install: add what we can.
    await Promise.all(PRECACHE.map(path => cache.add(new Request(new URL(path, scope), {cache: mode})).catch(() => {})));
  })());
});

// No skipWaiting on install: an update waits until the page asks (or every tab has closed).
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('mq-') && !KEEP.has(key)) await caches.delete(key);
    await self.clients.claim();
  })());
});

/** The parent site's shared files (wallet, Fresh links). */
const PARENT = /\/(gis-points\.(js|css)|fresh-back\.js|fresh-home-link\.css|fresh\.svg)$/;

const cacheable = res => res && res.ok && res.status === 200 && res.type !== 'opaque';

async function put(cacheName, request, response) {
  if (!cacheable(response)) return;
  try { const c = await caches.open(cacheName); await c.put(request, response); } catch { /* quota or private mode */ }
}

async function match(cacheName, request, opts) {
  try { return await (await caches.open(cacheName)).match(request, opts); } catch { return undefined; }
}

const timeout = ms => new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));

/** Network first, but only for NETWORK_TIMEOUT: then the cached copy (the network still refreshes it). */
async function networkFirst(request, cacheName, event) {
  const network = fetch(request).then(res => { put(cacheName, request, res.clone()); return res; });
  try {
    return await Promise.race([network, timeout(NETWORK_TIMEOUT)]);
  } catch {
    const hit = await match(cacheName, request);
    if (hit) { event.waitUntil(network.then(() => {}, () => {})); return hit; }
    return network;                                            // nothing cached: keep waiting for the network
  }
}

async function cacheFirst(request, cacheName) {
  const hit = await match(cacheName, request);
  if (hit) return hit;
  const res = await fetch(request);
  put(cacheName, request, res.clone());
  return res;
}

/** The precached shell: always this worker's own copy (fetched and stored if the install missed it). */
async function shellFirst(request) {
  const hit = await match(SHELL, request, {ignoreSearch: true});
  if (hit) return hit;
  const res = await fetch(request);
  put(SHELL, request, res.clone());
  return res;
}

/** Cached copy now, refreshed in the background into the same cache (so the refresh is what is served next). */
async function staleWhileRevalidate(request, event, cacheName) {
  const hit = await match(cacheName, request);
  const network = fetch(request).then(res => { put(cacheName, request, res.clone()); return res; });
  if (hit) {
    event.waitUntil(network.then(() => {}, () => {}));
    return hit;
  }
  return network;
}

async function navigation(request, path) {
  if (path === '' || path === 'index.html') {
    const hit = (await match(SHELL, INDEX)) || (await match(SHELL, scope.href));
    if (hit) return hit;
    try {
      const res = await fetch(request);
      if (cacheable(res) && /text\/html/.test(res.headers.get('content-type') || '')) put(SHELL, INDEX, res.clone());
      return res;
    } catch {
      return Response.error();
    }
  }
  // Any other document in scope (video-lab.html, a .vtt or .mp3 opened in a tab): never the app shell.
  try { return await fetch(request); } catch { return (await match(RUNTIME, request)) || Response.error(); }
}

// ---- narration audio (Range requests)

/** A 206 for a byte range of a cached full response. */
async function sliceResponse(full, m) {
  const buf = await full.arrayBuffer();
  const size = buf.byteLength;
  const start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);
  const end = m[1] !== '' && m[2] !== '' ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start >= size || start > end) return new Response(null, {status: 416, headers: {'Content-Range': `bytes */${size}`}});
  return new Response(buf.slice(start, end + 1), {status: 206, statusText: 'Partial Content', headers: {
    'Content-Type': full.headers.get('content-type') || 'audio/mpeg', 'Content-Length': String(end - start + 1),
    'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes'}});
}

/** Drop older copies of the same file (an earlier narration hash). */
async function pruneOthers(cacheName, url) {
  try {
    const cache = await caches.open(cacheName);
    const path = new URL(url).pathname;
    for (const req of await cache.keys()) if (req.url !== url && new URL(req.url).pathname === path) await cache.delete(req);
  } catch { /* ignore */ }
}

async function rangedMedia(request, event) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
  const full = await match(MEDIA, request.url);
  if (full && m && (m[1] !== '' || m[2] !== '')) return sliceResponse(full, m);
  if (m && m[1] === '0' && m[2] === '') {
    // From the start and not cached yet: fetch the whole file once, play it as it streams, keep a copy.
    try {
      const res = await fetch(request.url, {credentials: 'same-origin'});
      const len = Number(res.headers.get('content-length'));
      if (res.status === 200 && res.body && len > 0) {
        const [play, keep] = res.body.tee();
        event.waitUntil((async () => {
          try {
            const c = await caches.open(MEDIA);
            await c.put(request.url, new Response(keep, {headers: {'Content-Type': res.headers.get('content-type') || 'audio/mpeg', 'Content-Length': String(len)}}));
            await pruneOthers(MEDIA, request.url);
          } catch { /* quota, or the download was cut off */ }
        })());
        return new Response(play, {status: 206, statusText: 'Partial Content', headers: {
          'Content-Type': res.headers.get('content-type') || 'audio/mpeg', 'Content-Length': String(len),
          'Content-Range': `bytes 0-${len - 1}/${len}`, 'Accept-Ranges': 'bytes'}});
      }
      if (res.ok || res.status >= 400) return res;
    } catch { /* fall through to a plain ranged fetch */ }
  }
  return fetch(request);
}

self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin) return;
  if (!url.pathname.startsWith(scope.pathname)) {                // the parent site's shared files
    if (PARENT.test(url.pathname) && !request.headers.has('range')) event.respondWith(networkFirst(request, RUNTIME, event));
    return;
  }
  const path = url.pathname.slice(scope.pathname.length);

  if (request.headers.has('range')) {
    if (/^media\/.+\.mp3$/.test(path)) event.respondWith(rangedMedia(request, event));
    return;                                                      // other ranged requests: straight to the network
  }
  if (request.mode === 'navigate') { event.respondWith(navigation(request, path)); return; }
  if (SHELL_PATHS.has(path)) { event.respondWith(shellFirst(request)); return; }
  if (path.startsWith('media/')) {
    event.respondWith(/\.(json|vtt)$/.test(path) ? networkFirst(request, MEDIA, event) : cacheFirst(request, MEDIA));
    return;
  }
  if (path.startsWith('content/topics/')) { event.respondWith(staleWhileRevalidate(request, event, CONTENT)); return; }
  if (path.startsWith('vendor/') || path.startsWith('fonts/') || path.startsWith('icons/') || /\.(woff2|png|svg|webp|jpg)$/.test(path)) {
    event.respondWith(cacheFirst(request, RUNTIME));
    return;
  }
  if (/\.(js|css|json|webmanifest)$/.test(path)) { event.respondWith(staleWhileRevalidate(request, event, RUNTIME)); return; }
});
