"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import { historyStart } from "@/lib/waiter-assignment-draft";

type Table = { id: number; table_number: string };
type Waiter = { user_id: string; display_name: string | null; email: string };
type Assignment = { id: string; table_id: number; waiter_id: string };
type HistoryRow = {
  id: string; action: "assigned" | "removed"; waiter_id: string | null; waiter_name_snapshot: string | null;
  table_id: number | null; table_number_snapshot: string | null; actor_name_snapshot: string | null;
  removal_reason: string | null; occurred_at: string;
};
type FilterParams = { p_action?: string; p_waiter_id?: string; p_table_id?: number; p_from?: string; p_to?: string };
type PendingDelete = { params: Record<string, unknown>; count: number; label: string };

const supabase = createClient();

function errText(e: unknown) {
  const text = typeof e === "object" && e !== null && "message" in e ? String((e as { message: unknown }).message) : "Something went wrong.";
  if (text.includes("wta_active_unique")) return "This waiter is already assigned to one of the selected tables.";
  return text;
}

export default function WaiterAssignments({ tables }: { tables: Table[] }) {
  const [waiters, setWaiters] = useState<Waiter[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [tab, setTab] = useState<"assignments" | "history">("assignments");
  const [waiterId, setWaiterId] = useState("");
  const [selected, setSelected] = useState<number[]>([]);
  const [search, setSearch] = useState("");
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [period, setPeriod] = useState("30");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [action, setAction] = useState("");
  const [filterWaiter, setFilterWaiter] = useState("");
  const [filterTable, setFilterTable] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [pending, setPending] = useState<PendingDelete | null>(null);

  const name = (w: Waiter) => w.display_name || w.email;
  const button = "rounded-xl border border-[#596333]/30 px-3 py-2 text-sm font-bold disabled:opacity-50";
  const field = "min-w-0 rounded-xl border border-[#596333]/30 bg-[#FCFAF2] px-3 py-2 text-sm text-[#28291F]";

  const loadAssignments = useCallback(async () => {
    const result = await supabase.from("waiter_table_assignments").select("id, table_id, waiter_id").is("removed_at", null);
    if (result.error) { setError(errText(result.error)); return; }
    setAssignments((result.data || []) as Assignment[]);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true); setError("");
    const waiterResult = await supabase.from("staff_members").select("user_id, display_name, email").eq("role", "waiter").order("display_name");
    if (waiterResult.error) setError(errText(waiterResult.error));
    else setWaiters((waiterResult.data || []) as Waiter[]);
    await loadAssignments();
    setLoading(false);
  }, [loadAssignments]);

  useEffect(() => {
    void (async () => { await loadAll(); })();
  }, [loadAll]);

  const range = useMemo(() => {
    if (period === "custom") {
      if (!from || !to) return { valid: false, from: undefined, to: undefined };
      const start = new Date(`${from}T00:00:00`);
      const end = new Date(`${to}T23:59:59.999`);
      return { valid: start <= end, from: start.toISOString(), to: end.toISOString() };
    }
    const start = historyStart(period, new Date());
    return { valid: true, from: start ? start.toISOString() : undefined, to: undefined };
  }, [period, from, to]);

  const filterParams = useMemo<FilterParams>(() => {
    const params: FilterParams = {};
    if (action) params.p_action = action;
    if (filterWaiter) params.p_waiter_id = filterWaiter;
    if (filterTable) params.p_table_id = Number(filterTable);
    if (range.from) params.p_from = range.from;
    if (range.to) params.p_to = range.to;
    return params;
  }, [action, filterWaiter, filterTable, range]);

  const loadHistory = useCallback(async () => {
    if (!range.valid) { setHistory([]); return; }
    setHistoryLoading(true);
    let query = supabase.from("waiter_assignment_history")
      .select("id, action, waiter_id, waiter_name_snapshot, table_id, table_number_snapshot, actor_name_snapshot, removal_reason, occurred_at")
      .order("occurred_at", { ascending: false }).limit(500);
    if (filterParams.p_action) query = query.eq("action", filterParams.p_action);
    if (filterParams.p_waiter_id) query = query.eq("waiter_id", filterParams.p_waiter_id);
    if (filterParams.p_table_id !== undefined) query = query.eq("table_id", filterParams.p_table_id);
    if (filterParams.p_from) query = query.gte("occurred_at", filterParams.p_from);
    if (filterParams.p_to) query = query.lte("occurred_at", filterParams.p_to);
    const result = await query;
    if (result.error) setError(errText(result.error));
    else setHistory((result.data || []) as HistoryRow[]);
    setHistoryLoading(false);
  }, [filterParams, range.valid]);

  useEffect(() => {
    if (tab !== "history") return;
    void (async () => { await loadHistory(); })();
  }, [tab, loadHistory]);

  function selectWaiter(id: string) {
    setWaiterId(id);
    setSelected(assignments.filter((a) => a.waiter_id === id).map((a) => a.table_id));
  }

  async function saveWaiter() {
    if (!waiterId || busy) return;
    const current = assignments.filter((a) => a.waiter_id === waiterId);
    const currentIds = new Set(current.map((a) => a.table_id));
    const toAdd = selected.filter((id) => !currentIds.has(id));
    const toRemove = current.filter((a) => !selected.includes(a.table_id));
    if (!toAdd.length && !toRemove.length) { setMessage("No changes to save."); return; }
    const previous = assignments;
    setBusy(true); setError(""); setMessage("");
    setAssignments([...assignments.filter((a) => !toRemove.includes(a)), ...toAdd.map((id) => ({ id: `pending-${id}`, table_id: id, waiter_id: waiterId }))]);
    try {
      if (toAdd.length) {
        const found = await supabase.from("restaurant_tables").select("id, restaurant_id").in("id", toAdd);
        if (found.error) throw found.error;
        const rows = found.data || [];
        if (rows.length !== toAdd.length) throw new Error("Some selected tables were not found.");
        const inserted = await supabase.from("waiter_table_assignments").insert(rows.map((r) => ({ restaurant_id: r.restaurant_id, table_id: r.id, waiter_id: waiterId })));
        if (inserted.error) throw inserted.error;
      }
      if (toRemove.length) {
        const removed = await supabase.from("waiter_table_assignments")
          .update({ removed_at: new Date().toISOString(), removal_reason: "manual" })
          .in("id", toRemove.map((a) => a.id));
        if (removed.error) throw removed.error;
      }
      setMessage("Assignments saved.");
    } catch (e) {
      setAssignments(previous);
      setError(errText(e));
    } finally {
      await loadAssignments();
      setBusy(false);
    }
  }

  async function prepareDelete(params: Record<string, unknown>, label: string) {
    setBusy(true); setError(""); setMessage("");
    const result = await supabase.rpc("count_waiter_assignment_history", params);
    setBusy(false);
    if (result.error) { setError(errText(result.error)); return; }
    const count = Number(result.data);
    if (!count) { setMessage("Nothing matches, so there is nothing to delete."); return; }
    setPending({ params, count, label });
  }

  async function confirmDelete() {
    if (!pending) return;
    setBusy(true); setError("");
    const result = await supabase.rpc("delete_waiter_assignment_history", pending.params);
    setBusy(false);
    if (result.error) { setError(errText(result.error)); return; }
    setMessage(`Deleted ${Number(result.data)} history records. Current assignments were not changed.`);
    setPending(null); setChecked([]);
    await loadHistory();
  }

  const matches = (value: string) => value.toLowerCase().includes(search.toLowerCase().trim());
  const tablesOf = (w: Waiter) => tables.filter((t) => assignments.some((a) => a.waiter_id === w.user_id && a.table_id === t.id));
  const wordsOf = (t: Table) => waiters.filter((w) => assignments.some((a) => a.table_id === t.id && a.waiter_id === w.user_id));
  const periodLabel = period === "custom" ? `${from} to ${to}` : period === "all" ? "all history" : `last ${period} ${["7", "30"].includes(period) ? "days" : "months"}`;
  const hasFilters = Object.keys(filterParams).length > 0;

  return <section className="rounded-3xl border border-[#596333]/25 bg-[#EEE8D8] p-4 text-[#28291F] sm:p-6">
    <p className="text-xs font-bold uppercase tracking-[.2em] text-[#6E6B58]">Table setup</p>
    <h2 className="mt-1 text-xl font-black">Waiter Assignments</h2>
    <p className="mt-2 text-sm text-[#514F42]">Assignments and history are saved in the database.</p>
    {error && <p role="alert" className="mt-3 rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-800">{error}</p>}
    {message && <p role="status" className="mt-3 text-sm">{message}</p>}
    {loading ? <p className="mt-4 text-sm text-[#6E6B58]">Loading...</p> : <>
      <div className="my-4 flex flex-wrap gap-2">{(["assignments", "history"] as const).map((value) => <button key={value} type="button" onClick={() => { setTab(value); setChecked([]); setPending(null); setMessage(""); }} aria-pressed={tab === value} className={`${button} ${tab === value ? "bg-[#596333] text-white" : ""}`}>{value === "assignments" ? "Current assignments" : "Assignment history"}</button>)}</div>
      {tab === "assignments" ? <>
        <input className={`${field} w-full`} aria-label="Search waiter or table" placeholder="Search waiter or table" value={search} onChange={(e) => setSearch(e.target.value)} />
        {waiters.length === 0 ? <p className="mt-4 text-sm text-[#6E6B58]">No waiters found. Add staff with the waiter role first.</p> : <div className="mt-4 grid gap-3 rounded-2xl bg-[#FCFAF2] p-4">
          <label className="grid gap-1 text-sm font-bold">Waiter<select className={field} value={waiterId} onChange={(e) => selectWaiter(e.target.value)}><option value="">Select waiter</option>{waiters.map((w) => <option key={w.user_id} value={w.user_id}>{name(w)}</option>)}</select></label>
          <fieldset disabled={!waiterId || busy}><legend className="text-sm font-bold">Tables</legend><div className="mt-2 grid gap-2 sm:grid-cols-2">{tables.map((t) => <label key={t.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selected.includes(t.id)} onChange={(e) => setSelected((old) => e.target.checked ? [...old, t.id] : old.filter((id) => id !== t.id))} />{t.table_number}</label>)}</div></fieldset>
          <button type="button" disabled={!waiterId || busy} onClick={() => void saveWaiter()} className={`${button} bg-[#596333] text-white`}>{busy ? "Saving..." : "Save assignments"}</button>
        </div>}
        <h3 className="mt-5 font-black">By waiter</h3>
        <div className="mt-2 grid gap-2">{waiters.filter((w) => matches(`${name(w)} ${tablesOf(w).map((t) => t.table_number).join(" ")}`)).map((w) => <div key={w.user_id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FCFAF2] p-3 text-sm"><div><strong>{name(w)}</strong><p>{tablesOf(w).map((t) => t.table_number).join(", ") || "No tables"}</p></div><button type="button" className={button} onClick={() => selectWaiter(w.user_id)}>Edit</button></div>)}</div>
        <h3 className="mt-5 font-black">By table</h3>
        <div className="mt-2 grid gap-2">{tables.filter((t) => matches(`${t.table_number} ${wordsOf(t).map(name).join(" ")}`)).map((t) => <div key={t.id} className="rounded-xl bg-[#FCFAF2] p-3 text-sm"><strong>{t.table_number}</strong><p>{wordsOf(t).map(name).join(", ") || "Unassigned"}</p></div>)}</div>
      </> : <div className="grid gap-3">
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">Period<select className={field} value={period} onChange={(e) => { setPeriod(e.target.value); setChecked([]); }}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="3">Last 3 months</option><option value="6">Last 6 months</option><option value="12">Last 1 year</option><option value="all">All history</option><option value="custom">Custom dates</option></select></label>
          <label className="grid gap-1 text-sm">Action<select className={field} value={action} onChange={(e) => { setAction(e.target.value); setChecked([]); }}><option value="">All</option><option value="assigned">Assigned</option><option value="removed">Removed</option></select></label>
          <label className="grid gap-1 text-sm">Waiter<select className={field} value={filterWaiter} onChange={(e) => { setFilterWaiter(e.target.value); setChecked([]); }}><option value="">All waiters</option>{waiters.map((w) => <option key={w.user_id} value={w.user_id}>{name(w)}</option>)}</select></label>
          <label className="grid gap-1 text-sm">Table<select className={field} value={filterTable} onChange={(e) => { setFilterTable(e.target.value); setChecked([]); }}><option value="">All tables</option>{tables.map((t) => <option key={t.id} value={t.id}>{t.table_number}</option>)}</select></label>
        </div>
        {period === "custom" && <div className="grid gap-2 sm:grid-cols-2"><label className="grid text-sm">From<input type="date" className={field} value={from} onChange={(e) => setFrom(e.target.value)} /></label><label className="grid text-sm">To<input type="date" className={field} value={to} onChange={(e) => setTo(e.target.value)} /></label></div>}
        {!range.valid && <p className="text-sm">Choose a valid date range.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy || !checked.length} className={button} onClick={() => void prepareDelete({ p_ids: checked }, `${checked.length} selected records`)}>Delete selected</button>
          <button type="button" disabled={busy || !range.valid} className={button} onClick={() => void prepareDelete({ ...filterParams }, hasFilters ? `all records matching the filters (${periodLabel})` : "ALL history for this restaurant")}>Delete all matching filters</button>
        </div>
        {pending && <div className="rounded-xl border border-red-400 p-3 text-sm"><p>This will permanently delete <strong>{pending.count}</strong> history records ({pending.label}). Current assignments, tables and staff are not affected.</p><div className="mt-2 flex gap-2"><button type="button" disabled={busy} className={button} onClick={() => void confirmDelete()}>{busy ? "Deleting..." : `Confirm: delete ${pending.count}`}</button><button type="button" disabled={busy} className={button} onClick={() => setPending(null)}>Cancel</button></div></div>}
        {historyLoading ? <p className="text-sm text-[#6E6B58]">Loading history...</p> : history.length === 0 ? <p className="text-sm">No matching history.</p> : <>
          {history.length >= 500 && <p className="text-xs text-[#6E6B58]">Showing the latest 500 records. Use filters to narrow down. "Delete all matching filters" counts every match, not only these 500.</p>}
          {history.map((e) => <div key={e.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-[#FCFAF2] p-3 text-sm">
            <input type="checkbox" aria-label={`Select ${e.waiter_name_snapshot} ${e.table_number_snapshot} ${e.action}`} checked={checked.includes(e.id)} onChange={(event) => setChecked((old) => event.target.checked ? [...old, e.id] : old.filter((id) => id !== e.id))} />
            <span className="flex-1">{e.waiter_name_snapshot || "Unknown waiter"} - {e.table_number_snapshot || "Unknown table"} - {e.action === "assigned" ? "Assigned" : "Removed"}{e.removal_reason ? ` (${e.removal_reason})` : ""}<br /><span className="text-xs text-[#6E6B58]">By {e.actor_name_snapshot || "unknown"} - {new Date(e.occurred_at).toLocaleString()}</span></span>
            <button type="button" disabled={busy} className={button} onClick={() => void prepareDelete({ p_ids: [e.id] }, "this record")}>Delete</button>
          </div>)}
        </>}
      </div>}
    </>}
  </section>;
}