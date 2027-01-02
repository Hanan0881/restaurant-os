"use client";

import { useEffect, useState } from "react";

// sw.js ka VERSION badalne par ye key bhi badlo, taaki naya warm-up zaroor chale.
const WARM_KEY = "ros-sw-warm-v2";
const WARM_EVERY_MS = 6 * 60 * 60 * 1000;
const STORAGE_IMAGE_RE = /^https:\/\/[^/]+\.supabase\.co\/storage\/v1\/object\/public\//;

// POS ke saved menu (localStorage) se photo ke links nikalo, taaki offline mein bhi dikhein.
function collectMenuImageUrls(): string[] {
  const found = new Set<string>();
  const walk = (value: unknown, depth: number) => {
    if (depth > 6) return;
    if (typeof value === "string") {
      if (STORAGE_IMAGE_RE.test(value)) found.add(value);
    } else if (Array.isArray(value)) {
      value.forEach((entry) => walk(entry, depth + 1));
    } else if (value && typeof value === "object") {
      Object.values(value).forEach((entry) => walk(entry, depth + 1));
    }
  };
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith("ros-pos-")) continue;
      const raw = window.localStorage.getItem(key);
      if (raw && raw.length < 2_000_000) walk(JSON.parse(raw), 0);
    }
  } catch {
    // storage ya JSON kharab: chhod do
  }
  return Array.from(found);
}

export default function PwaRegister() {
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const cleanups: Array<() => void> = [];

    if ("serviceWorker" in navigator) {
      if (process.env.NODE_ENV === "production") {
        const container = navigator.serviceWorker;

        const requestWarm = (force = false) => {
          if (!navigator.onLine) return;
          if (!force) {
            try {
              const last = Number(window.localStorage.getItem(WARM_KEY) || 0);
              if (Date.now() - last < WARM_EVERY_MS) return;
            } catch {
              // storage band: warm-up chalne do
            }
          }
          container.ready.then((registration) => registration.active?.postMessage({ type: "WARM" })).catch(() => {});
        };

        // Photos ka warm-up throttle nahi hota: sw.js pehle se saved photos chhod deta hai.
        const requestImageWarm = () => {
          if (!navigator.onLine) return;
          const urls = collectMenuImageUrls();
          if (urls.length === 0) return;
          container.ready.then((registration) => registration.active?.postMessage({ type: "WARM_IMAGES", urls })).catch(() => {});
        };

        const onMessage = (event: MessageEvent) => {
          if (event.data?.type === "WARM_DONE" && event.data.ok) {
            try {
              window.localStorage.setItem(WARM_KEY, String(Date.now()));
            } catch {
              // ignore
            }
          }
        };
        const onController = () => { requestWarm(true); requestImageWarm(); };
        const onBackOnline = () => { requestWarm(); requestImageWarm(); };

        container.addEventListener("message", onMessage);
        container.addEventListener("controllerchange", onController);
        window.addEventListener("online", onBackOnline);
        const imageTimer = window.setTimeout(requestImageWarm, 10000);
        cleanups.push(() => {
          container.removeEventListener("message", onMessage);
          container.removeEventListener("controllerchange", onController);
          window.removeEventListener("online", onBackOnline);
          window.clearTimeout(imageTimer);
        });

        container.register("/sw.js").then(() => { requestWarm(); requestImageWarm(); }).catch(() => {});
      } else {
        navigator.serviceWorker.getRegistrations().then((list) => list.forEach((r) => r.unregister())).catch(() => {});
        if ("caches" in window) caches.keys().then((keys) => keys.filter((k) => k.startsWith("ros-")).forEach((k) => caches.delete(k))).catch(() => {});
      }
    }

    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    cleanups.push(() => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    });
    return () => cleanups.forEach((fn) => fn());
  }, []);

  if (online) return null;
  return (
    <div
      role="status"
      style={{ bottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
      className="pointer-events-none fixed left-1/2 z-[9999] -translate-x-1/2 whitespace-nowrap rounded-full bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white shadow-lg"
    >
      Offline · purana data dikh raha hai
    </div>
  );
}
