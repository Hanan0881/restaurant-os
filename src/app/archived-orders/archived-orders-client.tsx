"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import PageHeading from "@/components/page-heading";

type ArchiveOrder = {
  archive_id: string;
  restaurant_id: string;
  order_id: number;
  order_number: string;
  order_date: string;
  status: string;
  total_amount: number | string;
  order_snapshot: Record<string, unknown>;
  order_items_snapshot: Record<string, unknown>[];
  restored_at: string | null;
  restored_by_name?: string | null;
};
type ArchiveRun = {
  id: string;
  restaurant_id: string;
  period_start: string;
  period_end: string;
  status: string;
  order_count: number;
  order_item_count: number;
  zip_bytes: number;
  zip_sha256: string | null;
  storage_path: string;
  created_at: string;
  verified_at: string | null;
  completed_at: string | null;
  failure_message: string | null;
};
type DryRun = { cutoff: string; totalEligible: number; nextOffset: number | null; rows: Record<string, unknown>[] };
type ArchiveEvent = { id: number; archive_id: string | null; restaurant_id: string; action: string; details: Record<string, unknown>; actor_name: string; created_at: string };
type ArchiveResponse = { orders: ArchiveOrder[]; orderCount: number; runs: ArchiveRun[]; events: ArchiveEvent[]; restaurants: { id: string; name: string }[] };

const supabase = createClient();
const dateLabel = (value: string) => new Date(value).toLocaleString();
const money = (value: number | string) => `Rs. ${Number(value || 0).toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;

export default function ArchivedOrdersClient() {
  const [data, setData] = useState<ArchiveResponse>({ orders: [], orderCount: 0, runs: [], events: [], restaurants: [] });
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [restaurantId, setRestaurantId] = useState("");
  const [yearFilter, setYearFilter] = useState("");
  const [monthFilter, setMonthFilter] = useState("");
  const [availableYears, setAvailableYears] = useState<number[]>([]);
  const [offset, setOffset] = useState(0);
  const [dryRun, setDryRun] = useState<DryRun | null>(null);
  const [dryRows, setDryRows] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const request = useCallback(async (path: string, init?: RequestInit) => {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session?.access_token;
    if (!token) throw new Error("Your sign-in session expired. Sign in again.");
    const response = await fetch(path, {
      ...init,
      headers: { ...(init?.headers || {}), Authorization: `Bearer ${token}`, ...(init?.body ? { "Content-Type": "application/json" } : {}) },
      cache: "no-store",
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "The archive request failed.");
    return body;
  }, []);

  const loadArchives = useCallback(async (nextOffset = 0) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ offset: String(nextOffset), limit: "50" });
      if (query.trim()) params.set("q", query.trim());
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      if (restaurantId) params.set("restaurantId", restaurantId);
      if (yearFilter) params.set("year", yearFilter);
      if (monthFilter) params.set("month", monthFilter);
      const response = await request(`/api/archives?${params.toString()}`) as ArchiveResponse;
      setData(response);
      setAvailableYears((years) => [...new Set([...years, ...response.runs.map((run) => Number(run.period_start.slice(0, 4)))])].sort((a, b) => b - a));
      setOffset(nextOffset);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load archives.");
    } finally {
      setLoading(false);
    }
  }, [from, monthFilter, query, request, restaurantId, to, yearFilter]);

  useEffect(() => {
    let active = true;
    void request("/api/archives?offset=0&limit=50").then((response: ArchiveResponse) => {
      if (active) {
        setData(response);
        setAvailableYears([...new Set(response.runs.map((run) => Number(run.period_start.slice(0, 4))))].sort((a, b) => b - a));
      }
    }).catch((loadError: unknown) => {
      if (active) setError(loadError instanceof Error ? loadError.message : "Could not load archives.");
    });
    return () => { active = false; };
  }, [request]);

  async function createDryRun() {
    setBusy(true); setError(""); setNotice(""); setDryRun(null); setDryRows([]);
    try {
      const params = new URLSearchParams({ offset: "0" });
      if (restaurantId) params.set("restaurantId", restaurantId);
      const report = await request(`/api/archives/dry-run?${params.toString()}`) as DryRun;
      setDryRun(report); setDryRows(report.rows);
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : "Could not prepare the dry run.");
    } finally { setBusy(false); }
  }

  async function loadNextDryRunPage() {
    if (!dryRun?.nextOffset) return;
    setBusy(true); setError("");
    try {
      const params = new URLSearchParams({ offset: String(dryRun.nextOffset) });
      if (restaurantId) params.set("restaurantId", restaurantId);
      const report = await request(`/api/archives/dry-run?${params.toString()}`) as DryRun;
      setDryRows((current) => [...current, ...report.rows]); setDryRun(report);
    } catch (runError) { setError(runError instanceof Error ? runError.message : "Could not load the next dry-run page."); }
    finally { setBusy(false); }
  }

  async function runArchiveBatch() {
    if (!dryRun || dryRun.nextOffset !== null || dryRun.totalEligible === 0) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await request("/api/archives/run", {
        method: "POST", body: JSON.stringify(restaurantId ? { restaurantId } : {}),
      });
      setNotice(result.message || `Archived ${result.archived} order(s) after ZIP verification.`);
      setDryRun(null); setDryRows([]); await loadArchives(0);
    } catch (runError) { setError(runError instanceof Error ? runError.message : "The archive run failed."); }
    finally { setBusy(false); }
  }

  async function downloadArchive(archiveId: string) {
    setBusy(true); setError("");
    try {
      const result = await request(`/api/archives/${archiveId}/download`);
      window.location.assign(result.url);
    } catch (downloadError) { setError(downloadError instanceof Error ? downloadError.message : "Could not download the archive."); }
    finally { setBusy(false); }
  }

  async function restoreOrder(order: ArchiveOrder) {
    if (!window.confirm(`Restore order ${order.order_number} with its original ID and payment status? It will not charge or deduct inventory again.`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await request(`/api/archives/orders/${order.order_id}/restore`, { method: "POST" });
      setNotice(`Order ${result.orderNumber} was restored.`);
      await loadArchives(offset);
    } catch (restoreError) { setError(restoreError instanceof Error ? restoreError.message : "Could not restore the order."); }
    finally { setBusy(false); }
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 p-4 sm:p-6 lg:p-8">
      <PageHeading title="Archived Orders" subtitle="Search older orders, review archive history, and restore an order without replaying its original side effects." />
      <section className="ros-glass-card rounded-2xl border border-white/70 p-4 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">60-day archive dry run</h2>
            <p className="mt-1 text-sm text-[#240c16]/65">Read-only report. Only Completed or Cancelled orders before the rolling cutoff qualify.</p>
          </div>
          <button type="button" disabled={busy} onClick={() => void createDryRun()} className="rounded-xl bg-[#9f1d48] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
            {busy ? "Working…" : "Build dry-run report"}
          </button>
        </div>
        {dryRun && <div className="mt-4 rounded-xl border border-[#9f1d48]/20 bg-white/50 p-4">
          <p className="font-semibold">{dryRun.totalEligible.toLocaleString()} eligible order(s) · cutoff {dateLabel(dryRun.cutoff)}</p>
          <p className="mt-1 text-xs text-[#240c16]/60">Reviewed {dryRows.length.toLocaleString()} of {dryRun.totalEligible.toLocaleString()} candidate records.</p>
          {dryRows.length > 0 && <div className="mt-3 max-h-64 overflow-auto rounded-lg border border-white/80">
            <table className="w-full min-w-[650px] text-left text-xs"><thead className="sticky top-0 bg-white/90"><tr><th className="p-2">Restaurant</th><th className="p-2">Order</th><th className="p-2">Date</th><th className="p-2">Status</th><th className="p-2">Amount</th></tr></thead>
              <tbody>{dryRows.map((row) => <tr key={`${row.restaurant_id}-${row.id}`} className="border-t border-white/60"><td className="p-2">{String(row.restaurant_name || row.restaurant_id)}</td><td className="p-2">{String(row.order_number)}</td><td className="p-2">{dateLabel(String(row.created_at))}</td><td className="p-2">{String(row.status)}</td><td className="p-2">{money(row.total_amount as number | string)}</td></tr>)}</tbody></table>
          </div>}
          <div className="mt-3 flex flex-wrap gap-2">
            {dryRun.nextOffset !== null && <button type="button" disabled={busy} onClick={() => void loadNextDryRunPage()} className="rounded-lg border border-[#9f1d48]/30 px-3 py-2 text-xs font-semibold">Load next 500 candidates</button>}
            {dryRun.nextOffset === null && dryRun.totalEligible > 0 && <button type="button" disabled={busy} onClick={() => void runArchiveBatch()} className="rounded-lg bg-[#9f1d48] px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Run one verified archive batch</button>}
          </div>
          {dryRun.nextOffset === null && dryRun.totalEligible > 0 && <p className="mt-2 text-[11px] text-[#240c16]/60">The run endpoint is disabled until both archive approval settings are explicitly configured.</p>}
        </div>}
      </section>

      {error && <p role="alert" className="rounded-xl border border-red-300 bg-red-50/80 p-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-300 bg-emerald-50/80 p-3 text-sm text-emerald-900">{notice}</p>}

      <section className="ros-glass-card rounded-2xl border border-white/70 p-4 sm:p-6">
        <h2 className="text-lg font-bold">Search archived orders</h2>
        <form onSubmit={(event) => { event.preventDefault(); void loadArchives(0); }} className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-7">
          <input aria-label="Order number" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Order number" className="rounded-xl border border-white/80 bg-white/70 px-3 py-2.5 text-sm" />
          <input aria-label="From date" type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="rounded-xl border border-white/80 bg-white/70 px-3 py-2.5 text-sm" />
          <input aria-label="To date" type="date" value={to} onChange={(event) => setTo(event.target.value)} className="rounded-xl border border-white/80 bg-white/70 px-3 py-2.5 text-sm" />
          <select aria-label="Year" value={yearFilter} onChange={(event) => setYearFilter(event.target.value)} className="rounded-xl border border-white/80 bg-white/70 px-3 py-2.5 text-sm"><option value="">All years</option>{[...new Set([new Date().getFullYear(), ...availableYears])].sort((a, b) => b - a).map((year) => <option key={year} value={year}>{year}</option>)}</select>
          <select aria-label="Month" value={monthFilter} onChange={(event) => setMonthFilter(event.target.value)} className="rounded-xl border border-white/80 bg-white/70 px-3 py-2.5 text-sm"><option value="">All months</option>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{new Date(2000, index, 1).toLocaleDateString("en", { month: "long" })}</option>)}</select>
          {data.restaurants.length > 0 && <select aria-label="Restaurant" value={restaurantId} onChange={(event) => setRestaurantId(event.target.value)} className="rounded-xl border border-white/80 bg-white/70 px-3 py-2.5 text-sm"><option value="">All restaurants</option>{data.restaurants.map((restaurant) => <option key={restaurant.id} value={restaurant.id}>{restaurant.name}</option>)}</select>}
          <button type="submit" className="rounded-xl bg-[#9f1d48] px-4 py-2.5 text-sm font-bold text-white">Search</button>
        </form>
        <p className="mt-3 text-xs text-[#240c16]/60">{loading ? "Loading archive records…" : `${data.orderCount.toLocaleString()} matching archived order(s)`}</p>
        <div className="mt-3 space-y-3">
          {data.orders.map((order) => <article key={`${order.restaurant_id}-${order.order_id}`} className="rounded-xl border border-white/70 bg-white/45 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><p className="font-bold">Order {order.order_number} <span className="ml-2 rounded-full bg-white/65 px-2 py-1 text-[10px] font-semibold">{order.status}</span></p>
                <p className="mt-1 text-xs text-[#240c16]/65">{dateLabel(order.order_date)} · {String(order.order_snapshot.order_type || "Order")} · {money(order.total_amount)}</p>
                <p className="mt-1 text-xs text-[#240c16]/65">Payment: {String(order.order_snapshot.payment_status || "Unknown")} · {String(order.order_snapshot.payment_method || "Not recorded")}</p></div>
              {!order.restored_at && <button type="button" disabled={busy} onClick={() => void restoreOrder(order)} className="rounded-lg border border-[#9f1d48]/30 px-3 py-2 text-xs font-bold">Restore</button>}
            </div>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-xs">{order.order_items_snapshot.map((item, index) => <li key={`${String(item.id || index)}`}>{String(item.item_name)} × {String(item.quantity)} · {money(item.total_price as number | string)}</li>)}</ul>
            {order.restored_at && <p className="mt-2 text-xs font-semibold text-emerald-800">Restored by {order.restored_by_name || "restaurant user"} · {dateLabel(order.restored_at)}</p>}
          </article>)}
          {!loading && data.orders.length === 0 && <p className="rounded-xl bg-white/40 p-5 text-center text-sm text-[#240c16]/60">No archived orders match these filters.</p>}
        </div>
        {data.orderCount > offset + 50 && <button type="button" disabled={loading} onClick={() => void loadArchives(offset + 50)} className="mt-3 rounded-lg border border-[#9f1d48]/30 px-3 py-2 text-xs font-semibold">Load more orders</button>}
      </section>

      <section className="ros-glass-card rounded-2xl border border-white/70 p-4 sm:p-6">
        <h2 className="text-lg font-bold">Archive history</h2>
        <div className="mt-3 space-y-2">
          {data.runs.map((run) => <article key={run.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/70 bg-white/45 p-3 text-sm">
            <div><p className="font-semibold">{data.restaurants.find((restaurant) => restaurant.id === run.restaurant_id)?.name || "Restaurant"} · {run.period_start} · {run.status}</p><p className="mt-1 text-xs text-[#240c16]/60">{run.order_count} orders · {run.order_item_count} items · {run.zip_bytes.toLocaleString()} bytes · {run.storage_path}</p>
              <p className="mt-1 text-[10px] text-[#240c16]/55">Created {dateLabel(run.created_at)} · Verified {run.verified_at ? dateLabel(run.verified_at) : "not verified"} · Source deletion {run.completed_at ? dateLabel(run.completed_at) : "not completed"}</p>
              {run.failure_message && <p className="mt-1 text-xs text-red-800">{run.failure_message}</p>}
              {run.zip_sha256 && <p className="mt-1 break-all text-[10px] text-[#240c16]/55">SHA-256 {run.zip_sha256}</p>}</div>
            {run.status === "complete" && <button type="button" disabled={busy} onClick={() => void downloadArchive(run.id)} className="rounded-lg bg-[#9f1d48] px-3 py-2 text-xs font-bold text-white">Download ZIP</button>}
          </article>)}
          {data.runs.length === 0 && <p className="text-sm text-[#240c16]/60">No archive runs yet.</p>}
        </div>
        <h3 className="mt-5 text-sm font-bold">Restore and job events</h3>
        <div className="mt-2 space-y-2">
          {data.events.map((event) => <p key={event.id} className="rounded-lg bg-white/40 p-2 text-xs">
            {data.restaurants.find((restaurant) => restaurant.id === event.restaurant_id)?.name || "Restaurant"} · <span className="font-semibold">{event.action.replaceAll("_", " ")}</span> · {event.actor_name} · {dateLabel(event.created_at)}
            {typeof event.details.message === "string" && <span className="ml-1 text-red-800">· {event.details.message}</span>}
          </p>)}
          {data.events.length === 0 && <p className="text-xs text-[#240c16]/60">No archive events yet.</p>}
        </div>
      </section>
    </div>
  );
}
