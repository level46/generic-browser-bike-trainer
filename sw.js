// Other apps may live on the same address, so this only ever touches its own caches (gbbt-*).
// Offline cache for the app shell. Online, everything comes fresh from the network;
// the cache is used only when offline. Keep CACHE in sync with APP_VERSION in js/app.js.
const CACHE = 'gbbt-v4';
const ASSETS = [
  './ride.html', './style.css', './slotboard.ttf', './logo.svg', './manifest.webmanifest',
  './js/app.js', './js/install.js', './js/ble.js', './js/gpx.js', './js/workout.js', './js/tcx.js', './js/library.js', './js/map3d.js', './js/ride3d.js', './js/rideland.js', './js/ride-worker.js', './js/cyclist.js', './js/comic.js', './js/pace.js', './js/comicmap.js',
  './js/scope.js', './js/history.js', './js/courses.js', './js/replay.js', './js/backup.js', './courses/sample.gpx',
  './icons/icon.svg', './icons/tab.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('gbbt-') && k !== CACHE && k !== 'gbbt-share-inbox').map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  // GPX shared from another app (Android share sheet): park the files, then open the app.
  if (req.method === 'POST' && new URL(req.url).pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      const form = await req.formData();
      const inbox = await caches.open('gbbt-share-inbox');
      let i = 0;
      for (const f of form.getAll('gpx')) {
        if (typeof f === 'string') continue;
        const key = new Request(new URL(`shared/${Date.now()}-${i++}`, self.registration.scope));
        await inbox.put(key, new Response(f, { headers: { 'x-name': encodeURIComponent(f.name || 'shared.gpx') } }));
      }
      return Response.redirect(new URL('./ride.html?shared=1', self.registration.scope).href, 303);
    })());
    return;
  }
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;

  // Page loads go to the network first; offline, the cached app is used. The page about the app (index.html) is not kept.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then(async (res) => {
          if (res.ok && !res.redirected && url.pathname.endsWith('/ride.html')) (await caches.open(CACHE)).put('./ride.html', res.clone());
          return res;
        })
        .catch(async () => (await caches.match(new URL('./ride.html', self.registration.scope))) || Response.error()),
    );
    return;
  }

  // App files: network first, so an update is used on the very next launch.
  // The cache is only the offline fallback.
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      try {
        const res = await fetch(req, { cache: 'no-cache' });
        if (res.ok && res.type === 'basic') cache.put(req, res.clone());
        return res;
      } catch (err) {
        const cached = await cache.match(req, { ignoreSearch: true });
        if (cached) return cached;
        throw err;
      }
    }),
  );
});
