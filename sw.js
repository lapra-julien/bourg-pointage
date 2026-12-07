/* Service worker de Bourg Pointage — UNIQUEMENT les notifications
   push du rappel du soir (2026-12-07). Volontairement AUCUN
   gestionnaire « fetch » : le chargement et le cache de l'appli
   restent exactement comme avant (HTTP, max-age court), ce
   worker ne sert qu'à recevoir les push et ouvrir l'appli au
   toucher de la notification. */
"use strict";

self.addEventListener("push", event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = {}; }
  const title = data.title || "Bourg Pointage";
  const options = {
    body: data.body || "Il te reste des pointages à faire ce soir.",
    icon: "assets/icon-192.png",
    badge: "assets/icon-192.png",
    tag: "rappel-soir",
    data: { url: data.url || "./" }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "./";
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) {
      if ("focus" in w) { try { await w.navigate(url); } catch (e) {} return w.focus(); }
    }
    if (self.clients.openWindow) return self.clients.openWindow(url);
  })());
});
