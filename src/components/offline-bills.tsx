"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Bill, printBill, readBills, syncBills, cacheReceiptSettings } from "@/lib/offline-bills";

export default function OfflineBills({ client }: { client: SupabaseClient }) {
  const [bills, setBills] = useState<Bill[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const refresh = () => setBills(readBills());
    const sync = () => { void syncBills(client); };
    refresh(); sync(); void cacheReceiptSettings(client);
    window.addEventListener("ros-bills", refresh);
    window.addEventListener("online", sync);
    const timer = window.setInterval(sync, 30000);
    return () => { window.removeEventListener("ros-bills", refresh); window.removeEventListener("online", sync); window.clearInterval(timer); };
  }, [client]);

  if (!bills.length) return null;
  return (
    <div className="fixed bottom-20 left-3 z-[60] max-w-xs text-xs">
      {open && (
        <ul className="mb-2 max-h-72 overflow-y-auto rounded-xl border bg-white p-2 text-black shadow-xl">
          {bills.map((b) => (
            <li key={b.ref} className="border-b py-1">
              <b>{b.temp}</b> · Rs {b.total.toFixed(2)} <button type="button" className="ml-2 underline" onClick={() => printBill(b)}>Receipt</button>
              {b.error && <p className="text-red-600">Failed: {b.error}</p>}
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={() => setOpen(!open)} className="rounded-full bg-amber-600 px-4 py-2 font-semibold text-white shadow-lg">Sync pending: {bills.length}</button>
    </div>
  );
}