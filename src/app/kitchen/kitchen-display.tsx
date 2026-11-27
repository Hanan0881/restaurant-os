"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import { useAppRole } from "@/components/app-role-context";
import PageHeading from "@/components/page-heading";
import { withTimeout } from "@/lib/with-timeout";

type RowOrder = { id: number; order_number: string; status: string; restaurant_table_id: number | null; created_at: string };
type RowItem = { order_id: number; menu_item_id: number | null; item_name: string; quantity: number };
type Station = { name: string; matcher: RegExp };
const supabase = createClient();

export default function KitchenDisplay() {
  const role = useAppRole();
  const [orders, setOrders] = useState<RowOrder[]>([]);
  const [items, setItems] = useState<RowItem[]>([]);
  const [tables, setTables] = useState<Record<number, string>>({});
  const [categories, setCategories] = useState<Record<number, string>>({});
  const [images, setImages] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState<number | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [newOrderCount, setNewOrderCount] = useState(0);
  const audioContextRef = useRef<AudioContext | null>(null);
  const soundEnabledRef = useRef(false);
  const knownOrderIdsRef = useRef<Set<number>>(new Set());
  const hasLoadedOrdersRef = useRef(false);
  const refreshingRef = useRef(false);
  const refreshAgainRef = useRef(false);
  const statusRevisionRef = useRef(0);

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
      return;
    }
    const AudioContextClass = window.AudioContext;
    const context = audioContextRef.current ?? new AudioContextClass();
    audioContextRef.current = context;
    await context.resume();
    soundEnabledRef.current = true;
    setSoundEnabled(true);
    playBellSound(context);
  }

  const refresh = useCallback(async () => {
    if (refreshingRef.current) { refreshAgainRef.current = true; return; }
    refreshingRef.current = true;
    const requestRevision = statusRevisionRef.current;
    try {
      const orderRes = await withTimeout(
        role === "kitchen" ? supabase.rpc("kitchen_orders_for_app") : supabase.from("orders").select("id, order_number, status, restaurant_table_id, created_at").in("status", ["Preparing", "Ready"]).order("created_at"),
        15000,
        "Supabase is taking too long to load kitchen orders. Check your connection and retry."
      );
      if (orderRes.error) { setError(orderRes.error.message); return; }
      const raw = (orderRes.data || []) as RowOrder[];
      const visible = raw.filter((o) => ["Preparing", "Ready"].includes(o.status));
      const currentIds = new Set(visible.map((order) => order.id));
      if (hasLoadedOrdersRef.current) {
        const incoming = visible.filter((order) => !knownOrderIdsRef.current.has(order.id));
        if (incoming.length > 0) {
          setNewOrderCount((count) => count + incoming.length);
          const context = audioContextRef.current;
          if (soundEnabledRef.current && context) playBellSound(context);
        }
      }
      knownOrderIdsRef.current = currentIds;
      hasLoadedOrdersRef.current = true;
      const [itemRes, tableRes, menuRes] = await withTimeout(Promise.all([
        role === "kitchen" ? supabase.rpc("kitchen_order_items_for_app") : visible.length ? supabase.from("order_items").select("order_id, menu_item_id, item_name, quantity").in("order_id", visible.map((o) => o.id)) : Promise.resolve({ data: [], error: null } as any),
        supabase.from("restaurant_tables").select("id, table_number"),
        supabase.from("menu_items").select("id, category, image_url"),
      ]), 15000, "Supabase is taking too long to load kitchen details. Check your connection and retry.");
      if (itemRes.error || tableRes.error || menuRes.error) { setError(itemRes.error?.message || tableRes.error?.message || menuRes.error?.message || "Could not load the kitchen board."); return; }
      const visibleOrderIds = new Set(visible.map((order) => order.id));
      if (requestRevision !== statusRevisionRef.current) return;
      setError(""); setOrders(visible); setItems(((itemRes.data || []) as RowItem[]).filter((item) => visibleOrderIds.has(item.order_id)));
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
  }, [role]);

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
          ? current.filter((item) => item.id !== order.id)
          : current.map((item) => item.id === order.id ? { ...item, status: next } : item));
        void refresh();
      }
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Could not update this order.");
    } finally {
      setBusy(null);
    }
  }

  const stations: Station[] = useMemo(() => [
    { name: "Grill & Fry", matcher: /chicken|burger|zinger|tender/i },
    { name: "Pizza & Pasta", matcher: /pizza|pasta/i },
    { name: "Drinks & Other", matcher: /coffee|latte|drink|juice|tea/i },
  ], []);
  const stationItems = (station: Station) => items.filter((line) => station.matcher.test(line.item_name) || station.matcher.test(categories[line.menu_item_id || 0] || ""));
  const elapsed = (created: string) => { const seconds = Math.max(0, Math.floor((now - new Date(created).getTime()) / 1000)); return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`; };

  return <main className="min-h-screen bg-[#F7F3E8] p-4 text-[#28291F] sm:p-6 lg:p-8"><div className="mx-auto max-w-[1500px]">
    <PageHeading title="Kitchen Display" subtitle="Approved orders, table numbers, and preparation timers." action={<div className="flex flex-wrap items-center gap-2"><button type="button" onClick={() => void toggleNotificationSound()} aria-pressed={soundEnabled} aria-label={soundEnabled ? "Turn order notification sound off" : "Turn order notification sound on"} title={soundEnabled ? "Turn sound off" : "Turn sound on"} className={`flex h-12 items-center gap-2.5 rounded-xl border px-3 transition hover:-translate-y-0.5 ${soundEnabled ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-800 shadow-[0_0_20px_rgba(52,211,153,0.1)]" : "border-[#748044]/35 bg-[#FCFAF2] text-[#6A695A] hover:border-[#99A269]/50 hover:text-white"}`}><span className={`relative flex h-8 w-8 items-center justify-center rounded-lg ${soundEnabled ? "bg-emerald-400/15" : "bg-[#F7F3E8]"}`}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={`h-5 w-5 ${soundEnabled ? "bell-ring" : ""}`}><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />{!soundEnabled && <path d="m4 4 16 16" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />}</svg>{newOrderCount > 0 && <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-400 px-1 text-[9px] font-black text-[#F7F3E8]">{newOrderCount}</span>}</span><span className="hidden text-xs font-semibold sm:inline">Sound {soundEnabled ? "On" : "Off"}</span></button><span className="rounded-full border border-emerald-400/25 bg-emerald-400/10 px-4 py-2 text-sm font-bold text-emerald-800">● Live · refreshes every 5 sec</span></div>} />
    {error && <p role="alert" className="my-4 rounded-xl bg-red-500/10 p-4 text-sm text-red-800">{error}</p>}
    <div className="mb-5 flex flex-wrap gap-2">{stations.map((station) => <div key={station.name} className="rounded-xl border border-[#596333]/30 bg-[#FCFAF2] px-4 py-3 text-sm"><span className="mr-2 inline-block h-2 w-2 rounded-full bg-emerald-300" />{station.name}<span className="ml-2 text-xs text-[#6E6B58]">{stationItems(station).length} items</span></div>)}</div>
    {orders.length === 0 ? <div className="rounded-3xl border border-[#596333]/25 bg-[#FCFAF2] py-20 text-center"><p className="text-3xl">✓</p><h2 className="mt-3 text-xl font-black">No approved orders yet</h2><p className="mt-1 text-sm text-[#6E6B58]">Orders appear here after an administrator or waiter reviews and sends them to the kitchen.</p></div> : <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{orders.map((order) => { const lines = items.filter((i) => i.order_id === order.id); const next = order.status === "Preparing" ? "Mark ready" : "Complete order"; return <article key={order.id} className={`rounded-3xl border p-5 shadow-lg ${order.status === "Ready" ? "border-emerald-300/40 bg-emerald-400/[.07]" : "border-[#596333]/30 bg-[#FCFAF2]"}`}><header className="flex items-start justify-between gap-2"><div><p className="text-xs uppercase tracking-[.18em] text-[#6E6B58]">{tables[order.restaurant_table_id || 0] ? `Table ${tables[order.restaurant_table_id || 0]}` : "Takeaway / counter"}</p><h2 className="mt-1 text-xl font-black">{order.order_number}</h2></div><div className="text-right"><span className="rounded-full bg-[#596333]/35 px-3 py-1 text-xs font-bold">{order.status}</span><p className="mt-2 font-mono text-lg font-black text-emerald-800">{elapsed(order.created_at)}</p></div></header><ul className="my-5 space-y-2 border-y border-white/10 py-4">{lines.map((line, i) => <li key={`${line.order_id}-${i}`} className="flex items-center gap-3"><div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#F7F3E8]">{images[line.menu_item_id || 0] ? <img src={images[line.menu_item_id || 0]} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-xl">🍽️</div>}</div><div className="min-w-0 flex-1"><p className="font-bold">{line.quantity}× {line.item_name}</p><p className="mt-0.5 text-xs text-[#6E6B58]">{categories[line.menu_item_id || 0] || "Kitchen"}</p></div></li>)}</ul><div className="mb-4 h-2 overflow-hidden rounded-full bg-black/20"><div className={`h-full rounded-full transition-all ${order.status === "Preparing" ? "w-2/3 bg-sky-300" : "w-full bg-emerald-300"}`} /></div><button disabled={busy === order.id} onClick={() => void advance(order)} className="w-full rounded-2xl bg-[#748044] px-4 py-3 font-extrabold disabled:opacity-50">{busy === order.id ? "Updating…" : next}</button></article>; })}</div>}
  </div></main>;
}
