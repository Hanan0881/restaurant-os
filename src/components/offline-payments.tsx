"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import { Payment, readPayments, removePayment, syncPayments } from "@/lib/offline-payments";

export default function OfflinePayments() {
  const [list, setList] = useState<Payment[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const refresh = () => setList(readPayments());
    const sync = () => { if (readPayments().length) void syncPayments(createClient()); };
    refresh(); sync();
    window.addEventListener("ros-payments", refresh);
    window.addEventListener("online", sync);
    const timer = window.setInterval(sync, 30000);
    return () => { window.removeEventListener("ros-payments", refresh); window.removeEventListener("online", sync); window.clearInterval(timer); };
  }, []);

  if (!list.length) return null;
  return (
    <div className="fixed bottom-32 left-3 z-[60] max-w-xs text-xs">
      {open && (
        <ul className="mb-2 max-h-72 overflow-y-auto rounded-xl border bg-white p-2 text-black shadow-xl">
          {list.map((p) => (
            <li key={p.id} className="border-b py-1">
              <b>{p.orderNumber}</b> {p.method}
              {p.error && <p className="text-red-600">{p.error} <button type="button" className="underline" onClick={() => { removePayment(p.id); window.dispatchEvent(new Event("ros-payments-synced")); }}>Hata do</button></p>}
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={() => setOpen(!open)} className="rounded-full bg-amber-700 px-4 py-2 font-semibold text-white shadow-lg">Payments pending: {list.length}</button>
    </div>
  );
}