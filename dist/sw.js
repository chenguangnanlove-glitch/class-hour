// Bump the release number whenever the application bundle changes.
const prefix = 'jiankeshi:' + self.registration.scope + ':';
const version = prefix + '17';
const files = ['index.html','demo.html','product.html','start.html','style.css','schedule.css','cloud.css','app.js','install.js','icons.js','engine.js','data.js','forms.js','forms.css','cloud.js','settings.js','settings.css','schedule.js','manifest.webmanifest','demo-manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(version).then(cache => cache.addAll(files.map(path => new Request(path,{cache:'reload'})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(prefix) && key !== version).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;
  const relative = url.pathname.slice(new URL(self.registration.scope).pathname.length);
  const aliases = {'': 'index.html', index: 'index.html', demo: 'demo.html'};
  const path = Object.hasOwn(aliases, relative) ? aliases[relative] : relative;
  if (!files.includes(path)) return;
  event.respondWith((async () => {
    const cache = await caches.open(version);
    const saved = await cache.match(path);
    if (!saved) return fetch(event.request);
    // Static hosts redirect .html to clean URLs. Navigation requests can reject
    // a redirected cached response, even though its body is fully available.
    if (event.request.mode === 'navigate' && saved.redirected) {
      return new Response(saved.body, {status: saved.status, headers: saved.headers});
    }
    return saved;
  })());
});
