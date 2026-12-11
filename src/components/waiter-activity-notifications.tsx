"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { createPortal } from "react-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBell, faXmark } from "@fortawesome/free-solid-svg-icons";
import { createClient } from "@/lib/supabase-browser";
import { getNotificationAudioContext } from "@/lib/notification-audio";
import { initializeNotificationPreferencesForDocument, NOTIFICATION_SOUND_CHANGE_EVENT, ORDER_NOTIFICATION_SOUND_KEY } from "@/lib/notification-preferences";
import type { AppRole } from "@/lib/app-roles";

type WaiterNotice = {
  id: string;
  type: "order" | "help";
  title: string;
  message: string;
  href: "/orders" | "/orders#guest-help-requests";
  action: string;
};

type Props = { enabled: boolean; includeOrderNotifications: boolean; role: AppRole };

export default function WaiterActivityNotifications({ enabled, includeOrderNotifications, role }: Props) {
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  const supabase = useMemo(() => createClient(), []);
  const seenOrderIdsRef = useRef<Set<number> | null>(null);
  const seenRequestIdsRef = useRef<Set<number> | null>(null);
  const [notices, setNotices] = useState<WaiterNotice[]>([]);

  useEffect(() => { pathnameRef.current = pathname; }, [pathname]);

  useEffect(() => {
    if (role !== "admin") return;
    const clearAdminNoticesWhenNotAllowed = () => {
      const allowedPage = pathnameRef.current === "/orders" || pathnameRef.current === "/kitchen";
      const soundOn = window.sessionStorage.getItem(ORDER_NOTIFICATION_SOUND_KEY) === "on";
      if (!allowedPage || !soundOn) setNotices([]);
    };
    clearAdminNoticesWhenNotAllowed();
    window.addEventListener(NOTIFICATION_SOUND_CHANGE_EVENT, clearAdminNoticesWhenNotAllowed);
    return () => window.removeEventListener(NOTIFICATION_SOUND_CHANGE_EVENT, clearAdminNoticesWhenNotAllowed);
  }, [pathname, role]);

  useEffect(() => {
    if (!enabled) {
      seenOrderIdsRef.current = null;
      seenRequestIdsRef.current = null;
      setNotices([]);
      return;
    }

    let active = true;
    let polling = false;
    initializeNotificationPreferencesForDocument();

    const refresh = async () => {
      if (polling) return;
      polling = true;
      try {
        const [orderResult, requestResult, tableResult] = await Promise.all([
          includeOrderNotifications ? supabase.from("orders")
            .select("id, order_number, customer_name, restaurant_table_id, created_at")
            .eq("status", "Pending")
            .eq("order_type", "Dine In")
            .is("created_by", null)
            .order("created_at", { ascending: false })
            .limit(30) : Promise.resolve({ data: [], error: null }),
          supabase.from("guest_requests")
            .select("id, restaurant_table_id, request_type, created_at")
            .neq("status", "Done")
            .order("created_at", { ascending: false })
            .limit(30),
          supabase.from("restaurant_tables").select("id, table_number"),
        ]);

        if (!active || orderResult.error || requestResult.error || tableResult.error) return;

        const orders = orderResult.data || [];
        const requests = requestResult.data || [];
        const tableNames = new Map((tableResult.data || []).map((table) => [Number(table.id), table.table_number]));
        const previousOrders = seenOrderIdsRef.current;
        const previousRequests = seenRequestIdsRef.current;
        seenOrderIdsRef.current = new Set(orders.map((order) => Number(order.id)));
        seenRequestIdsRef.current = new Set(requests.map((request) => Number(request.id)));

        const newNotices: WaiterNotice[] = [];
        if (includeOrderNotifications && previousOrders && pathnameRef.current !== "/orders") {
          for (const order of [...orders].reverse()) {
            if (previousOrders.has(Number(order.id))) continue;
            const tableName = tableNames.get(Number(order.restaurant_table_id)) || "Your table";
            newNotices.push({
              id: `order-${order.id}`,
              type: "order",
              title: "New guest order needs review",
              message: `${tableName} · ${order.order_number || "QR order"} · ${order.customer_name || "Guest"}`,
              href: "/orders",
              action: "Review & send to kitchen",
            });
          }
        }
        if (previousRequests) {
          for (const request of [...requests].reverse()) {
            if (previousRequests.has(Number(request.id))) continue;
            const tableName = tableNames.get(Number(request.restaurant_table_id)) || "A table";
            const requestLabel = ({ waiter: "Call waiter", water: "Water", napkins: "Napkins", bill: "Bill" } as Record<string, string>)[request.request_type] || request.request_type;
            newNotices.push({
              id: `help-${request.id}`,
              type: "help",
              title: request.request_type === "bill" ? "Guest requested the bill" : "Guest needs help",
              message: `${tableName} · ${requestLabel}`,
              href: "/orders#guest-help-requests",
              action: "View help request",
            });
          }
        }

        if (newNotices.length) {
          const soundOn = window.sessionStorage.getItem(ORDER_NOTIFICATION_SOUND_KEY) === "on";
          const adminPageAllowed = pathnameRef.current === "/orders" || pathnameRef.current === "/kitchen";
          const adminCanSeeNotice = role !== "admin" || (adminPageAllowed && soundOn);
          if (adminCanSeeNotice) setNotices((current) => [...current, ...newNotices].slice(-3));
          const hasAudibleNewActivity = soundOn && (role !== "admin" || adminPageAllowed);
          if (hasAudibleNewActivity) {
            const context = getNotificationAudioContext();
            if (context.state === "running") {
              [880, 1174].forEach((frequency, index) => {
                const oscillator = context.createOscillator();
                const gain = context.createGain();
                const start = context.currentTime + index * 0.16;
                oscillator.type = "sine";
                oscillator.frequency.setValueAtTime(frequency, start);
                gain.gain.setValueAtTime(0.0001, start);
                gain.gain.exponentialRampToValueAtTime(0.15, start + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.4);
                oscillator.connect(gain);
                gain.connect(context.destination);
                oscillator.start(start);
                oscillator.stop(start + 0.42);
              });
            }
          }
        }
      } catch {
        // Keep the workspace usable if a background notification check fails.
      } finally {
        polling = false;
      }
    };

    void refresh();
    const interval = window.setInterval(() => void refresh(), 5000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [enabled, includeOrderNotifications, role, supabase]);

  useEffect(() => {
    if (!notices.length) return;
    const timers = notices.map((notice) => window.setTimeout(() => {
      setNotices((current) => current.filter((item) => item.id !== notice.id));
    }, 14000));
    return () => timers.forEach(window.clearTimeout);
  }, [notices]);

  if (!enabled || notices.length === 0) return null;

  return createPortal(
    <div className="fixed bottom-4 right-4 z-[150] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-3 sm:bottom-6 sm:right-6">
      {notices.map((notice) => (
        <section key={notice.id} role="status" aria-live="polite" className={`ros-theme-notification rounded-2xl border bg-[#fffdf8]/95 p-4 text-[#28291F] shadow-[0_18px_55px_rgba(25,24,18,0.28)] backdrop-blur-xl ${notice.type === "order" ? "border-rose-200" : "border-emerald-200"}`}>
          <div className="flex items-start gap-3">
            <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${notice.type === "order" ? "bg-rose-100 text-rose-800" : "bg-emerald-100 text-emerald-800"}`}>
              <FontAwesomeIcon icon={faBell} aria-hidden="true" className="h-5 w-5 bell-ring" />
            </span>
            <div className="min-w-0 flex-1">
              <p className={`text-[10px] font-extrabold uppercase tracking-[0.16em] ${notice.type === "order" ? "text-rose-800" : "text-emerald-800"}`}>Restaurant OS · New activity</p>
              <h2 className="mt-1 font-extrabold">{notice.title}</h2>
              <p className="mt-1 break-words text-sm text-[#514F42]">{notice.message}</p>
              <Link
                href={notice.href}
                onClick={() => {
                  if (notice.type === "help") window.dispatchEvent(new Event("restaurant:open-guest-help-requests"));
                }}
                className="mt-3 inline-flex rounded-lg bg-[#596333] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#414923]"
              >
                {notice.action}
              </Link>
            </div>
            <button type="button" onClick={() => setNotices((current) => current.filter((item) => item.id !== notice.id))} aria-label="Dismiss notification" className="rounded-lg p-1.5 text-[#6A695A] transition hover:bg-black/5">
              <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
            </button>
          </div>
        </section>
      ))}
    </div>,
    document.body
  );
}
