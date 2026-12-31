"use client";

import { useEffect, useState } from "react";

export default function PwaRegister() {
  const [online, setOnline] = useState(true);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      if (process.env.NODE_ENV === "production") {
        navigator.serviceWorker.register("/sw.js").catch(() => {});
      } else {
        navigator.serviceWorker.getRegistrations().then((list) => list.forEach((r) => r.unregister())).catch(() => {});
        if ("caches" in window) caches.keys().then((keys) => keys.filter((k) => k.startsWith("ros-")).forEach((k) => caches.delete(k))).catch(() => {});
      }
    }
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  if (online) return null;
  return (
    <div role="status" className="fixed left-1/2 top-2 z-[9999] -translate-x-1/2 rounded-full bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white shadow-lg">
      Offline · purana data dikh raha hai
    </div>
  );
}