const offlineCache = "campusfind-offline-v2";
const offlinePage = "/campusfind-offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(offlineCache).then((cache) => cache.add(offlinePage)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const cachesToRemove = (await caches.keys()).filter(key => key.startsWith("campusfind-offline-") && key !== offlineCache);
    await Promise.all(cachesToRemove.map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || request.mode !== "navigate" || url.origin !== self.location.origin || url.pathname !== "/") return;
  event.respondWith(fetch(request).catch(async () => {
    const page = await (await caches.open(offlineCache)).match(offlinePage);
    return page || Response.error();
  }));
});

self.addEventListener("push", (event) => {
  event.waitUntil(self.registration.showNotification("CampusFind", {
    body: "You have a new campus update.",
    icon: "/campusfind-icon-192.png",
    tag: "campusfind-updates",
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const destination = new URL("/?view=alerts", self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const current = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (current && current.url === destination) {
      await current.focus();
      return;
    }
    // A running tab may hold an unsent claim, photo or private draft.
    // This payload-free alert has no authorised case reference.
    await self.clients.openWindow(destination);
  })());
});
