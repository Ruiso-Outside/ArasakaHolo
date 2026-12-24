/* Fogueira // service worker.
 * 1) Aviso no celular/PC com a Fogueira fechada (Web Push SEM conteúdo: o texto continua cifrado e só abre no app).
 * 2) Abrir sem internet: guarda a tela (html, js, css, ícones) e usa a cópia só quando a rede falha. Nunca guarda
 *    mensagens nem respostas do servidor. */
const CACHE = "holo-tela-v2.8.1";
const SHELL = ["./", "index.html", "holo.css", "js/app.js", "js/crypto.js", "js/net.js", "js/calls.js", "js/denoise.js", "vendor/rnnoise-wasm.js", "js/avatars.js", "js/blake2b.js", "vendor/sodium.js", "vendor/qrcode.js", "assets/fogueira.svg", "assets/holo-192.png", "assets/holo-512.png", "assets/fonts/fonts.css", "assets/fonts/alegreya-latin-500-normal.woff2", "assets/fonts/alegreya-latin-500-italic.woff2", "assets/fonts/alegreya-sans-latin-400-normal.woff2", "assets/fonts/alegreya-sans-latin-500-normal.woff2", "assets/fonts/alegreya-sans-latin-700-normal.woff2", "manifest.webmanifest"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin || u.search) return;      // POST do chat, ?media=, ?status: sempre pela rede
  e.respondWith(fetch(r).then((res) => {
    if (res.ok && u.pathname.startsWith(new URL("./", self.registration.scope).pathname)) { const cp = res.clone(); caches.open(CACHE).then((c) => c.put(r, cp)).catch(() => {}); }
    return res;
  }).catch(() => caches.match(r).then((m) => m || caches.match("index.html"))));
});
self.addEventListener("push", (e) => {
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    if (list.some((c) => c.visibilityState === "visible")) return;          // a Fogueira está aberto na tela: ele mesmo avisa
    return self.registration.showNotification("Fogueira", { body: "Você recebeu uma mensagem privada nova.", icon: "assets/holo-192.png", badge: "assets/holo-192.png", tag: "holo-dm", renotify: true });
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) if ("focus" in c) return c.focus();
    return self.clients.openWindow("/");
  }));
});
