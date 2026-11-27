"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { createClient } from "@/lib/supabase-browser";
import PageHeading from "@/components/page-heading";
import { useAppRole } from "@/components/app-role-context";

type TableStatus = "Available" | "Occupied" | "Reserved";
type RestaurantTable = { id: number; table_number: string; capacity: number; status: TableStatus; location: string | null; notes: string | null; qr_token: string };
type GuestRequest = { id: number; restaurant_table_id: number; request_type: string; status: string; created_at: string };
const supabase = createClient();
const statusStyle: Record<string, string> = { Available: "border-emerald-300/35 bg-emerald-400/10 text-emerald-800", Occupied: "border-rose-300/35 bg-rose-400/10 text-rose-800", Reserved: "border-amber-300/35 bg-amber-400/10 text-amber-800" };

export default function TablesPage() {
  const role = useAppRole();
  const isAdmin = role === "admin";
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [requests, setRequests] = useState<GuestRequest[]>([]);
  const [filter, setFilter] = useState("All");
  const [selected, setSelected] = useState<RestaurantTable | null>(null);
  const [pendingDeleteTable, setPendingDeleteTable] = useState<RestaurantTable | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [number, setNumber] = useState("");
  const [capacity, setCapacity] = useState("4");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [newRequestCount, setNewRequestCount] = useState(0);
  const [requestSoundEnabled, setRequestSoundEnabled] = useState(false);
  const knownRequestIdsRef = useRef<Set<number> | null>(null);
  const requestAudioContextRef = useRef<AudioContext | null>(null);
  const requestSoundEnabledRef = useRef(false);

  useEffect(() => {
    const enabled = window.localStorage.getItem("restaurant-tables-request-sound") === "on";
    requestSoundEnabledRef.current = enabled;
    setRequestSoundEnabled(enabled);
  }, []);

  function playRequestBell(context: AudioContext) {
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

  async function toggleRequestSound() {
    if (requestSoundEnabledRef.current) {
      requestSoundEnabledRef.current = false;
      setRequestSoundEnabled(false);
      window.localStorage.setItem("restaurant-tables-request-sound", "off");
      return;
    }

    const AudioContextClass = window.AudioContext;
    const context = requestAudioContextRef.current ?? new AudioContextClass();
    requestAudioContextRef.current = context;
    await context.resume();
    requestSoundEnabledRef.current = true;
    setRequestSoundEnabled(true);
    window.localStorage.setItem("restaurant-tables-request-sound", "on");
    playRequestBell(context);
  }

  const refresh = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    const [tableResult, requestResult] = await Promise.all([
      supabase.from("restaurant_tables").select("id, table_number, capacity, status, location, notes, qr_token").order("table_number"),
      supabase.from("guest_requests").select("id, restaurant_table_id, request_type, status, created_at").neq("status", "Done").order("created_at", { ascending: false }),
    ]);
    if (tableResult.error) setError(tableResult.error.message);
    else setTables((tableResult.data || []) as RestaurantTable[]);
    if (requestResult.error) { if (!requestResult.error.message.includes("guest_requests")) setError(requestResult.error.message); }
    else {
      const nextRequests = (requestResult.data || []) as GuestRequest[];
      const knownIds = knownRequestIdsRef.current;
      if (knownIds) {
        const incoming = nextRequests.filter((request) => !knownIds.has(request.id));
        if (incoming.length) {
          setNewRequestCount((count) => count + incoming.length);
          const context = requestAudioContextRef.current;
          if (requestSoundEnabledRef.current && context) playRequestBell(context);
        }
      }
      knownRequestIdsRef.current = new Set(nextRequests.map((request) => request.id));
      setRequests(nextRequests);
    }
    setLoading(false);
  }, []);

  useEffect(() => { void refresh(true); const timer = window.setInterval(() => void refresh(), 6000); return () => window.clearInterval(timer); }, [refresh]);

  async function setStatus(table: RestaurantTable, status: TableStatus) {
    setSaving(true); setError("");
    const { error: updateError } = await supabase.from("restaurant_tables").update({ status, updated_at: new Date().toISOString() }).eq("id", table.id);
    if (updateError) setError(updateError.message); else { setSelected(null); await refresh(); }
    setSaving(false);
  }

  async function addTable(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (saving) return;
    const tableNumber = number.trim(); const seats = Number(capacity);
    if (!tableNumber || !Number.isInteger(seats) || seats < 1) { setError("Enter a table name and a seat count of at least 1."); return; }
    setSaving(true); setError("");
    const { error: insertError } = await supabase.from("restaurant_tables").insert({ table_number: tableNumber, capacity: seats, status: "Available" });
    if (insertError) setError(insertError.message); else { setShowAdd(false); setNumber(""); setCapacity("4"); await refresh(); }
    setSaving(false);
  }

  async function resolveRequest(request: GuestRequest, status: "Assigned" | "Done") {
    const { error: updateError } = await supabase.from("guest_requests").update({ status, handled_at: status === "Done" ? new Date().toISOString() : null }).eq("id", request.id);
    if (updateError) setError(updateError.message); else await refresh();
  }

  async function deleteTable(table: RestaurantTable) {
    setSaving(true);
    setError("");

    const [ordersResult, requestsResult] = await Promise.all([
      supabase.from("orders").select("id", { count: "exact", head: true }).eq("restaurant_table_id", table.id),
      supabase.from("guest_requests").select("id", { count: "exact", head: true }).eq("restaurant_table_id", table.id),
    ]);

    if (ordersResult.error || requestsResult.error) {
      setError(ordersResult.error?.message || requestsResult.error?.message || "Could not check whether this table has history.");
      setSaving(false);
      return;
    }

    if ((ordersResult.count || 0) > 0 || (requestsResult.count || 0) > 0) {
      setError("This table has linked orders or guest requests, so it can’t be deleted without losing its table history.");
      setSaving(false);
      setPendingDeleteTable(null);
      setSelected(null);
      return;
    }

    const { error: deleteError } = await supabase
      .from("restaurant_tables")
      .delete()
      .eq("id", table.id);

    if (deleteError) {
      setError(deleteError.message);
    } else {
      setPendingDeleteTable(null);
      setSelected(null);
      await refresh();
    }
    setSaving(false);
  }

  async function downloadQr(table: RestaurantTable) {
    setError("");
    setNotice("");
    try {
      const tableHeading = /^table\b/i.test(table.table_number.trim())
        ? table.table_number.trim()
        : `Table ${table.table_number.trim()}`;
      const url = `${window.location.origin}/guest/${table.qr_token}`;
      const qrDataUrl = await QRCode.toDataURL(url, { width: 500, margin: 2, color: { dark: "#28291F", light: "#ffffff" } });
      const qrImage = new Image();
      qrImage.src = qrDataUrl;
      await qrImage.decode();

      const canvas = document.createElement("canvas");
      canvas.width = 720;
      canvas.height = 820;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Could not prepare the QR image for download.");
      context.fillStyle = "#F7F3E8";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = "#FCFAF2";
      context.fillRect(40, 40, 640, 740);
      context.textAlign = "center";
      context.fillStyle = "#596333";
      context.font = "bold 20px Arial, sans-serif";
      context.fillText("RESTAURANT OS", 360, 115);
      context.fillStyle = "#28291F";
      context.font = "bold 46px Arial, sans-serif";
      context.fillText(tableHeading, 360, 190, 590);
      context.drawImage(qrImage, 110, 235, 500, 500);
      context.fillStyle = "#514F42";
      context.font = "18px Arial, sans-serif";
      context.fillText("Scan to view the menu and order", 360, 765, 590);

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((result) => result ? resolve(result) : reject(new Error("Could not create the QR image.")), "image/png");
      });
      const imageUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = imageUrl;
      link.download = `${tableHeading.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-qr.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(imageUrl), 1000);
      setNotice(`${tableHeading} QR image downloaded.`);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : "Could not download the table QR image.");
    }
  }

  const activeRequests = requests.filter((r) => r.status !== "Done");
  const filtered = tables.filter((t) => filter === "All" || t.status === filter);
  const counts = { Available: tables.filter((t) => t.status === "Available").length, Occupied: tables.filter((t) => t.status === "Occupied").length, Reserved: tables.filter((t) => t.status === "Reserved").length };
  const requestLabel = (kind: string) => ({ waiter: "Call waiter", water: "Water", napkins: "Napkins", bill: "Bill" }[kind] || kind);

  return <main className="min-h-screen bg-[#F7F3E8] p-4 text-[#28291F] sm:p-6 lg:p-8"><div className="mx-auto max-w-7xl">
    <PageHeading title="Floor & Tables" subtitle="Live table map, QR menus, and guest requests." action={isAdmin ? <button onClick={() => setShowAdd((v) => !v)} className="rounded-xl bg-[#748044] px-4 py-3 text-sm font-bold">+ Add Table</button> : undefined} />
    {error && <p role="alert" className="my-4 rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="my-4 rounded-xl border border-emerald-400/30 bg-emerald-100 p-3 text-sm text-emerald-900">{notice}</p>}
    {showAdd && isAdmin && <form onSubmit={addTable} className="mb-5 grid gap-3 rounded-2xl border border-[#596333]/30 bg-[#FCFAF2] p-4 sm:grid-cols-[1fr_160px_auto_auto] sm:items-end"><label className="text-sm text-[#6E6B58]">Table name<input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Table 10" className="mt-2 w-full rounded-xl border border-white/10 bg-[#F7F3E8] p-3 text-white" /></label><label className="text-sm text-[#6E6B58]">Seats<input type="number" min="1" value={capacity} onChange={(e) => setCapacity(e.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-[#F7F3E8] p-3 text-white" /></label><button disabled={saving} className="rounded-xl bg-[#748044] p-3 font-bold">{saving ? "Saving…" : "Save table"}</button><button type="button" onClick={() => setShowAdd(false)} className="rounded-xl bg-white/10 p-3">Cancel</button></form>}
    <div className="grid gap-3 sm:grid-cols-3">{Object.entries(counts).map(([label, value]) => <div key={label} className={`rounded-2xl border p-4 ${statusStyle[label]}`}><p className="text-sm opacity-80">{label} tables</p><p className="mt-1 text-3xl font-black">{value}</p></div>)}</div>
    <div className="mt-6 grid gap-5 xl:grid-cols-[1.4fr_.8fr]">
      <section className="rounded-3xl border border-[#596333]/25 bg-[#EEE8D8] p-4 sm:p-6"><div className="mb-5 flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[.2em] text-[#6E6B58]">Live · auto refresh</p><h2 className="mt-1 text-xl font-black">Floor map</h2></div><div className="flex flex-wrap gap-2">{[["Available", "bg-emerald-300"], ["Occupied", "bg-rose-300"], ["Reserved", "bg-amber-300"], ["Needs help", "bg-[#ACAD78]"]].map(([label, dot]) => <span key={label} className="flex items-center gap-1.5 rounded-full bg-[#F7F3E8] px-2.5 py-1.5 text-[10px] text-[#6E6B58]"><i className={`h-2 w-2 rounded-full ${dot}`} />{label}</span>)}</div></div>
        {loading ? <p className="py-16 text-center text-[#6E6B58]">Loading floor…</p> : tables.length === 0 ? <p className="py-16 text-center text-[#6E6B58]">No tables yet. Add your first table to start.</p> : <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{tables.map((table) => { const help = activeRequests.filter((r) => r.restaurant_table_id === table.id); const state = help.length ? "Help" : table.status; const palette = state === "Help" ? "border-[#ACAD78] bg-[#596333]/40 text-white shadow-[0_0_24px_#74804455]" : statusStyle[state]; return <article key={table.id} className={`relative min-h-36 rounded-3xl border p-4 transition hover:-translate-y-1 ${palette}`}><button type="button" onClick={() => setSelected(table)} className="absolute inset-0 rounded-3xl" aria-label={`Manage ${table.table_number}`} /><span className={`pointer-events-none absolute right-3 top-3 text-[10px] opacity-75 ${isAdmin ? "mr-8" : ""}`}>{table.capacity} seats</span><span className="pointer-events-none relative mt-3 block text-2xl font-black">{table.table_number}</span><span className="pointer-events-none relative mt-2 block text-xs font-bold">{help.length ? `${help.length} guest request${help.length > 1 ? "s" : ""}` : state}</span>{table.location && <span className="pointer-events-none relative mt-1 block truncate text-[10px] opacity-70">{table.location}</span>}{isAdmin && <button type="button" onClick={() => setPendingDeleteTable(table)} aria-label={`Delete ${table.table_number}`} title="Delete table" className="absolute right-2 top-2 z-10 flex h-6 w-6 items-center justify-center rounded-full border border-red-700/25 bg-[#FCFAF2]/90 text-sm font-bold leading-none text-red-800 shadow-sm hover:bg-red-100">×</button>}</article>; })}</div>}
      </section>
      <section className="rounded-3xl border border-[#596333]/25 bg-[#EEE8D8] p-4 sm:p-6"><div className="mb-4 flex items-center justify-between"><div><p className="text-xs font-bold uppercase tracking-[.2em] text-[#6E6B58]">Guest support</p><h2 className="mt-1 text-xl font-black">Help requests</h2></div><div className="flex items-center gap-2"><button type="button" onClick={() => void toggleRequestSound()} aria-pressed={requestSoundEnabled} aria-label={requestSoundEnabled ? "Turn guest request sound off" : "Turn guest request sound on"} title={requestSoundEnabled ? "Guest request sound on · click to turn off" : "Guest request sound off · click to turn on"} className={`relative flex h-10 w-10 items-center justify-center rounded-full border transition ${requestSoundEnabled ? "border-emerald-300/50 bg-emerald-400/15 text-emerald-800" : "border-white/10 bg-[#F7F3E8] text-[#6E6B58]"}`}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={`h-5 w-5 ${requestSoundEnabled ? "bell-ring" : ""}`}><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />{!requestSoundEnabled && <path d="m4 4 16 16" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />}</svg>{newRequestCount > 0 && <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-400 px-1 text-[10px] font-black text-[#F7F3E8]">{newRequestCount}</span>}</button><span className="rounded-full bg-[#748044]/30 px-3 py-1.5 text-sm font-black">{activeRequests.length}</span></div></div>{activeRequests.length === 0 ? <div className="rounded-2xl bg-[#F7F3E8] p-8 text-center text-sm text-[#6E6B58]">No open requests</div> : <div className="space-y-3">{activeRequests.map((request) => <article key={request.id} className="rounded-2xl border border-[#596333]/25 bg-[#F7F3E8] p-4"><div className="flex items-start justify-between gap-2"><div><p className="text-xs uppercase tracking-widest text-[#6E6B58]">{tables.find((t) => t.id === request.restaurant_table_id)?.table_number || "Table"}</p><p className="mt-1 font-extrabold">{requestLabel(request.request_type)}</p><p className="mt-1 text-xs text-[#6A695A]">{new Date(request.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {request.status}</p></div><div className="flex gap-2">{request.status === "Open" && <button onClick={() => void resolveRequest(request, "Assigned")} className="rounded-lg bg-amber-300/10 px-3 py-2 text-xs font-bold text-amber-800">Take</button>}<button onClick={() => void resolveRequest(request, "Done")} className="rounded-lg bg-emerald-300/10 px-3 py-2 text-xs font-bold text-emerald-800">Done</button></div></div></article>)}</div>}</section>
    </div>
        {isAdmin && <section className="mt-6 rounded-3xl border border-[#596333]/25 bg-[#EEE8D8] p-4 sm:p-6"><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[.2em] text-[#6E6B58]">Table setup</p><h2 className="mt-1 text-xl font-black">QR menu cards</h2></div><div className="flex flex-wrap gap-2">{["All", "Available", "Occupied", "Reserved"].map((s) => <button key={s} onClick={() => setFilter(s)} className={`rounded-full px-3 py-2 text-xs font-bold ${filter === s ? "bg-[#748044]" : "bg-[#F7F3E8] text-[#6E6B58]"}`}>{s}</button>)}</div></div>{filtered.length === 0 ? <p className="py-10 text-center text-sm text-[#6E6B58]">No tables in this group.</p> : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{filtered.map((table) => <article key={table.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/5 bg-[#F7F3E8] p-4"><div><p className="font-extrabold">{table.table_number}</p><p className="text-xs text-[#6A695A]">{table.capacity} seats · {table.status}</p></div><div className="flex flex-wrap gap-2"><Link href={`/guest/${table.qr_token}?preview=1`} target="_blank" rel="noreferrer" className="rounded-xl bg-[#748044] px-3 py-2 text-xs font-bold text-white">Preview menu</Link><button onClick={() => void downloadQr(table)} className="rounded-xl border border-[#748044]/45 px-3 py-2 text-xs font-bold text-[#6C7541]">Download QR</button><button onClick={() => setSelected(table)} className="rounded-xl bg-white/10 px-3 py-2 text-xs font-bold">Manage</button></div></article>)}</div>}</section>}
    {selected && isAdmin && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"><section className="w-full max-w-sm rounded-3xl border border-[#596333]/40 bg-[#FCFAF2] p-6"><p className="text-xs uppercase tracking-widest text-[#6E6B58]">Manage table</p><h2 className="mt-1 text-2xl font-black">{selected.table_number}</h2><div className="mt-5 grid gap-2">{(["Available", "Occupied", "Reserved"] as TableStatus[]).map((s) => <button key={s} disabled={saving} onClick={() => void setStatus(selected, s)} className={`rounded-xl border p-3 text-left font-bold ${statusStyle[s]}`}>Set {s}</button>)}<button disabled={saving} onClick={() => { setPendingDeleteTable(selected); setSelected(null); }} className="mt-2 rounded-xl border border-red-500/30 p-3 text-left font-bold text-red-700 hover:bg-red-500/10">Delete table</button><button onClick={() => setSelected(null)} className="rounded-xl bg-white/10 p-3">Close</button></div></section></div>}
    {pendingDeleteTable && <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"><section role="dialog" aria-modal="true" aria-labelledby="delete-table-title" className="w-full max-w-sm rounded-3xl border border-[#596333]/40 bg-[#FCFAF2] p-6"><p className="text-xs font-bold uppercase tracking-widest text-[#6E6B58]">Remove table</p><h2 id="delete-table-title" className="mt-2 text-xl font-black">Delete {pendingDeleteTable.table_number}?</h2><p className="mt-2 text-sm text-[#6E6B58]">A table can be deleted only when it has no linked orders or guest requests.</p><div className="mt-6 flex justify-end gap-3"><button type="button" disabled={saving} onClick={() => setPendingDeleteTable(null)} className="rounded-xl border border-[#596333]/30 px-4 py-2.5 text-sm font-semibold">Keep table</button><button type="button" disabled={saving} onClick={() => void deleteTable(pendingDeleteTable)} className="rounded-xl bg-red-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{saving ? "Checking…" : "Delete table"}</button></div></section></div>}
  </div></main>;
}
