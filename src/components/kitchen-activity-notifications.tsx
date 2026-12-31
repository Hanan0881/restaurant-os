"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBell, faXmark } from "@fortawesome/free-solid-svg-icons";
import { createClient } from "@/lib/supabase-browser";
import { getNotificationAudioContext } from "@/lib/notification-audio";
import { initializeNotificationPreferencesForDocument, KITCHEN_VOICE_ANNOUNCEMENTS_KEY, NOTIFICATION_SOUND_CHANGE_EVENT, ORDER_NOTIFICATION_SOUND_KEY } from "@/lib/notification-preferences";
import { showDesktopOrderNotification } from "@/lib/order-notifications";
import type { AppRole } from "@/lib/app-roles";

type KitchenOrder = { id: number; order_number: string; status: string; restaurant_table_id: number | null; table_session_id: string | null; created_at: string; order_type?: string | null };
type KitchenItem = { id?: number; order_id: number; menu_item_id: number | null; item_name: string; quantity: number; created_at?: string | null; is_takeaway?: boolean };
type Notice = { id: string; title: string; message: string };
type ArrivalRound = { label: string; items: KitchenItem[] };
type KitchenArrival = { order: KitchenOrder; items: KitchenItem[]; isNew: boolean; isAdditional: boolean; rounds?: ArrivalRound[] };

function tableLabel(name?: string | null) {
  const value = name?.trim();
  if (!value) return "Counter order";
  return /^table(?:\s|#|$)/i.test(value) ? value : `Table ${value}`;
}

function playBell() {
  const context = getNotificationAudioContext();
  if (context.state === "suspended") {
    void context.resume().then(() => {
      if (context.state === "running") playBellOnContext(context);
    });
    return;
  }
  if (context.state !== "running") return;
  playBellOnContext(context);
}

function playBellOnContext(context: AudioContext) {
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

function placeLabel(name: string | null | undefined, orderType?: string | null) {
  if (name?.trim()) return `${tableLabel(name)} dine in`;
  if (orderType === "Takeaway") return "Takeaway";
  if (orderType === "Delivery") return "Delivery";
  return tableLabel(name);
}

function speak(text: string) {
  if (!("speechSynthesis" in window)) return;
  const voices = window.speechSynthesis.getVoices().filter((voice) => voice.lang.toLowerCase().startsWith("en"));
  const voice = voices.find((item) => /samantha|ava|allison|susan|zira|jenny|aria|libby|hazel|female/i.test(item.name)) || voices[0];
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = voice?.lang || "en-US";
  utterance.rate = 0.9;
  utterance.pitch = 1.3;
  if (voice) utterance.voice = voice;
  window.speechSynthesis.speak(utterance);
}

function itemsSpeech(items: KitchenItem[]) {
  const say = (list: KitchenItem[]) => list.map((item) => `${item.quantity} ${item.item_name}`).join(", ");
  const pack = items.filter((item) => item.is_takeaway);
  if (!pack.length) return say(items);
  const dine = items.filter((item) => !item.is_takeaway);
  return `${dine.length ? `Dine in: ${say(dine)}. ` : ""}Takeaway, please pack: ${say(pack)}`;
}

export default function KitchenActivityNotifications({ enabled, role, pathname }: { enabled: boolean; role: AppRole; pathname: string }) {
  const supabase = useMemo(() => createClient(), []);
  const previousStatusesRef = useRef<Map<number, string> | null>(null);
  const previousItemsRef = useRef<Map<number, Map<string, number>>>(new Map());
  const announcedTableSessionsRef = useRef<Set<string>>(new Set());
  const pendingAdditionalItemsRef = useRef<Map<number, KitchenItem[]>>(new Map());
  // Rounds (distinct item created_at values) per order that were already announced.
  const announcedRoundsRef = useRef<Map<number, Set<string>>>(new Map());
  const pendingArrivalsRef = useRef<KitchenArrival[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);

  useEffect(() => {
    if (role !== "admin") return;
    const clearAdminNoticesWhenNotAllowed = () => {
      const allowedPage = pathname === "/orders" || pathname === "/kitchen";
      const soundOn = window.sessionStorage.getItem(ORDER_NOTIFICATION_SOUND_KEY) === "on";
      if (!soundOn) {
        pendingArrivalsRef.current = [];
        setNotices([]);
      } else if (!allowedPage) {
        setNotices([]);
      }
    };
    clearAdminNoticesWhenNotAllowed();
    window.addEventListener(NOTIFICATION_SOUND_CHANGE_EVENT, clearAdminNoticesWhenNotAllowed);
    return () => window.removeEventListener(NOTIFICATION_SOUND_CHANGE_EVENT, clearAdminNoticesWhenNotAllowed);
  }, [pathname, role]);

  useEffect(() => {
    if (!enabled) {
      previousStatusesRef.current = null;
      previousItemsRef.current = new Map();
      announcedRoundsRef.current = new Map();
      pendingAdditionalItemsRef.current = new Map();
      pendingArrivalsRef.current = [];
      setNotices([]);
      return;
    }

    initializeNotificationPreferencesForDocument();
    let active = true;
    let polling = false;
    const unlockAudio = () => {
      const context = getNotificationAudioContext();
      if (context.state === "suspended") void context.resume();
    };
    window.addEventListener("pointerdown", unlockAudio);
    window.addEventListener("keydown", unlockAudio);

    const refresh = async () => {
      if (polling) return;
      polling = true;
      try {
        const [orderResult, tableResult] = await Promise.all([
          role === "kitchen"
            ? supabase.rpc("kitchen_orders_for_app")
            : supabase.from("orders").select("id, order_number, status, restaurant_table_id, table_session_id, created_at, order_type").in("status", ["Pending", "Preparing", "Ready", "Completed"]).order("created_at", { ascending: false }).limit(120),
          supabase.from("restaurant_tables").select("id, table_number"),
        ]);
        if (!active || orderResult.error || tableResult.error) return;

        const allOrders = (orderResult.data || []) as KitchenOrder[];
        const trackedOrders = allOrders.filter((order) => ["Pending", "Preparing", "Ready", "Completed"].includes(order.status));
        const orders = trackedOrders.filter((order) => ["Preparing", "Ready"].includes(order.status));
        const orderIds = new Set(trackedOrders.map((order) => Number(order.id)));
        const itemResult = role === "kitchen"
          ? await supabase.rpc("kitchen_order_items_for_app")
          : orderIds.size
            ? await supabase.from("order_items").select("order_id, menu_item_id, item_name, quantity, created_at, is_takeaway").in("order_id", [...orderIds])
            : { data: [] as KitchenItem[], error: null };
        if (!active || itemResult.error) return;
        let loadedItems = (itemResult.data || []) as KitchenItem[];
        if (role === "kitchen") {
          // Kitchen staff get item times from a separate RPC. If it fails we simply announce as before.
          try {
            const timeResult = await supabase.rpc("kitchen_order_item_times_for_app");
            if (!timeResult.error) {
              const times = new Map<number, string>(((timeResult.data || []) as { id: number; created_at: string }[]).map((row) => [Number(row.id), row.created_at]));
              loadedItems = loadedItems.map((item) => ({ ...item, created_at: item.id != null ? times.get(Number(item.id)) ?? null : null }));
            }
          } catch {
            // keep items without times
          }
        }
        const items = loadedItems.filter((item) => orderIds.has(Number(item.order_id)));
        // Rounds of one order = its distinct created_at values, oldest first.
        const roundsByOrder = new Map<number, string[]>();
        for (const item of items) {
          if (!item.created_at) continue;
          const list = roundsByOrder.get(Number(item.order_id)) || [];
          if (!list.includes(item.created_at)) list.push(item.created_at);
          roundsByOrder.set(Number(item.order_id), list);
        }
        for (const list of roundsByOrder.values()) list.sort((a, b) => Date.parse(a) - Date.parse(b));
        const countsByOrder = new Map<number, Map<string, number>>();
        for (const item of items) {
          const orderId = Number(item.order_id);
          const signature = JSON.stringify([item.menu_item_id, item.item_name]);
          const counts = countsByOrder.get(orderId) || new Map<string, number>();
          counts.set(signature, (counts.get(signature) || 0) + Math.max(1, Number(item.quantity) || 1));
          countsByOrder.set(orderId, counts);
        }

        const previousStatuses = previousStatusesRef.current;
        if (!previousStatuses) {
          previousStatusesRef.current = new Map(allOrders.map((order) => [Number(order.id), order.status]));
          previousItemsRef.current = countsByOrder;
          announcedTableSessionsRef.current = new Set(allOrders
            .filter((order) => order.table_session_id && ["Preparing", "Ready", "Completed"].includes(order.status))
            .map((order) => order.table_session_id as string));
          announcedRoundsRef.current = new Map([...roundsByOrder].map(([id, list]) => [id, new Set(list)]));
          return;
        }

        const tableNames = new Map((tableResult.data || []).map((table) => [Number(table.id), table.table_number]));
        const arrivals: KitchenArrival[] = [];
        for (const order of [...trackedOrders].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())) {
          const priorStatus = previousStatuses.get(Number(order.id));
          const isNew = !previousStatuses.has(Number(order.id)) || (priorStatus === "Pending" && order.status === "Preparing");
          const sessionId = order.table_session_id;
          const sessionWasAnnounced = Boolean(sessionId && announcedTableSessionsRef.current.has(sessionId));
          const previousCounts = previousItemsRef.current.get(Number(order.id));
          const occurrences = new Map<string, number>();
          const addedItems: KitchenItem[] = [];
          for (const item of items.filter((entry) => Number(entry.order_id) === Number(order.id))) {
            const signature = JSON.stringify([item.menu_item_id, item.item_name]);
            const occurrence = (occurrences.get(signature) || 0) + Math.max(1, Number(item.quantity) || 1);
            occurrences.set(signature, occurrence);
            if (previousCounts && occurrence > (previousCounts.get(signature) || 0)) addedItems.push(item);
            else if (!previousCounts && isNew) addedItems.push(item);
          }
          if (order.status === "Pending") {
            if (addedItems.length && (previousStatuses.has(Number(order.id)) || sessionWasAnnounced)) {
              const pendingItems = pendingAdditionalItemsRef.current.get(Number(order.id)) || [];
              pendingAdditionalItemsRef.current.set(Number(order.id), [...pendingItems, ...addedItems]);
            }
            continue;
          }
          if (!orders.some((activeOrder) => Number(activeOrder.id) === Number(order.id))) continue;

          const pendingItems = pendingAdditionalItemsRef.current.get(Number(order.id)) || [];
          const announcedItems = [...pendingItems, ...addedItems];
          pendingAdditionalItemsRef.current.delete(Number(order.id));
          if (isNew || addedItems.length || pendingItems.length) {
            const orderRounds = roundsByOrder.get(Number(order.id)) || [];
            const knownRounds = announcedRoundsRef.current.get(Number(order.id));
            const orderItemsAll = items.filter((entry) => Number(entry.order_id) === Number(order.id));
            if (orderRounds.length > 1 && knownRounds?.has(orderRounds[0])) {
              // The first round was announced before: speak only the new rounds as "Additional N".
              const rounds: ArrivalRound[] = orderRounds
                .map((created, index) => ({ created, index }))
                .filter(({ created }) => !knownRounds.has(created))
                .map(({ created, index }) => ({ label: `Additional ${index}`, items: orderItemsAll.filter((entry) => entry.created_at === created) }));
              if (rounds.length) {
                arrivals.push({ order, items: rounds.flatMap((round) => round.items), isNew, isAdditional: true, rounds });
                announcedRoundsRef.current.set(Number(order.id), new Set(orderRounds));
              }
            } else {
              const isAdditional = (!isNew && announcedItems.length > 0) || sessionWasAnnounced;
              arrivals.push({
                order,
                items: announcedItems.length ? announcedItems : orderItemsAll,
                isNew,
                isAdditional,
              });
              if (orderRounds.length) announcedRoundsRef.current.set(Number(order.id), new Set(orderRounds));
            }
          }
          if (sessionId && ["Preparing", "Ready"].includes(order.status)) announcedTableSessionsRef.current.add(sessionId);
        }

        previousStatusesRef.current = new Map(allOrders.map((order) => [Number(order.id), order.status]));
        previousItemsRef.current = countsByOrder;
        const orderSoundEnabled = window.sessionStorage.getItem(ORDER_NOTIFICATION_SOUND_KEY) === "on";
        const adminPageAllowed = pathname === "/orders" || pathname === "/kitchen";
        const hasQueuedAdminArrivals = role === "admin" && adminPageAllowed && orderSoundEnabled && pendingArrivalsRef.current.length > 0;
        if (!arrivals.length && !hasQueuedAdminArrivals) return;
        if (role === "admin" && !orderSoundEnabled) {
          pendingArrivalsRef.current = [];
          return;
        }
        if (role === "admin" && !adminPageAllowed) {
          pendingArrivalsRef.current = [...pendingArrivalsRef.current, ...arrivals].slice(-30);
          return;
        }

        const arrivalsToAnnounce = role === "admin"
          ? [...pendingArrivalsRef.current, ...arrivals]
          : arrivals;
        if (role === "admin") pendingArrivalsRef.current = [];

        const newNotices = arrivalsToAnnounce.map(({ order, items: orderItems, isAdditional, rounds }, index) => {
          const table = tableNames.get(Number(order.restaurant_table_id)) || null;
          const itemText = rounds
            ? rounds.map((round) => `${round.label}: ${round.items.map((item) => `${item.quantity}× ${item.item_name}${item.is_takeaway ? " (TAKEAWAY)" : ""}`).join(", ")}`).join(" · ")
            : orderItems.map((item) => `${item.quantity}× ${item.item_name}${item.is_takeaway ? " (TAKEAWAY)" : ""}`).join(", ");
          const title = isAdditional ? "Additional items for kitchen" : "New order for kitchen";
          return { id: `${order.id}-${Date.now()}-${index}`, title, message: `${placeLabel(table, order.order_type)} · ${itemText || order.order_number}` };
        });
        setNotices((current) => [...current, ...newNotices].slice(-3));
        for (const notice of newNotices) showDesktopOrderNotification(notice.title, notice.message);

        if (orderSoundEnabled) playBell();
        if (window.sessionStorage.getItem(KITCHEN_VOICE_ANNOUNCEMENTS_KEY) === "on") {
          for (const { order, items: orderItems, isAdditional, rounds } of arrivalsToAnnounce) {
            const table = tableNames.get(Number(order.restaurant_table_id)) || null;
            if (rounds) {
              speak(rounds.map((round) => `${round.label} for ${placeLabel(table, order.order_type)}: ${itemsSpeech(round.items)}.`).join(" "));
              continue;
            }
            const itemText = itemsSpeech(orderItems);
            speak(isAdditional
              ? `Additional items for ${placeLabel(table, order.order_type)}: ${itemText}.`
              : `New order for ${placeLabel(table, order.order_type)}: ${itemText}.`);
          }
        }
      } catch {
        // Background notifications must not interrupt the staff workspace.
      } finally {
        polling = false;
      }
    };

    void refresh();
    const interval = window.setInterval(() => void refresh(), 5000);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
    };
  }, [enabled, pathname, role, supabase]);

  useEffect(() => {
    if (!notices.length) return;
    const timers = notices.map((notice) => window.setTimeout(() => setNotices((current) => current.filter((item) => item.id !== notice.id)), 12000));
    return () => timers.forEach(window.clearTimeout);
  }, [notices]);

  if (!enabled || !notices.length) return null;
  return createPortal(
    <div className="fixed bottom-4 right-4 z-[150] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-3 sm:bottom-6 sm:right-6">
      {notices.map((notice) => (
        <section key={notice.id} role="status" aria-live="polite" className="ros-theme-notification rounded-2xl border border-emerald-200 bg-[#fffdf8]/95 p-4 text-[#28291F] shadow-[0_18px_55px_rgba(25,24,18,0.28)] backdrop-blur-xl">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800"><FontAwesomeIcon icon={faBell} aria-hidden="true" className="h-5 w-5 bell-ring" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-emerald-800">Restaurant OS · Kitchen</p>
              <h2 className="mt-1 font-extrabold">{notice.title}</h2>
              <p className="mt-1 break-words text-sm text-[#514F42]">{notice.message}</p>
              <Link href="/kitchen" className="mt-3 inline-flex rounded-lg bg-[#596333] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#414923]">Open Kitchen Display</Link>
            </div>
            <button type="button" onClick={() => setNotices((current) => current.filter((item) => item.id !== notice.id))} aria-label="Dismiss kitchen notification" className="rounded-lg p-1.5 text-[#6A695A] transition hover:bg-black/5"><FontAwesomeIcon icon={faXmark} aria-hidden="true" /></button>
          </div>
        </section>
      ))}
    </div>,
    document.body
  );
}
