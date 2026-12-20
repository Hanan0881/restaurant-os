"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase-browser";

type Table = { id: number; table_number: string };

const supabase = createClient();

export default function MyTables({ tables }: { tables: Table[] }) {
  const [ids, setIds] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const result = await supabase.from("waiter_table_assignments").select("table_id").is("removed_at", null);
    if (result.error) { setError("Could not load your tables."); setLoading(false); return; }
    setError("");
    setIds((result.data || []).map((r: { table_id: number }) => r.table_id));
    setLoading(false);
  }, []);

  useEffect(() => {
    void (async () => { await load(); })();
    const timer = setInterval(() => { void load(); }, 30000);
    return () => clearInterval(timer);
  }, [load]);

  const mine = tables.filter((t) => ids.includes(t.id));

  return <section className="rounded-3xl border border-[#596333]/25 bg-[#EEE8D8] p-4 text-[#28291F] sm:p-6">
    <p className="text-xs font-bold uppercase tracking-[.2em] text-[#6E6B58]">Your section</p>
    <h2 className="mt-1 text-xl font-black">My tables</h2>
    {loading ? <p className="mt-3 text-sm text-[#6E6B58]">Loading...</p>
      : error ? <p role="alert" className="mt-3 text-sm text-red-800">{error}</p>
      : mine.length === 0 ? <p className="mt-3 text-sm text-[#514F42]">No tables are assigned to you yet.</p>
      : <div className="mt-3 flex flex-wrap gap-2">{mine.map((t) => <span key={t.id} className="rounded-full bg-[#596333] px-4 py-2 text-sm font-bold text-white">{t.table_number}</span>)}</div>}
  </section>;
}