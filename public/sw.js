const VERSION = "v2";
const STATIC_CACHE = "ros-static-" + VERSION;
const PAGE_CACHE = "ros-pages-" + VERSION;
const IMAGE_CACHE = "ros-images-v1";
const OFFLINE_URL = "/offline.html";

// Online hote hi in pages ka HTML aur unke JS/CSS/font phone mein rakh lo,
// taaki app offline mein (swipe karke band karne ke baad bhi) khule.
const WARM_PAGES = ["/", "/login", "/pos", "/orders", "/tables", "/kitchen", "/settings", "/change-password"];
const NAV_TIMEOUT_MS = 3500; // page cache mein ho aur net atka ho, to itne baad cache se do
const WARM_TIMEOUT_MS = 8000;
const MATCH_OPTS = { ignoreVary: true };
const MAX_IMAGES = 200;
const IMAGE_PATH_RE = /\.(?:png|jpe?g|webp|gif|svg|avif)$/i;
const ASSET_RE = /\/_next\/static\/[^"'\\\s<>()]+?\.(?:js|css|woff2?)(?![A-Za-z0-9_])(?:\?[^"'\\\s<>()]*)?/g;
const CSS_URL_RE = /url\(\s*["']?([^"')\s]+)["']?\s*\)/g;

function pageKey(pathname) {
  return self.location.origin + pathname;
}

// Menu ki photos Supabase storage (doosri site) se aati hain. Sirf public images cache hoti hain.
function isStorageImage(url) {
  return /\.supabase\.co$/.test(url.hostname) && url.pathname.startsWith("/storage/v1/object/public/") && IMAGE_PATH_RE.test(url.pathname);
}

async function fetchImage(target) {
  try {
    return await fetch(target, { mode: "cors", credentials: "omit" });
  } catch {
    return fetch(target);
  }
}

async function handleStorageImage(event) {
  const request = event.request;
  const cache = await caches.open(IMAGE_CACHE);
  const hit = await cache.match(request.url);
  const network = fetchImage(request).then((response) => {
    if (response.ok) cache.put(request.url, response.clone()).catch(() => {});
    return response;
  });
  if (hit) {
    event.waitUntil(network.catch(() => {}));
    return hit;
  }
  try {
    return await network;
  } catch {
    return Response.error();
  }
}

async function warmImages(urls) {
  const cache = await caches.open(IMAGE_CACHE);
  const queue = [];
  for (const raw of new Set(urls)) {
    try {
      if (isStorageImage(new URL(raw))) queue.push(raw);
    } catch {
      // kharab url: chhod do
    }
  }
  queue.length = Math.min(queue.length, MAX_IMAGES);
  async function worker() {
    while (queue.length) {
      const target = queue.pop();
      try {
        if (await cache.match(target)) continue;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), WARM_TIMEOUT_MS);
        try {
          const response = await fetch(target, { mode: "cors", credentials: "omit", signal: controller.signal });
          if (response.ok) await cache.put(target, response);
        } finally {
          clearTimeout(timer);
        }
      } catch {
        // net nahi ya image nahi mili: agli
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_IMAGES))) await cache.delete(key);
}

function isCacheablePage(response) {
  return response.ok && !response.redirected && response.type !== "opaque" && response.type !== "opaqueredirect" &&
    (response.headers.get("content-type") || "").includes("text/html");
}

async function fetchWithTimeout(target, milliseconds) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), milliseconds);
  try {
    return await fetch(target, { credentials: "same-origin", cache: "reload", signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function warmAsset(statics, href, seen, queue) {
  let response = await statics.match(href);
  if (!response) {
    response = await fetchWithTimeout(href, WARM_TIMEOUT_MS);
    if (!response.ok) throw new Error("asset " + response.status);
    await statics.put(href, response.clone());
  }
  if (/\.css(?:\?|$)/.test(href)) {
    const css = await response.text();
    for (const match of css.matchAll(CSS_URL_RE)) {
      try {
        const next = new URL(match[1], href);
        if (next.origin === self.location.origin && next.pathname.startsWith("/_next/static/") && !seen.has(next.href)) {
          seen.add(next.href);
          queue.push(next.href);
        }
      } catch {
        // kharab url: chhod do
      }
    }
  }
}

async function doWarm() {
  const pages = await caches.open(PAGE_CACHE);
  const statics = await caches.open(STATIC_CACHE);
  const seen = new Set();
  const queue = [];
  let cachedPages = 0;
  for (const path of WARM_PAGES) {
    try {
      const response = await fetchWithTimeout(path, WARM_TIMEOUT_MS);
      if (!isCacheablePage(response)) continue;
      const html = await response.clone().text();
      await pages.put(pageKey(path), response);
      cachedPages += 1;
      for (const match of html.matchAll(ASSET_RE)) {
        const href = new URL(match[0], self.location.origin).href;
        if (!seen.has(href)) { seen.add(href); queue.push(href); }
      }
    } catch {
      // net nahi ya page nahi mila: agla page
    }
  }
  let failedAssets = 0;
  async function worker() {
    while (queue.length) {
      const href = queue.pop();
      try { await warmAsset(statics, href, seen, queue); } catch { failedAssets += 1; }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
  return { ok: cachedPages === WARM_PAGES.length, pages: cachedPages, assets: seen.size, failedAssets };
}

let warming = null;
function warmUp() {
  if (!warming) warming = doWarm().finally(() => { warming = null; });
  return warming;
}

async function announceWarm(result) {
  const windows = await self.clients.matchAll({ type: "window" });
  windows.forEach((client) => client.postMessage({ type: "WARM_DONE", ...result }));
}

async function handleNavigate(event) {
  const request = event.request;
  const key = pageKey(new URL(request.url).pathname);
  const cache = await caches.open(PAGE_CACHE);
  const cached = await cache.match(key, MATCH_OPTS);

  const network = fetch(request).then((response) => {
    if (isCacheablePage(response)) cache.put(key, response.clone()).catch(() => {});
    return response;
  });

  if (!cached) {
    try {
      return await network;
    } catch {
      return (await caches.match(OFFLINE_URL)) || Response.error();
    }
  }

  event.waitUntil(network.catch(() => {}));
  let timer;
  const slow = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("slow")), NAV_TIMEOUT_MS); });
  try {
    const response = await Promise.race([network, slow]);
    return response.status >= 500 ? cached : response;
  } catch {
    return cached;
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(PAGE_CACHE).then((cache) => cache.add(OFFLINE_URL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("ros-") && key !== STATIC_CACHE && key !== PAGE_CACHE && key !== IMAGE_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "WARM_IMAGES" && Array.isArray(event.data.urls)) {
    event.waitUntil(warmImages(event.data.urls.filter((u) => typeof u === "string")).catch(() => {}));
    return;
  }
  if (event.data && event.data.type === "WARM") {
    event.waitUntil(warmUp().then(announceWarm).catch(() => announceWarm({ ok: false, pages: 0, assets: 0, failedAssets: 0 })));
  }
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    if (isStorageImage(url)) event.respondWith(handleStorageImage(event));
    return;
  }
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/guest") || url.pathname === "/sw.js") return;
  if (request.headers.get("RSC") || url.searchParams.has("_rsc")) return;

  if (request.mode === "navigate") {
    event.respondWith(handleNavigate(event));
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(request).then((hit) => hit || fetch(request).then((response) => {
        if (response.ok) { const copy = response.clone(); caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy)); }
        return response;
      }))
    );
    return;
  }

  if (url.pathname.startsWith("/_next/image") || /\.(?:png|jpg|jpeg|svg|webp|gif|ico|woff2?)$/.test(url.pathname)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then((cache) => cache.match(request).then((hit) => {
        const network = fetch(request).then((response) => { if (response.ok) cache.put(request, response.clone()); return response; }).catch(() => hit);
        return hit || network;
      }))
    );
  }
});
