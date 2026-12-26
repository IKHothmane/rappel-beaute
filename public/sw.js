self.addEventListener("push", (event) => {
  let payload = { title: "Rappel Beauty", body: "", url: "/" };
  try {
    const data = event.data ? event.data.json() : {};
    if (data && typeof data === "object") {
      payload = {
        title: typeof data.title === "string" ? data.title.slice(0, 120) : payload.title,
        body: typeof data.body === "string" ? data.body.slice(0, 240) : "",
        url: safeUrl(data.url),
        tag: typeof data.tag === "string" ? data.tag.slice(0, 100) : undefined,
      };
    }
  } catch {
    /* payload illisible : notification générique */
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/pwa/icon-192.png",
      ...(payload.tag ? { tag: payload.tag } : {}),
      data: { url: payload.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = safeUrl(event.notification.data && event.notification.data.url);
  event.waitUntil(self.clients.openWindow(url));
});

// No Cache Storage, offline mutations, API fallback or private HTML persistence.
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.mode !== "navigate" || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(fetch(request).catch(() => new Response(
    '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connexion indisponible</title><body style="font:16px system-ui;background:#faf7f4;color:#351c2c;padding:24px"><h1>Connexion indisponible</h1><p>Reconnectez-vous pour consulter les données de votre institut. Aucune donnée privée n’est conservée hors ligne.</p><a href="/dashboard/">Réessayer</a></body></html>',
    { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  )));
});

function safeUrl(url) {
  if (typeof url !== "string" || !url.startsWith("/") || url.startsWith("//") || url.includes("\\")) return "/";
  try {
    const target = new URL(url, self.location.origin);
    return target.origin === self.location.origin ? target.pathname + target.search + target.hash : "/";
  } catch {
    return "/";
  }
}
