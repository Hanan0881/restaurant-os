"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faVolumeHigh, faVolumeXmark } from "@fortawesome/free-solid-svg-icons";
import { createClient } from "@/lib/supabase-browser";
import { useAppRole } from "@/components/app-role-context";
import PageHeading from "@/components/page-heading";
import { withTimeout } from "@/lib/with-timeout";
import { initializeNotificationPreferencesForDocument, KITCHEN_VOICE_ANNOUNCEMENTS_KEY, notifyNotificationSoundChanged, ORDER_NOTIFICATION_SOUND_KEY } from "@/lib/notification-preferences";
import { getNotificationAudioContext } from "@/lib/notification-audio";

type RowOrder = {
  id: number;
  order_number: string;
  status: string;
  restaurant_table_id: number | null;
  created_at: string;
  estimated_minutes: number | null;
  ready_at: string | null;
  order_type?: string | null;
};
type RowItem = { id?: number; order_id: number; menu_item_id: number | null; item_name: string; quantity: number; created_at?: string; is_takeaway?: boolean };
type RoundGroup = { label: string | null; lines: RowItem[] };
type Station = { name: string; matcher: RegExp };
const supabase = createClient();

function tableLabel(tableNumber: string | null | undefined) {
  const value = tableNumber?.trim();
  if (!value) return "Takeaway / counter";
  return /^table(?:\s|#|$)/i.test(value) ? value : `Table ${value}`;
}

// Rounds = distinct item created_at values within one order. A line is "done" when the order
// was marked Ready/Completed at or after the line was created. Strikethrough only applies when
// an order has 2+ rounds, so single-round orders look exactly as before.
function groupRounds(lines: RowItem[], markedAt: string | undefined): { groups: RoundGroup[]; isDone: (line: RowItem) => boolean } {
  const timeOf = (line: RowItem) => (line.created_at ? Date.parse(line.created_at) || 0 : 0);
  const byTime = new Map<number, RowItem[]>();
  for (const line of lines) {
    const key = timeOf(line);
    byTime.set(key, [...(byTime.get(key) || []), line]);
  }
  const keys = [...byTime.keys()].sort((a, b) => a - b);
  const multi = keys.length > 1;
  const groups: RoundGroup[] = keys.map((key, index) => ({
    label: multi ? (index === 0 ? "Original order" : `Additional ${index}`) : null,
    lines: byTime.get(key) || [],
  }));
  const markedMs = markedAt ? Date.parse(markedAt) : NaN;
  const isDone = (line: RowItem) => multi && Number.isFinite(markedMs) && markedMs >= timeOf(line);
  return { groups, isDone };
}

function placeLabel(name: string | null | undefined, orderType?: string | null) {
  if (name?.trim()) return tableLabel(name);
  if (orderType === "Takeaway") return "Takeaway order";
  if (orderType === "Delivery") return "Delivery order";
  return tableLabel(name);
}

function DoneTag() {
  return <span className="ml-1 rounded bg-red-100 px-1 py-0.5 align-middle text-[8px] font-extrabold uppercase tracking-wide text-red-700 sm:text-[9px]">Done</span>;
}

function TakeTag() {
  return <span className="ml-1 rounded bg-sky-100 px-1 py-0.5 align-middle text-[8px] font-extrabold uppercase tracking-wide text-sky-800 sm:text-[9px]">Takeaway - pack</span>;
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
  const [readyMarks, setReadyMarks] = useState<Record<number, string>>({});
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
  const [completedOrderLimit, setCompletedOrderLimit] = useState(20); const [completedPageSize, setCompletedPageSize] = useState(20);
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
      notifyNotificationSoundChanged();
      return;
    }
    const context = getNotificationAudioContext();
    audioContextRef.current = context;
    await context.resume();
    soundEnabledRef.current = true;
    setSoundEnabled(true);
    window.sessionStorage.setItem(ORDER_NOTIFICATION_SOUND_KEY, "on");
    notifyNotificationSoundChanged();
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
        role === "kitchen" ? supabase.rpc("kitchen_orders_for_app") : supabase.from("orders").select("id, order_number, status, restaurant_table_id, created_at, estimated_minutes, ready_at, order_type").in("status", ["Pending", "Preparing", "Ready", "Completed"]).order("created_at", { ascending: false }).limit(120),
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
        role === "kitchen" ? supabase.rpc("kitchen_order_items_for_app") : visible.length ? supabase.from("order_items").select("order_id, menu_item_id, item_name, quantity, created_at, is_takeaway").in("order_id", visible.map((o) => o.id)) : Promise.resolve({ data: [] as RowItem[], error: null }),
        supabase.from("restaurant_tables").select("id, table_number"),
        supabase.from("menu_items").select("id, category, image_url"),
      ]), 15000, "Supabase is taking too long to load kitchen details. Check your connection and retry.");
      if (itemRes.error || tableRes.error || menuRes.error) { setError(itemRes.error?.message || tableRes.error?.message || menuRes.error?.message || "Could not load the kitchen board."); return; }
      const visibleOrderIds = new Set(visible.map((order) => order.id));
      if (requestRevision !== statusRevisionRef.current) return;
      let loadedItems = (itemRes.data || []) as RowItem[];
      // Extra lookups for rounds / done lines. If any of them fails the board still renders exactly as before.
      const nextReadyMarks: Record<number, string> = {};
      try {
        if (role === "kitchen") {
          const [timesRes, marksRes] = await withTimeout(Promise.all([
            supabase.rpc("kitchen_order_item_times_for_app"),
            supabase.rpc("kitchen_order_ready_marks_for_app"),
          ]), 15000, "Could not load kitchen round details.");
          if (!timesRes.error) {
            const createdById = new Map<number, string>(((timesRes.data || []) as { id: number; created_at: string }[]).map((row) => [Number(row.id), row.created_at]));
            loadedItems = loadedItems.map((item) => item.id !== undefined && createdById.has(Number(item.id)) ? { ...item, created_at: createdById.get(Number(item.id)) } : item);
          }
          if (!marksRes.error) {
            for (const row of (marksRes.data || []) as { order_id: number; marked_at: string }[]) nextReadyMarks[Number(row.order_id)] = row.marked_at;
          }
        } else if (visible.length) {
          const marksRes = await withTimeout(
            supabase.from("order_ready_marks").select("order_id, marked_at").in("order_id", visible.map((o) => o.id)),
            15000,
            "Could not load kitchen round details."
          );
          if (!marksRes.error) {
            for (const row of (marksRes.data || []) as { order_id: number; marked_at: string }[]) {
              const current = nextReadyMarks[Number(row.order_id)];
              if (!current || Date.parse(row.marked_at) > Date.parse(current)) nextReadyMarks[Number(row.order_id)] = row.marked_at;
            }
          }
        }
      } catch {
        // ignore: rounds are an optional enhancement
      }
      if (requestRevision !== statusRevisionRef.current) return;
      let newOrderCount = 0;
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
          newOrderCount += 1;
        }
        nextItemCountsByOrder.set(order.id, nextCounts);
        nextOrderStatuses.set(order.id, order.status);
      }
      knownItemCountsByOrderRef.current = nextItemCountsByOrder;
      knownOrderStatusesRef.current = nextOrderStatuses;
      knownOrderIdsRef.current = currentIds;
      hasLoadedOrdersRef.current = true;
      if (newOrderCount > 0) {
        setNewOrderCount((count) => count + newOrderCount);
      }
      setError(""); setOrders(visible); setItems(loadedItems.filter((item) => visibleOrderIds.has(item.order_id))); setReadyMarks(nextReadyMarks);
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
    const { groups, isDone } = groupRounds(lines, readyMarks[order.id]);
    const multiRound = groups.length > 1;
    return <article key={order.id} className={`min-w-0 rounded-xl border p-2 shadow-sm sm:rounded-2xl sm:p-4 ${kind === "Pending" ? "border-amber-300 bg-amber-50" : "border-emerald-300 bg-emerald-50"}`}>
      <div className="flex min-w-0 items-start justify-between gap-1.5"><div className="min-w-0"><p className="truncate text-[8px] font-bold uppercase tracking-wider text-[#6E6B58] sm:text-[10px]">{placeLabel(tables[order.restaurant_table_id || 0], order.order_type)}</p><p className="mt-0.5 truncate text-[10px] font-black sm:mt-1 sm:text-sm">{order.order_number}</p></div><span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[8px] font-extrabold sm:px-2.5 sm:py-1 sm:text-[10px] ${kind === "Pending" ? "bg-amber-200 text-amber-950" : "bg-emerald-200 text-emerald-950"}`}>{kind}</span></div>
      {multiRound ? <div className="mt-2 space-y-1 sm:mt-3 sm:space-y-1.5">{groups.map((group, gi) => <div key={gi} className="space-y-1"><p className="text-[8px] font-extrabold uppercase tracking-wide text-[#6E6B58] sm:text-[10px]">{group.label}</p>{group.lines.map((line, index) => <p key={`${line.item_name}-${gi}-${index}`} className={`truncate text-[10px] font-medium sm:text-xs ${isDone(line) ? "text-red-700 line-through decoration-red-600" : ""}`}>{line.quantity}× {line.item_name}{line.is_takeaway && <TakeTag />}{isDone(line) && <DoneTag />}</p>)}</div>)}</div> : <div className="mt-2 space-y-1 sm:mt-3 sm:space-y-1.5">{lines.slice(0, 4).map((line, index) => <p key={`${line.item_name}-${index}`} className="truncate text-[10px] font-medium sm:text-xs">{line.quantity}× {line.item_name}{line.is_takeaway && <TakeTag />}</p>)}{lines.length > 4 && <p className="text-[9px] text-[#6E6B58] sm:text-[10px]">+{lines.length - 4} more items</p>}</div>}
      {kind === "Pending" && <p className="mt-2 rounded-lg bg-amber-100 px-2 py-1.5 text-[9px] font-semibold text-amber-950 sm:mt-3 sm:px-2.5 sm:py-2 sm:text-[10px]">Waiting for waiter or administrator approval.</p>}
    </article>;
  };
  const activeOrders = orders.filter((order) => ["Preparing", "Ready"].includes(order.status));
  const completedOrders = orders.filter((order) => order.status === "Completed");
  const displayedCompletedOrders = completedOrders;
  const remainingCompletedOrderCount = completedOrderCount - displayedCompletedOrders.length;

  return <main className="min-h-screen bg-[#F7F3E8] p-2 text-[#28291F] sm:p-4 lg:p-6"><div className="mx-auto max-w-[1500px]">
    <PageHeading title="Kitchen Display" subtitle="Approved orders, table numbers, and preparation timers." action={<div className="flex flex-wrap items-center gap-3"><div className="flex flex-col gap-2"><button type="button" onClick={() => void toggleNotificationSound()} aria-pressed={soundEnabled} aria-label={soundEnabled ? "Turn order notification sound off" : "Turn order notification sound on"} title={soundEnabled ? "Turn sound off" : "Turn sound on"} className={`flex h-10 items-center gap-2 rounded-xl border px-2.5 transition hover:-translate-y-0.5 ${soundEnabled ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-800 shadow-[0_0_20px_rgba(52,211,153,0.1)]" : "border-[#748044]/35 bg-[#FCFAF2] text-[#6A695A] hover:border-[#99A269]/50 hover:text-white"}`}><span className={`relative flex h-7 w-7 items-center justify-center rounded-lg ${soundEnabled ? "bg-emerald-400/15" : "bg-[#F7F3E8]"}`}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={`h-5 w-5 ${soundEnabled ? "bell-ring" : ""}`}><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />{!soundEnabled && <path d="m4 4 16 16" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />}</svg>{newOrderCount > 0 && <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-400 px-1 text-[9px] font-black text-[#F7F3E8]">{newOrderCount}</span>}</span><span className="text-[11px] font-semibold">Sound {soundEnabled ? "On" : "Off"}</span></button><button type="button" onClick={toggleSpokenAnnouncements} aria-pressed={spokenEnabled} aria-label={spokenEnabled ? "Turn voice announcements off" : "Turn voice announcements on"} title={spokenEnabled ? "Turn voice announcements off" : "Turn voice announcements on"} className={`flex h-10 items-center gap-2 rounded-xl border px-2.5 transition hover:-translate-y-0.5 ${spokenEnabled ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-800 shadow-[0_0_20px_rgba(52,211,153,0.1)]" : "border-[#748044]/35 bg-[#FCFAF2] text-[#6A695A] hover:border-[#99A269]/50 hover:text-white"}`}><span className={`flex h-7 w-7 items-center justify-center rounded-lg ${spokenEnabled ? "bg-emerald-400/15" : "bg-[#F7F3E8]"}`}><FontAwesomeIcon icon={spokenEnabled ? faVolumeHigh : faVolumeXmark} aria-hidden="true" className="h-4 w-4" /></span><span className="text-[11px] font-semibold">Voice {spokenEnabled ? "On" : "Off"}</span></button></div><span className="rounded-full border border-emerald-400/25 bg-emerald-400/10 px-4 py-2 text-sm font-bold text-emerald-800">● Live · refreshes every 5 sec</span></div>} />
    {error && <p role="alert" className="my-4 rounded-xl bg-red-500/10 p-4 text-sm text-red-800">{error}</p>}
    <div className="mb-5 flex flex-wrap gap-2">{stations.map((station) => <div key={station.name} className="rounded-xl border border-[#596333]/30 bg-[#FCFAF2] px-4 py-3 text-sm"><span className="mr-2 inline-block h-2 w-2 rounded-full bg-emerald-300" />{station.name}<span className="ml-2 text-xs text-[#6E6B58]">{stationItems(station).length} items</span></div>)}</div>
    {orders.length === 0 ? <div className="rounded-3xl border border-[#596333]/25 bg-[#FCFAF2] py-20 text-center"><p className="text-3xl">✓</p><h2 className="mt-3 text-xl font-black">No kitchen orders yet</h2><p className="mt-1 text-sm text-[#6E6B58]">Orders appear here after a waiter or administrator approves them.</p></div> : <div className="grid min-w-0 grid-cols-2 items-start gap-2 sm:gap-4">
      <section className="min-w-0 rounded-2xl border border-[#596333]/25 bg-[#EEE8D8] p-2 sm:rounded-3xl sm:p-4"><header className="mb-2 flex min-w-0 items-center justify-between gap-1 sm:mb-4"><div className="min-w-0"><h2 className="text-xs font-black sm:text-base">Preparing</h2><p className="truncate text-[8px] text-[#6E6B58] sm:text-[10px]">Timers and ready orders</p></div><span className="shrink-0 rounded-full bg-[#596333]/15 px-1.5 py-0.5 text-[9px] font-black text-[#414923] sm:px-2.5 sm:py-1 sm:text-xs">{activeOrders.length}</span></header>{activeOrders.length ? <div className="space-y-2 sm:space-y-3">{activeOrders.map((order) => {
      const lines = items.filter((i) => i.order_id === order.id);
      const { groups, isDone } = groupRounds(lines, readyMarks[order.id]);
      const multiRound = groups.length > 1;
      const next = order.status === "Preparing" ? "Mark ready" : "Complete order";
      const timeLeft = remaining(order.ready_at);
      const selectedMinutes = prepMinutes[order.id] || order.estimated_minutes || 15;
      if (order.ready_at || order.status === "Ready") {
        return <article key={order.id} className={`min-w-0 rounded-xl border p-2 shadow-sm sm:rounded-2xl sm:p-3 ${order.status === "Ready" ? "border-emerald-300/60 bg-emerald-50" : "border-[#596333]/30 bg-[#FCFAF2]"}`}>
          <header className="flex min-w-0 items-start justify-between gap-1.5 sm:gap-3">
            <div className="min-w-0"><p className="truncate text-[8px] uppercase tracking-wide text-[#6E6B58] sm:text-[10px] sm:tracking-wider">{placeLabel(tables[order.restaurant_table_id || 0], order.order_type)}</p><h3 className="mt-0.5 truncate text-[11px] font-black sm:text-sm" title={order.order_number}>{order.order_number}</h3>{multiRound ? <div className="mt-1 space-y-0.5 text-[9px] text-[#514F42] sm:text-xs">{groups.map((group, gi) => <div key={gi}><p className="text-[8px] font-extrabold uppercase tracking-wide text-[#6E6B58] sm:text-[10px]">{group.label}</p>{group.lines.map((line, index) => <p key={`${line.item_name}-${gi}-${index}`} className={isDone(line) ? "text-red-700 line-through decoration-red-600" : ""}>{line.quantity}× {line.item_name}{line.is_takeaway && <TakeTag />}{isDone(line) && <DoneTag />}</p>)}</div>)}</div> : <p className="mt-1 line-clamp-1 text-[9px] text-[#514F42] sm:line-clamp-2 sm:text-xs">{lines.slice(0, 3).map((line) => `${line.quantity}× ${line.item_name}${line.is_takeaway ? " [TAKEAWAY]" : ""}`).join(" · ")}{lines.length > 3 ? ` · +${lines.length - 3} more` : ""}</p>}</div>
            <div className="shrink-0 text-right"><span className="rounded-full bg-[#596333]/15 px-1.5 py-0.5 text-[8px] font-bold sm:px-2.5 sm:py-1 sm:text-[10px]">{order.status}</span>{order.status === "Preparing" && <p className="mt-1 font-mono text-xs font-black text-emerald-800 sm:text-sm">{timeLeft ?? "--:--"}</p>}</div>
          </header>
          <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1 sm:mt-3 sm:gap-2">
            {order.status === "Preparing" && <><label className="sr-only" htmlFor={`prep-time-${order.id}`}>Estimated prep time</label><select id={`prep-time-${order.id}`} value={selectedMinutes} onChange={(event) => setPrepMinutes((current) => ({ ...current, [order.id]: Number(event.target.value) }))} className="min-w-0 flex-1 basis-14 rounded-md border border-[#748044]/30 bg-white px-1 py-1.5 text-[9px] font-semibold text-[#28291F] sm:rounded-lg sm:px-2 sm:py-2 sm:text-xs">{[5, 10, 15, 20, 25, 30, 40, 45, 60, 90, 120].map((minutes) => <option key={minutes} value={minutes}>{minutes} min</option>)}</select><button type="button" disabled={timerBusy === order.id} onClick={() => void startPrepTimer(order)} className="rounded-md border border-[#596333]/25 bg-white px-1.5 py-1.5 text-[8px] font-bold text-[#414923] disabled:opacity-50 sm:rounded-lg sm:px-3 sm:py-2 sm:text-xs">{timerBusy === order.id ? "Saving…" : "Update timer"}</button></>}
            <button disabled={busy === order.id} onClick={() => void advance(order)} className="min-w-0 flex-1 rounded-lg bg-[#748044] px-1.5 py-1.5 text-[9px] font-extrabold text-white disabled:opacity-50 sm:px-3 sm:py-2 sm:text-xs">{busy === order.id ? "Updating…" : next}</button>
          </div>
        </article>;
      }
        return <article key={order.id} className={`min-w-0 rounded-xl border p-2 shadow-lg sm:rounded-3xl sm:p-4 ${order.status === "Ready" ? "border-emerald-300/60 bg-emerald-50" : "border-[#596333]/30 bg-[#FCFAF2]"}`}>
        <header className="flex min-w-0 items-start justify-between gap-2">
          <div className="min-w-0 flex-1"><p className="truncate text-[9px] uppercase tracking-wide text-[#6E6B58] sm:text-xs sm:tracking-[.18em]">{placeLabel(tables[order.restaurant_table_id || 0], order.order_type)}</p><h2 className="mt-0.5 truncate text-sm font-black sm:mt-1 sm:text-xl" title={order.order_number}>{order.order_number}</h2></div>
          <div className="shrink-0 text-right"><span className="whitespace-nowrap rounded-full bg-[#596333]/35 px-1.5 py-0.5 text-[8px] font-bold sm:px-3 sm:py-1 sm:text-xs">{order.status}</span>
            {order.status === "Ready" ? <p className="mt-1 text-[10px] font-bold text-emerald-800 sm:mt-2 sm:text-sm">Ready</p> : timeLeft !== null ? <p className="mt-1 font-mono text-sm font-black text-emerald-800 sm:mt-2 sm:text-lg">{timeLeft}</p> : <p className="mt-1 text-[9px] font-semibold text-[#6E6B58] sm:mt-2 sm:text-xs">Timer not started</p>}
          </div>
        </header>
        <ul className="my-2 space-y-1 border-y border-white/10 py-2 sm:my-5 sm:space-y-2 sm:py-4">{groups.map((group, gi) => [group.label && <li key={`round-${gi}`} className="pt-1 text-[9px] font-extrabold uppercase tracking-wide text-[#6E6B58] sm:text-xs">{group.label}</li>, ...group.lines.map((line, i) => <li key={`${line.order_id}-${gi}-${i}`} className="flex min-w-0 items-center gap-1.5 sm:gap-3"><div className="h-8 w-8 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#F7F3E8] sm:h-14 sm:w-14 sm:rounded-xl">{images[line.menu_item_id || 0] ? <img src={images[line.menu_item_id || 0]} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-sm sm:text-xl">🍽️</div>}</div><div className="min-w-0 flex-1"><p className={`break-words text-[10px] font-bold leading-tight sm:text-sm ${isDone(line) ? "text-red-700 line-through decoration-red-600" : ""}`}>{line.quantity}× {line.item_name}{line.is_takeaway && <TakeTag />}{isDone(line) && <DoneTag />}</p><p className="mt-0.5 truncate text-[9px] text-[#6E6B58] sm:text-xs">{categories[line.menu_item_id || 0] || "Kitchen"}</p></div></li>)])}</ul>
        {order.status === "Preparing" && <div className="mb-2 rounded-xl border border-[#748044]/20 bg-[#F7F3E8] p-1.5 sm:mb-4 sm:rounded-2xl sm:p-3">
          <label htmlFor={`prep-time-${order.id}`} className="mb-1 block text-[9px] font-bold text-[#6E6B58] sm:mb-2 sm:text-xs">Prep time for guest</label>
          <div className="flex min-w-0 flex-col gap-1.5 min-[380px]:flex-row sm:gap-2"><select id={`prep-time-${order.id}`} value={selectedMinutes} onChange={(event) => setPrepMinutes((current) => ({ ...current, [order.id]: Number(event.target.value) }))} className="min-w-0 flex-1 rounded-lg border border-[#748044]/30 bg-[#FCFAF2] px-1.5 py-1.5 text-[10px] font-bold text-[#28291F] sm:rounded-xl sm:px-3 sm:py-2 sm:text-sm">
            {[5, 10, 15, 20, 25, 30, 40, 45, 60, 90, 120].map((minutes) => <option key={minutes} value={minutes}>{minutes} minutes</option>)}
          </select><button type="button" disabled={timerBusy === order.id} onClick={() => void startPrepTimer(order)} className="whitespace-nowrap rounded-lg bg-[#596333] px-1.5 py-1.5 text-[9px] font-extrabold text-white disabled:opacity-50 sm:rounded-xl sm:px-3 sm:py-2 sm:text-xs">{timerBusy === order.id ? "Saving…" : order.ready_at ? "Update timer" : "Start timer"}</button></div>
          {order.estimated_minutes && <p className="mt-1 text-[9px] text-[#6E6B58] sm:mt-2 sm:text-[11px]">Guest sees {order.estimated_minutes} minutes.</p>}
        </div>}
        <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-black/20 sm:mb-4 sm:h-2"><div className={`h-full rounded-full transition-all ${order.status === "Preparing" ? order.ready_at ? "w-2/3 bg-sky-300" : "w-1/4 bg-amber-300" : "w-full bg-emerald-300"}`} /></div>
        <button disabled={busy === order.id} onClick={() => void advance(order)} className="w-full rounded-xl bg-[#748044] px-2 py-2 text-[10px] font-extrabold disabled:opacity-50 sm:rounded-2xl sm:px-4 sm:py-3 sm:text-sm">{busy === order.id ? "Updating…" : next}</button>
      </article>;
    })}</div> : <p className="rounded-xl bg-white/70 p-4 text-center text-xs text-[#6E6B58]">No orders in preparation</p>}</section>
      <section className="min-w-0 rounded-2xl border border-emerald-300/70 bg-emerald-50/80 p-2 sm:rounded-3xl sm:p-4"><header className="mb-2 flex min-w-0 items-center justify-between gap-1 sm:mb-4"><div className="min-w-0"><h2 className="text-xs font-black text-emerald-950 sm:text-base">Completed</h2><p className="truncate text-[8px] text-emerald-900/70 sm:text-[10px]">Latest completed orders</p><select value={completedPageSize} onChange={(event) => { const size = Number(event.target.value); setCompletedPageSize(size); setCompletedOrderLimit(size); }} aria-label="Completed orders to show" className="mt-1 rounded-md border border-emerald-800/20 bg-white/70 px-1 py-0.5 text-[9px] font-semibold text-emerald-950 sm:text-xs">{[10, 20, 30, 50].map((size) => <option key={size} value={size}>Show {size}</option>)}</select></div><span className="shrink-0 rounded-full bg-emerald-200 px-1.5 py-0.5 text-[9px] font-black text-emerald-950 sm:px-2.5 sm:py-1 sm:text-xs">{completedOrders.length}</span></header>{completedOrders.length ? <><div className="space-y-2 sm:space-y-3">{displayedCompletedOrders.map((order) => compactOrderCard(order, "Completed"))}</div>{remainingCompletedOrderCount > 0 && <button type="button" onClick={() => setCompletedOrderLimit((limit) => limit + completedPageSize)} className="mt-2 w-full rounded-lg border border-emerald-800/20 bg-white/70 px-2 py-2 text-[9px] font-bold text-emerald-950 transition hover:bg-white sm:mt-4 sm:rounded-xl sm:px-4 sm:py-3 sm:text-sm">See more completed ({remainingCompletedOrderCount})</button>}</> : <p className="rounded-xl bg-white/70 p-2 text-center text-[9px] text-emerald-950/70 sm:p-4 sm:text-xs">No completed orders yet</p>}</section>
    </div>}
  </div></main>;
}
