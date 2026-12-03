"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faVolumeHigh, faVolumeXmark } from "@fortawesome/free-solid-svg-icons";
import { createClient } from "@/lib/supabase-browser";
import { useAppRole } from "@/components/app-role-context";
import PageHeading from "@/components/page-heading";
import { withTimeout } from "@/lib/with-timeout";
import { initializeNotificationPreferencesForDocument, KITCHEN_VOICE_ANNOUNCEMENTS_KEY, ORDER_NOTIFICATION_SOUND_KEY } from "@/lib/notification-preferences";
import { getNotificationAudioContext } from "@/lib/notification-audio";
import OrderArrivalToast from "@/components/order-arrival-toast";
import { showDesktopOrderNotification } from "@/lib/order-notifications";

type RowOrder = {
  id: number;
  order_number: string;
  status: string;
  restaurant_table_id: number | null;
  created_at: string;
  estimated_minutes: number | null;
  ready_at: string | null;
};
type RowItem = { id?: number; order_id: number; menu_item_id: number | null; item_name: string; quantity: number };
type Station = { name: string; matcher: RegExp };
const supabase = createClient();

function tableLabel(tableNumber: string | null | undefined) {
  const value = tableNumber?.trim();
  if (!value) return "Takeaway / counter";
  return /^table(?:\s|#|$)/i.test(value) ? value : `Table ${value}`;
}

function quantityWord(quantity: number) {
  const words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
  return words[quantity] || String(quantity);
}

function speakAnnouncement(text: string) {
  if (!("speechSynthesis" in window)) return;
  const voices = window.speechSynthesis.getVoices();
  const englishVoices = voices.filter((voice) => voice.lang.toLowerCase().startsWith("en"));
  const preferredFemaleVoice = englishVoices.find((voice) => /samantha|ava|allison|susan|zira|jenny|aria|libby|hazel|female|google uk english female|microsoft (aria|jenny)|natural.*female|female.*natural/i.test(voice.name));
  const googleFemaleVoice = englishVoices.find((voice) => /google.*(female|uk english)|female.*google/i.test(voice.name));
  const voice = preferredFemaleVoice || googleFemaleVoice || englishVoices.find((item) => item.lang.toLowerCase() === "en-us") || englishVoices[0];
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = voice?.lang || "en-US";
  utterance.rate = 0.9;
  utterance.pitch = 1.3;
  utterance.volume = 1;
  if (voice) utterance.voice = voice;
  window.speechSynthesis.speak(utterance);
}

export default function KitchenDisplay() {
  const role = useAppRole();
  const [orders, setOrders] = useState<RowOrder[]>([]);
  const [items, setItems] = useState<RowItem[]>([]);
  const [tables, setTables] = useState<Record<number, string>>({});
  const [categories, setCategories] = useState<Record<number, string>>({});
  const [images, setImages] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<number | null>(null);
  const [timerBusy, setTimerBusy] = useState<number | null>(null);
  const [prepMinutes, setPrepMinutes] = useState<Record<number, number>>({});
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [spokenEnabled, setSpokenEnabled] = useState(false);
  const [newOrderCount, setNewOrderCount] = useState(0);
  const [orderToast, setOrderToast] = useState<{ id: string; title: string; message: string } | null>(null);
  const [completedOrderLimit, setCompletedOrderLimit] = useState(10);
  const [completedOrderCount, setCompletedOrderCount] = useState(0);
  const audioContextRef = useRef<AudioContext | null>(null);
  const soundEnabledRef = useRef(false);
  const spokenEnabledRef = useRef(false);
  const knownOrderIdsRef = useRef<Set<number>>(new Set());
  const knownOrderStatusesRef = useRef<Map<number, string>>(new Map());
  const knownItemCountsByOrderRef = useRef<Map<number, Map<string, number>>>(new Map());
  const hasLoadedOrdersRef = useRef(false);
  const refreshingRef = useRef(false);
  const refreshAgainRef = useRef(false);
  const statusRevisionRef = useRef(0);

  useEffect(() => {
    initializeNotificationPreferencesForDocument();
    const soundIsEnabled = window.sessionStorage.getItem(ORDER_NOTIFICATION_SOUND_KEY) === "on";
    soundEnabledRef.current = soundIsEnabled;
    setSoundEnabled(soundIsEnabled);

    const voiceIsEnabled = window.sessionStorage.getItem(KITCHEN_VOICE_ANNOUNCEMENTS_KEY) === "on";
    spokenEnabledRef.current = voiceIsEnabled;
    setSpokenEnabled(voiceIsEnabled);
  }, []);

  useEffect(() => {
    const unlockAudio = () => {
      const context = getNotificationAudioContext();
      audioContextRef.current = context;
      void context.resume();
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
    };

    window.addEventListener("pointerdown", unlockAudio);
    window.addEventListener("keydown", unlockAudio);
    return () => {
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
    };
  }, []);

  function playBellSound(context: AudioContext) {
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

  async function toggleNotificationSound() {
    if (soundEnabledRef.current) {
      soundEnabledRef.current = false;
      setSoundEnabled(false);
      window.sessionStorage.setItem(ORDER_NOTIFICATION_SOUND_KEY, "off");
      return;
    }
    const context = getNotificationAudioContext();
    audioContextRef.current = context;
    await context.resume();
    soundEnabledRef.current = true;
    setSoundEnabled(true);
    window.sessionStorage.setItem(ORDER_NOTIFICATION_SOUND_KEY, "on");
    playBellSound(context);
  }

  function toggleSpokenAnnouncements() {
    const enabled = !spokenEnabledRef.current;
    if (enabled && !("speechSynthesis" in window)) {
      setError("Spoken announcements are not supported by this browser.");
      return;
    }
    spokenEnabledRef.current = enabled;
    setSpokenEnabled(enabled);
    window.sessionStorage.setItem(KITCHEN_VOICE_ANNOUNCEMENTS_KEY, enabled ? "on" : "off");
    if (enabled) {
      speakAnnouncement("Voice announcements are on.");
    } else {
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    }
  }

  const refresh = useCallback(async () => {
    if (refreshingRef.current) { refreshAgainRef.current = true; return; }
    refreshingRef.current = true;
    const requestRevision = statusRevisionRef.current;
    try {
      const orderRes = await withTimeout(
        role === "kitchen" ? supabase.rpc("kitchen_orders_for_app") : supabase.from("orders").select("id, order_number, status, restaurant_table_id, created_at, estimated_minutes, ready_at").in("status", ["Pending", "Preparing", "Ready", "Completed"]).order("created_at", { ascending: false }).limit(120),
        15000,
        "Supabase is taking too long to load kitchen orders. Check your connection and retry."
      );
      if (orderRes.error) { setError(orderRes.error.message); return; }
      const raw = (orderRes.data || []) as RowOrder[];
      const activeOrders = raw.filter((order) => ["Preparing", "Ready"].includes(order.status));
      const allCompletedOrders = raw.filter((order) => order.status === "Completed");
      setCompletedOrderCount(allCompletedOrders.length);
      const recentCompletedOrders = allCompletedOrders.slice(0, completedOrderLimit);
      // Pending orders stay in Orders for approval. The kitchen board only receives approved work.
      const visible = [...activeOrders, ...recentCompletedOrders];
      const initialLoad = !hasLoadedOrdersRef.current;
      const currentIds = new Set(visible.map((order) => order.id));
      const [itemRes, tableRes, menuRes] = await withTimeout(Promise.all([
        role === "kitchen" ? supabase.rpc("kitchen_order_items_for_app") : visible.length ? supabase.from("order_items").select("order_id, menu_item_id, item_name, quantity").in("order_id", visible.map((o) => o.id)) : Promise.resolve({ data: [] as RowItem[], error: null }),
        supabase.from("restaurant_tables").select("id, table_number"),
        supabase.from("menu_items").select("id, category, image_url"),
      ]), 15000, "Supabase is taking too long to load kitchen details. Check your connection and retry.");
      if (itemRes.error || tableRes.error || menuRes.error) { setError(itemRes.error?.message || tableRes.error?.message || menuRes.error?.message || "Could not load the kitchen board."); return; }
      const visibleOrderIds = new Set(visible.map((order) => order.id));
      if (requestRevision !== statusRevisionRef.current) return;
      const loadedItems = (itemRes.data || []) as RowItem[];
      const loadedTables = (tableRes.data || []) as { id: number; table_number: string }[];
      const itemAnnouncements: { order: RowOrder; items: RowItem[]; isNewOrder: boolean }[] = [];
      const nextItemCountsByOrder = new Map<number, Map<string, number>>();
      const nextOrderStatuses = new Map<number, string>();
      for (const order of visible) {
        const orderItems = loadedItems.filter((item) => item.order_id === order.id);
        const enteredKitchen = order.status === "Preparing" && knownOrderStatusesRef.current.get(order.id) === "Pending";
        const newlyObservedOrder = !initialLoad && !knownOrderIdsRef.current.has(order.id);
        const previousCounts = knownItemCountsByOrderRef.current.get(order.id);
        const nextCounts = new Map<string, number>();
        const addedItems: RowItem[] = [];
        for (const item of orderItems) {
          const signature = JSON.stringify([item.menu_item_id, item.item_name, item.quantity]);
          const occurrence = (nextCounts.get(signature) || 0) + 1;
          nextCounts.set(signature, occurrence);
          if (previousCounts && occurrence > (previousCounts.get(signature) || 0)) addedItems.push(item);
          else if (!previousCounts && !initialLoad) addedItems.push(item);
        }
        if (!initialLoad && (
          ((addedItems.length > 0 || enteredKitchen || newlyObservedOrder) && ["Preparing", "Ready"].includes(order.status))
        )) {
          itemAnnouncements.push({
            order,
            items: enteredKitchen ? orderItems : addedItems,
            isNewOrder: enteredKitchen || !knownOrderIdsRef.current.has(order.id),
          });
        }
        nextItemCountsByOrder.set(order.id, nextCounts);
        nextOrderStatuses.set(order.id, order.status);
      }
      knownItemCountsByOrderRef.current = nextItemCountsByOrder;
      knownOrderStatusesRef.current = nextOrderStatuses;
      knownOrderIdsRef.current = currentIds;
      hasLoadedOrdersRef.current = true;
      if (itemAnnouncements.length > 0) {
        setNewOrderCount((count) => count + itemAnnouncements.length);
        const latestAnnouncement = itemAnnouncements[itemAnnouncements.length - 1];
        const tableName = loadedTables.find((table) => table.id === latestAnnouncement.order.restaurant_table_id)?.table_number;
        const itemSummary = latestAnnouncement.items.map((item) => `${item.quantity}× ${item.item_name}`).join(", ");
        const title = latestAnnouncement.isNewOrder ? "New order received" : "Order updated";
        const message = `${tableLabel(tableName)} · ${itemSummary || latestAnnouncement.order.order_number}`;
        setOrderToast({ id: `${latestAnnouncement.order.id}-${Date.now()}`, title, message });
        showDesktopOrderNotification(title, message);
        if (soundEnabledRef.current) {
          const context = audioContextRef.current ?? getNotificationAudioContext();
          audioContextRef.current = context;
          if (context.state === "running") playBellSound(context);
        }
      }
      if (itemAnnouncements.length > 0 && spokenEnabledRef.current) {
        for (const announcement of itemAnnouncements) {
          const tableName = loadedTables.find((table) => table.id === announcement.order.restaurant_table_id)?.table_number;
          const itemSummary = announcement.items.map((item) => {
            const itemName = item.item_name.replace(/\s*\((Small|Medium|Large|XL)\)/i, ", $1 size");
            return item.quantity === 1 ? `one ${itemName}` : `${quantityWord(item.quantity)} orders of ${itemName}`;
          }).join(", ");
          const tableSummary = tableName ? tableLabel(tableName) : "Counter order";
          speakAnnouncement(`${tableSummary}. ${announcement.isNewOrder ? "New order" : "Additional items"}: ${itemSummary || "items received"}.`);
        }
      }
      setError(""); setOrders(visible); setItems(loadedItems.filter((item) => visibleOrderIds.has(item.order_id)));
      setTables(Object.fromEntries((tableRes.data || []).map((t) => [t.id, t.table_number])));
      setCategories(Object.fromEntries((menuRes.data || []).map((m) => [m.id, m.category || "Kitchen"])));
      setImages(Object.fromEntries((menuRes.data || []).filter((m) => m.image_url).map((m) => [m.id, m.image_url as string])));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not refresh the kitchen board.");
    } finally {
      refreshingRef.current = false;
      if (refreshAgainRef.current) {
        refreshAgainRef.current = false;
        window.setTimeout(() => void refresh(), 0);
      }
    }
  }, [role, completedOrderLimit]);

  useEffect(() => { void refresh(); const poll = window.setInterval(() => void refresh(), 5000); const clock = window.setInterval(() => setNow(Date.now()), 1000); return () => { window.clearInterval(poll); window.clearInterval(clock); }; }, [refresh]);

  async function advance(order: RowOrder) {
    const next = order.status === "Preparing" ? "Ready" : "Completed";
    setBusy(order.id);
    setError("");
    statusRevisionRef.current += 1;
    try {
      const { error: updateError } = await withTimeout(
        supabase.rpc("update_order_status_for_app", { p_order_id: order.id, p_status: next }),
        15000,
        "Supabase is taking too long to update this order. Refresh and check its status before trying again."
      );
      if (updateError) setError(updateError.message);
      else {
        setOrders((current) => next === "Completed"
          ? current.map((item) => item.id === order.id ? { ...item, status: "Completed" } : item)
          : current.map((item) => item.id === order.id ? { ...item, status: next } : item));
        void refresh();
      }
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Could not update this order.");
    } finally {
      setBusy(null);
    }
  }

  async function startPrepTimer(order: RowOrder) {
    const minutes = prepMinutes[order.id] || order.estimated_minutes || 15;
    setTimerBusy(order.id);
    setError("");
    try {
      const { data, error: timerError } = await withTimeout(
        supabase.rpc("set_kitchen_order_prep_time", { p_order_id: order.id, p_minutes: minutes }),
        15000,
        "Supabase is taking too long to save the prep time. Please retry."
      );
      if (timerError) {
        setError(timerError.message);
      } else {
        const saved = Array.isArray(data) ? data[0] : data;
        if (!saved?.ready_at) throw new Error("The prep time was not returned. Refresh the kitchen display and try again.");
        setOrders((current) => current.map((item) => item.id === order.id
          ? { ...item, estimated_minutes: Number(saved.estimated_minutes), ready_at: saved.ready_at }
          : item));
      }
    } catch (timerError) {
      setError(timerError instanceof Error ? timerError.message : "Could not save the prep time.");
    } finally {
      setTimerBusy(null);
    }
  }

  const stations: Station[] = useMemo(() => [
    { name: "Grill & Fry", matcher: /chicken|burger|zinger|tender/i },
    { name: "Pizza & Pasta", matcher: /pizza|pasta/i },
    { name: "Drinks & Other", matcher: /coffee|latte|drink|juice|tea/i },
  ], []);
  const stationItems = (station: Station) => items.filter((line) => station.matcher.test(line.item_name) || station.matcher.test(categories[line.menu_item_id || 0] || ""));
  const remaining = (readyAt: string | null) => {
    if (!readyAt) return null;
    const seconds = Math.max(0, Math.floor((new Date(readyAt).getTime() - now) / 1000));
    return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  };
  const compactOrderCard = (order: RowOrder, kind: "Pending" | "Completed") => {
    const lines = items.filter((item) => item.order_id === order.id);
    return <article key={order.id} className={`rounded-2xl border p-4 shadow-sm ${kind === "Pending" ? "border-amber-300 bg-amber-50" : "border-emerald-300 bg-emerald-50"}`}>
      <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="truncate text-[10px] font-bold uppercase tracking-wider text-[#6E6B58]">{tableLabel(tables[order.restaurant_table_id || 0])}</p><p className="mt-1 break-all font-black">{order.order_number}</p></div><span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-extrabold ${kind === "Pending" ? "bg-amber-200 text-amber-950" : "bg-emerald-200 text-emerald-950"}`}>{kind}</span></div>
      <div className="mt-3 space-y-1.5">{lines.slice(0, 4).map((line, index) => <p key={`${line.item_name}-${index}`} className="truncate text-xs font-medium">{line.quantity}× {line.item_name}</p>)}{lines.length > 4 && <p className="text-[10px] text-[#6E6B58]">+{lines.length - 4} more items</p>}</div>
      {kind === "Pending" && <p className="mt-3 rounded-lg bg-amber-100 px-2.5 py-2 text-[10px] font-semibold text-amber-950">Waiting for waiter or administrator approval.</p>}
    </article>;
  };
  const activeOrders = orders.filter((order) => ["Preparing", "Ready"].includes(order.status));
  const completedOrders = orders.filter((order) => order.status === "Completed");
  const displayedCompletedOrders = completedOrders;
  const remainingCompletedOrderCount = completedOrderCount - displayedCompletedOrders.length;

  return <main className="min-h-screen bg-[#F7F3E8] p-4 text-[#28291F] sm:p-6 lg:p-8"><div className="mx-auto max-w-[1500px]">
    <PageHeading title="Kitchen Display" subtitle="Approved orders, table numbers, and preparation timers." action={<div className="flex flex-wrap items-center gap-3"><div className="flex flex-col gap-2"><button type="button" onClick={() => void toggleNotificationSound()} aria-pressed={soundEnabled} aria-label={soundEnabled ? "Turn order notification sound off" : "Turn order notification sound on"} title={soundEnabled ? "Turn sound off" : "Turn sound on"} className={`flex h-10 items-center gap-2 rounded-xl border px-2.5 transition hover:-translate-y-0.5 ${soundEnabled ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-800 shadow-[0_0_20px_rgba(52,211,153,0.1)]" : "border-[#748044]/35 bg-[#FCFAF2] text-[#6A695A] hover:border-[#99A269]/50 hover:text-white"}`}><span className={`relative flex h-7 w-7 items-center justify-center rounded-lg ${soundEnabled ? "bg-emerald-400/15" : "bg-[#F7F3E8]"}`}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={`h-5 w-5 ${soundEnabled ? "bell-ring" : ""}`}><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />{!soundEnabled && <path d="m4 4 16 16" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />}</svg>{newOrderCount > 0 && <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-400 px-1 text-[9px] font-black text-[#F7F3E8]">{newOrderCount}</span>}</span><span className="text-[11px] font-semibold">Sound {soundEnabled ? "On" : "Off"}</span></button><button type="button" onClick={toggleSpokenAnnouncements} aria-pressed={spokenEnabled} aria-label={spokenEnabled ? "Turn voice announcements off" : "Turn voice announcements on"} title={spokenEnabled ? "Turn voice announcements off" : "Turn voice announcements on"} className={`flex h-10 items-center gap-2 rounded-xl border px-2.5 transition hover:-translate-y-0.5 ${spokenEnabled ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-800 shadow-[0_0_20px_rgba(52,211,153,0.1)]" : "border-[#748044]/35 bg-[#FCFAF2] text-[#6A695A] hover:border-[#99A269]/50 hover:text-white"}`}><span className={`flex h-7 w-7 items-center justify-center rounded-lg ${spokenEnabled ? "bg-emerald-400/15" : "bg-[#F7F3E8]"}`}><FontAwesomeIcon icon={spokenEnabled ? faVolumeHigh : faVolumeXmark} aria-hidden="true" className="h-4 w-4" /></span><span className="text-[11px] font-semibold">Voice {spokenEnabled ? "On" : "Off"}</span></button></div><span className="rounded-full border border-emerald-400/25 bg-emerald-400/10 px-4 py-2 text-sm font-bold text-emerald-800">● Live · refreshes every 5 sec</span></div>} />
    {orderToast && <OrderArrivalToast key={orderToast.id} title={orderToast.title} message={orderToast.message} onDismiss={() => setOrderToast(null)} />}
    {error && <p role="alert" className="my-4 rounded-xl bg-red-500/10 p-4 text-sm text-red-800">{error}</p>}
    <div className="mb-5 flex flex-wrap gap-2">{stations.map((station) => <div key={station.name} className="rounded-xl border border-[#596333]/30 bg-[#FCFAF2] px-4 py-3 text-sm"><span className="mr-2 inline-block h-2 w-2 rounded-full bg-emerald-300" />{station.name}<span className="ml-2 text-xs text-[#6E6B58]">{stationItems(station).length} items</span></div>)}</div>
    {orders.length === 0 ? <div className="rounded-3xl border border-[#596333]/25 bg-[#FCFAF2] py-20 text-center"><p className="text-3xl">✓</p><h2 className="mt-3 text-xl font-black">No kitchen orders yet</h2><p className="mt-1 text-sm text-[#6E6B58]">Orders appear here after a waiter or administrator approves them.</p></div> : <div className="grid items-start gap-4 lg:grid-cols-2">
      <section className="rounded-3xl border border-[#596333]/25 bg-[#EEE8D8] p-4"><header className="mb-4 flex items-center justify-between"><div><h2 className="font-black">Preparing</h2><p className="text-[10px] text-[#6E6B58]">Timers and ready orders</p></div><span className="rounded-full bg-[#596333]/15 px-2.5 py-1 text-xs font-black text-[#414923]">{activeOrders.length}</span></header>{activeOrders.length ? <div className="space-y-3">{activeOrders.map((order) => {
      const lines = items.filter((i) => i.order_id === order.id);
      const next = order.status === "Preparing" ? "Mark ready" : "Complete order";
      const timeLeft = remaining(order.ready_at);
      const selectedMinutes = prepMinutes[order.id] || order.estimated_minutes || 15;
      if (order.ready_at || order.status === "Ready") {
        return <article key={order.id} className={`rounded-2xl border p-3 shadow-sm ${order.status === "Ready" ? "border-emerald-300/60 bg-emerald-50" : "border-[#596333]/30 bg-[#FCFAF2]"}`}>
          <header className="flex min-w-0 items-start justify-between gap-3">
            <div className="min-w-0"><p className="truncate text-[10px] uppercase tracking-wider text-[#6E6B58]">{tableLabel(tables[order.restaurant_table_id || 0])}</p><h3 className="mt-0.5 truncate text-sm font-black" title={order.order_number}>{order.order_number}</h3><p className="mt-1 line-clamp-2 text-xs text-[#514F42]">{lines.slice(0, 3).map((line) => `${line.quantity}× ${line.item_name}`).join(" · ")}{lines.length > 3 ? ` · +${lines.length - 3} more` : ""}</p></div>
            <div className="shrink-0 text-right"><span className="rounded-full bg-[#596333]/15 px-2.5 py-1 text-[10px] font-bold">{order.status}</span>{order.status === "Preparing" && <p className="mt-1 font-mono text-sm font-black text-emerald-800">{timeLeft ?? "--:--"}</p>}</div>
          </header>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {order.status === "Preparing" && <><label className="sr-only" htmlFor={`prep-time-${order.id}`}>Estimated prep time</label><select id={`prep-time-${order.id}`} value={selectedMinutes} onChange={(event) => setPrepMinutes((current) => ({ ...current, [order.id]: Number(event.target.value) }))} className="min-w-0 flex-1 rounded-lg border border-[#748044]/30 bg-white px-2 py-2 text-xs font-semibold text-[#28291F]">{[5, 10, 15, 20, 25, 30, 40, 45, 60, 90, 120].map((minutes) => <option key={minutes} value={minutes}>{minutes} min</option>)}</select><button type="button" disabled={timerBusy === order.id} onClick={() => void startPrepTimer(order)} className="rounded-lg border border-[#596333]/25 bg-white px-3 py-2 text-xs font-bold text-[#414923] disabled:opacity-50">{timerBusy === order.id ? "Saving…" : "Update timer"}</button></>}
            <button disabled={busy === order.id} onClick={() => void advance(order)} className="min-w-28 flex-1 rounded-lg bg-[#748044] px-3 py-2 text-xs font-extrabold text-white disabled:opacity-50">{busy === order.id ? "Updating…" : next}</button>
          </div>
        </article>;
      }
      return <article key={order.id} className={`rounded-3xl border p-4 shadow-lg ${order.status === "Ready" ? "border-emerald-300/60 bg-emerald-50" : "border-[#596333]/30 bg-[#FCFAF2]"}`}>
        <header className="flex min-w-0 items-start justify-between gap-2">
          <div className="min-w-0 flex-1"><p className="truncate text-xs uppercase tracking-[.18em] text-[#6E6B58]">{tableLabel(tables[order.restaurant_table_id || 0])}</p><h2 className="mt-1 truncate text-xl font-black" title={order.order_number}>{order.order_number}</h2></div>
          <div className="shrink-0 text-right"><span className="whitespace-nowrap rounded-full bg-[#596333]/35 px-3 py-1 text-xs font-bold">{order.status}</span>
            {order.status === "Ready" ? <p className="mt-2 text-sm font-bold text-emerald-800">Ready</p> : timeLeft !== null ? <p className="mt-2 font-mono text-lg font-black text-emerald-800">{timeLeft}</p> : <p className="mt-2 text-xs font-semibold text-[#6E6B58]">Timer not started</p>}
          </div>
        </header>
        <ul className="my-5 space-y-2 border-y border-white/10 py-4">{lines.map((line, i) => <li key={`${line.order_id}-${i}`} className="flex items-center gap-3"><div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#F7F3E8]">{images[line.menu_item_id || 0] ? <img src={images[line.menu_item_id || 0]} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-xl">🍽️</div>}</div><div className="min-w-0 flex-1"><p className="font-bold">{line.quantity}× {line.item_name}</p><p className="mt-0.5 text-xs text-[#6E6B58]">{categories[line.menu_item_id || 0] || "Kitchen"}</p></div></li>)}</ul>
        {order.status === "Preparing" && <div className="mb-4 rounded-2xl border border-[#748044]/20 bg-[#F7F3E8] p-3">
          <label htmlFor={`prep-time-${order.id}`} className="mb-2 block text-xs font-bold text-[#6E6B58]">Estimated prep time for guest</label>
          <div className="flex flex-col gap-2 min-[380px]:flex-row"><select id={`prep-time-${order.id}`} value={selectedMinutes} onChange={(event) => setPrepMinutes((current) => ({ ...current, [order.id]: Number(event.target.value) }))} className="min-w-0 flex-1 rounded-xl border border-[#748044]/30 bg-[#FCFAF2] px-3 py-2 text-sm font-bold text-[#28291F]">
            {[5, 10, 15, 20, 25, 30, 40, 45, 60, 90, 120].map((minutes) => <option key={minutes} value={minutes}>{minutes} minutes</option>)}
          </select><button type="button" disabled={timerBusy === order.id} onClick={() => void startPrepTimer(order)} className="whitespace-nowrap rounded-xl bg-[#596333] px-3 py-2 text-xs font-extrabold text-white disabled:opacity-50">{timerBusy === order.id ? "Saving…" : order.ready_at ? "Update timer" : "Start timer"}</button></div>
          {order.estimated_minutes && <p className="mt-2 text-[11px] text-[#6E6B58]">Guest sees an estimate of {order.estimated_minutes} minutes.</p>}
        </div>}
        <div className="mb-4 h-2 overflow-hidden rounded-full bg-black/20"><div className={`h-full rounded-full transition-all ${order.status === "Preparing" ? order.ready_at ? "w-2/3 bg-sky-300" : "w-1/4 bg-amber-300" : "w-full bg-emerald-300"}`} /></div>
        <button disabled={busy === order.id} onClick={() => void advance(order)} className="w-full rounded-2xl bg-[#748044] px-4 py-3 font-extrabold disabled:opacity-50">{busy === order.id ? "Updating…" : next}</button>
      </article>;
    })}</div> : <p className="rounded-xl bg-white/70 p-4 text-center text-xs text-[#6E6B58]">No orders in preparation</p>}</section>
      <section className="rounded-3xl border border-emerald-300/70 bg-emerald-50/80 p-4"><header className="mb-4 flex items-center justify-between"><div><h2 className="font-black text-emerald-950">Completed</h2><p className="text-[10px] text-emerald-900/70">Latest completed orders</p></div><span className="rounded-full bg-emerald-200 px-2.5 py-1 text-xs font-black text-emerald-950">{completedOrders.length}</span></header>{completedOrders.length ? <><div className="space-y-3">{displayedCompletedOrders.map((order) => compactOrderCard(order, "Completed"))}</div>{remainingCompletedOrderCount > 0 && <button type="button" onClick={() => setCompletedOrderLimit((limit) => limit + 10)} className="mt-4 w-full rounded-xl border border-emerald-800/20 bg-white/70 px-4 py-3 text-sm font-bold text-emerald-950 transition hover:bg-white">See more completed orders ({remainingCompletedOrderCount} remaining)</button>}</> : <p className="rounded-xl bg-white/70 p-4 text-center text-xs text-emerald-950/70">No completed orders yet</p>}</section>
    </div>}
  </div></main>;
}
