/* ARASAKA HOLO // service worker só para o aviso no celular/PC com o Holo fechado (Web Push).
 * O servidor manda o aviso SEM conteúdo: o texto continua cifrado e só abre no app. Não guarda nada em cache. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    if (list.some((c) => c.visibilityState === "visible")) return;          // o Holo está aberto na tela: ele mesmo avisa
    return self.registration.showNotification("ARASAKA HOLO", { body: "Você recebeu uma mensagem privada nova.", icon: "assets/arasaka-holo.svg", tag: "holo-dm", renotify: true });
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) if ("focus" in c) return c.focus();
    return self.clients.openWindow("/");
  }));
});
