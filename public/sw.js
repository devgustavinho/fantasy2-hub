/* Fantasy 2 Hub — service worker (descontinuação pública).
 * CACHE_VERSION: bumpar sempre que o shell público mudar.
 */
const CACHE_VERSION = "f2h-discontinued-v1";
const PRECACHE_URLS = ["/", "/index.html", "/manifest.json", "/logo.png"];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) =>
      Promise.all(
        PRECACHE_URLS.map((url) =>
          cache.add(url).catch(() => {
            // Asset opcional em algum ambiente — não bloqueia o install.
          }),
        ),
      ),
    ),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Navegação: network-first; se offline, shell precacheado (página de descontinuação).
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const network = await fetch(request);
          const cache = await caches.open(CACHE_VERSION);
          cache.put("/index.html", network.clone()).catch(() => {});
          return network;
        } catch {
          const cached =
            (await caches.match("/index.html")) ||
            (await caches.match("/")) ||
            (await caches.match(request));
          if (cached) return cached;
          return new Response("Fantasy 2 Hub descontinuado.", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });
        }
      })(),
    );
    return;
  }

  // Demais GETs same-origin: network-first com fallback de cache (logo/manifest).
  event.respondWith(
    (async () => {
      try {
        const network = await fetch(request);
        if (network.ok && (url.pathname === "/manifest.json" || url.pathname === "/logo.png")) {
          const cache = await caches.open(CACHE_VERSION);
          cache.put(request, network.clone()).catch(() => {});
        }
        return network;
      } catch {
        const cached = await caches.match(request);
        if (cached) return cached;
        throw new Error("offline");
      }
    })(),
  );
});

self.addEventListener("push", (event) => {
  let data = { title: "Fantasy 2 Hub", body: "Você tem uma novidade.", url: "/" };
  try {
    data = { ...data, ...event.data.json() };
  } catch {
    // payload sem JSON, mantém os valores padrão
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/logo.png",
      badge: "/logo.png",
      data: { url: data.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? "/";

  event.waitUntil(
    (async () => {
      const clientsList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clientsList) {
        if ("focus" in client) {
          await client.navigate(url);
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    })(),
  );
});
