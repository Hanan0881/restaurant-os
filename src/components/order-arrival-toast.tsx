"use client";

import { useEffect, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBell, faXmark } from "@fortawesome/free-solid-svg-icons";

type OrderArrivalToastProps = {
  title: string;
  message: string;
  onDismiss: () => void;
};

export default function OrderArrivalToast({ title, message, onDismiss }: OrderArrivalToastProps) {
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const onDismissRef = useRef(onDismiss);

  useEffect(() => { onDismissRef.current = onDismiss; }, [onDismiss]);

  useEffect(() => {
    setPermission("Notification" in window ? Notification.permission : "unsupported");
    const timeout = window.setTimeout(() => onDismissRef.current(), 12000);
    return () => window.clearTimeout(timeout);
  }, []);

  async function enableDesktopNotifications() {
    if (!("Notification" in window)) {
      setPermission("unsupported");
      return;
    }
    const nextPermission = await Notification.requestPermission();
    setPermission(nextPermission);
  }

  return (
    <section
      role="status"
      aria-live="polite"
      className="ros-order-toast ros-theme-notification fixed bottom-4 right-4 z-[120] w-[min(23rem,calc(100vw-2rem))] rounded-2xl border border-emerald-200/80 bg-[#fffdf8]/95 p-4 text-[#28291F] shadow-[0_18px_55px_rgba(25,24,18,0.28)] backdrop-blur-xl sm:bottom-6 sm:right-6"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800">
          <FontAwesomeIcon icon={faBell} aria-hidden="true" className="h-5 w-5 bell-ring" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-emerald-800">Restaurant OS · New activity</p>
          <h2 className="mt-1 font-extrabold">{title}</h2>
          <p className="mt-1 break-words text-sm text-[#514F42]">{message}</p>
        </div>
        <button type="button" onClick={onDismiss} aria-label="Dismiss order notification" className="rounded-lg p-1.5 text-[#6A695A] transition hover:bg-black/5">
          <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
        </button>
      </div>
      {permission === "default" && <button type="button" onClick={() => void enableDesktopNotifications()} className="mt-3 ml-[3.25rem] rounded-lg border border-emerald-800/20 px-3 py-1.5 text-xs font-bold text-emerald-900 transition hover:bg-emerald-50">Enable desktop alerts</button>}
      {permission === "denied" && <p className="mt-2 ml-[3.25rem] text-[11px] text-[#6A695A]">Browser alerts are blocked. Allow them in this site’s browser settings.</p>}
      {permission === "unsupported" && <p className="mt-2 ml-[3.25rem] text-[11px] text-[#6A695A]">This browser only supports the in-app alert.</p>}
    </section>
  );
}
