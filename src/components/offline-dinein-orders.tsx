"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CHANGED_EVENT, SYNCED_EVENT, PendingOrder, clearError, readOrders, rememberUserId, removeOrder, requestPersistentStorage, syncOrders,
} from "@/lib/offline-dinein";

export default function OfflineDineInOrders({ client }: { client: SupabaseClient }) {
  const [orders, setOrders] = useState<PendingOrder[]>([]);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    let alive = true;
    let noteTimer = 0;
    const refresh = () => { void readOrders().then((list) => { if (alive) setOrders(list); }); };
    const sync = () => { void syncOrders(client); };
    const onSynced = (event: Event) => {
      const d = (event as CustomEvent<{ temp: string; orderNumber: string }>).detail;
      setNote(`${d.temp} → ${d.orderNumber} kitchen ko chala gaya`);
      window.clearTimeout(noteTimer);
      noteTimer = window.setTimeout(() => setNote(""), 8000);
    };
    void client.auth.getSession().then(({ data }) => rememberUserId(data.session?.user.id));
    void requestPersistentStorage();
    refresh(); sync();
    window.addEventListener(CHANGED_EVENT, refresh);
    window.addEventListener(SYNCED_EVENT, onSynced);
    window.addEventListener("online", sync);
    const timer = window.setInterval(sync, 30000);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.clearTimeout(noteTimer);
      window.removeEventListener(CHANGED_EVENT, refresh);
      window.removeEventListener(SYNCED_EVENT, onSynced);
      window.removeEventListener("online", sync);
    };
  }, [client]);

  const failed = orders.filter((o) => o.error).length;
  if (!orders.length && !note) return null;
  return (
    <div className="fixed bottom-32 left-3 z-[60] max-w-xs text-xs">
      {note && <p className="mb-2 rounded-xl bg-green-700 px-3 py-2 font-semibold text-white shadow-lg">{note}</p>}
      {open && orders.length > 0 && (
        <ul className="mb-2 max-h-72 overflow-y-auto rounded-xl border bg-white p-2 text-black shadow-xl">
          {orders.map((o) => (
            <li key={o.ref} className="border-b py-1">
              <b>{o.temp}</b> · {o.tableName} · Rs {o.total.toFixed(2)}
              <p className="text-[11px] text-gray-600">{o.summary}</p>
              {o.error
                ? <p className="text-red-600">Failed: {o.error}
                    <button type="button" className="ml-2 underline" onClick={() => { void clearError(o.ref).then(() => syncOrders(client)); }}>Retry</button>
                    <button type="button" className="ml-2 underline" onClick={() => { if (window.confirm(`${o.temp} discard karna hai? Ye order kabhi kitchen nahi jayega.`)) void removeOrder(o.ref); }}>Discard</button>
                  </p>
                : <p className="text-amber-700">Phone mein save hai, internet aane par chala jayega. Kitchen ko zubani batao.</p>}
            </li>
          ))}
        </ul>
      )}
      {orders.length > 0 && (
        <button type="button" onClick={() => setOpen(!open)} className={`rounded-full px-4 py-2 font-semibold text-white shadow-lg ${failed ? "bg-red-600" : "bg-amber-600"}`}>
          Orders pending: {orders.length}{failed ? ` (${failed} fail)` : ""}
        </button>
      )}
    </div>
  );
}
