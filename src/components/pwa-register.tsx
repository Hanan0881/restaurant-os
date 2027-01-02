"use client";

import { useEffect, useState } from "react";

// sw.js ka VERSION badalne par ye key bhi badlo, taaki naya warm-up zaroor chale.
const WARM_KEY = "ros-sw-warm-v2";
const WARM_EVERY_MS = 6 * 60 * 60 * 1000;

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

        const onMessage = (event: MessageEvent) => {
          if (event.data?.type === "WARM_DONE" && event.data.ok) {
            try {
              window.localStorage.setItem(WARM_KEY, String(Date.now()));
            } catch {
              // ignore
            }
          }
        };
        const onController = () => requestWarm(true);
        const onBackOnline = () => requestWarm();

        container.addEventListener("message", onMessage);
        container.addEventListener("controllerchange", onController);
        window.addEventListener("online", onBackOnline);
        cleanups.push(() => {
          container.removeEventListener("message", onMessage);
          container.removeEventListener("controllerchange", onController);
          window.removeEventListener("online", onBackOnline);
        });

        container.register("/sw.js").then(() => requestWarm()).catch(() => {});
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
    <div role="status" className="fixed left-1/2 top-2 z-[9999] -translate-x-1/2 rounded-full bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white shadow-lg">
      Offline · purana data dikh raha hai
    </div>
  );
}
