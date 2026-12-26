const C = 'finanzen-41', F = ['./', 'app.css', 'icon.svg', 'manifest.webmanifest', 'js/app.js', 'js/model.js', 'js/store.js', 'js/crypto.js', 'js/bank.js', 'js/help.js', 'js/github.js', 'config.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(F.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C && x !== 'geteilt').map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  // Über "Teilen" empfangene Datei kurz zwischenlagern und die App öffnen.
  if (e.request.method === 'POST' && new URL(e.request.url).pathname.endsWith('/teilen')) return e.respondWith((async () => {
    const f = (await e.request.formData()).get('datei');
    if (f?.size) await (await caches.open('geteilt')).put('./geteilt-datei', new Response(f, { headers: { 'content-type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name) } }));
    return Response.redirect('./?geteilt=1', 303);
  })());
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // Immer beim Server nachfragen, sonst bleibt eine alte Version bis zu zehn Minuten stehen.
  e.respondWith(fetch(e.request.mode === 'navigate' ? e.request.url : e.request, { cache: 'no-cache' }).then(r => { if (r.ok) { const k = r.clone(); e.waitUntil(caches.open(C).then(c => c.put(e.request, k))); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
