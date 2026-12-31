"use client";

import { useEffect, useState } from "react";
import PageHeading from "../../components/page-heading";
import { createClient } from "../../lib/supabase-browser";

type Activity = {
  id: number;
  actor_name: string;
  actor_role: string;
  action_type: string;
  summary: string;
  entity_type: string;
  entity_id: string | null;
  created_at: string;
};

const supabase = createClient();

function labelRole(role: string) {
  if (role === "admin") return "Administrator";
  if (role === "kitchen") return "Kitchen & Inventory Staff";
  if (role === "waiter") return "Waiter";
  if (role === "cashier") return "Cashier";
  return "System";
}

export default function StaffActivityClient() {
  const [items, setItems] = useState<Activity[]>([]);
  const [filter, setFilter] = useState("All activity");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(""); const [visibleCount, setVisibleCount] = useState(40);

  useEffect(() => {
    let active = true;
    async function loadActivity() {
      setLoading(true);
      const { data, error: queryError } = await supabase
        .from("staff_activity")
        .select("id, actor_name, actor_role, action_type, summary, entity_type, entity_id, created_at")
        .order("created_at", { ascending: false })
        .limit(200);
      if (!active) return;
      if (queryError) setError(queryError.message);
      else {
        setItems((data || []) as Activity[]);
        setError("");
      }
      setLoading(false);
    }
    void loadActivity();
    return () => { active = false; };
  }, []);

  const filteredItems = items.filter((item) =>
    filter === "All activity" || (filter === "Orders" ? item.entity_type === "order" : item.entity_type === "inventory")
  );

  return (
    <main className="min-h-screen bg-[#F7F3E8] p-4 text-[#28291F] sm:p-5 lg:p-8">
      <div className="w-full">
        <PageHeading title="Staff Activity" subtitle="Recent order and stock actions, with the staff member and time." action={
          <select value={filter} onChange={(event) => { setFilter(event.target.value); setVisibleCount(40); }} className="rounded-xl border border-white/10 bg-[#FCFAF2] px-4 py-3 text-sm text-white outline-none">
            <option>All activity</option><option>Orders</option><option>Stock</option>
          </select>
        } />

        {error && <p role="alert" className="mb-5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-800">Could not load activity: {error}</p>}
        <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#FCFAF2]">
          {loading ? <p className="p-6 text-sm text-[#6A695A]">Loading staff activity…</p> : filteredItems.length === 0 ? (
            <div className="p-10 text-center"><h2 className="font-semibold">No activity yet</h2><p className="mt-2 text-sm text-[#6A695A]">New order and stock actions will appear here.</p></div>
          ) : (
            <div className="divide-y divide-white/5">
              {filteredItems.slice(0, visibleCount).map((item) => (
                <article key={item.id} className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
                  <div className="min-w-0">
                    <p className="font-semibold text-white">{item.summary}</p>
                    <p className="mt-1 text-sm text-[#6A695A]">{item.actor_name} · {labelRole(item.actor_role)}</p>
                  </div>
                  <time className="shrink-0 text-xs text-[#6A695A]/75" dateTime={item.created_at}>{new Date(item.created_at).toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" })}</time>
                </article>))}{filteredItems.length > visibleCount && (<div className="px-5 py-4 text-center"><button type="button" onClick={() => setVisibleCount((count) => count + 40)} className="rounded-xl border border-[#596333]/30 bg-[#F7F3E8] px-5 py-2.5 text-sm font-bold text-[#414923] hover:bg-[#E5DFC9]">See more ({filteredItems.length - visibleCount} remaining)</button></div>)}</div>
          )}
        </section>
      </div>
    </main>
  );
}
