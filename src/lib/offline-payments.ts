import type { createClient } from "@/lib/supabase-browser";

export type Payment = { id: number; orderNumber: string; method: string; at: string; error?: string };
const KEY = "ros-offline-payments-v1";
export const readPayments = (): Payment[] => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } };
const write = (list: Payment[]) => { localStorage.setItem(KEY, JSON.stringify(list)); window.dispatchEvent(new Event("ros-payments")); };

export function queuePayment(p: { id: number; orderNumber: string; method: string }) {
  write([...readPayments().filter((x) => x.id !== p.id), { ...p, at: new Date().toISOString() }]);
}
export function removePayment(id: number) {
  const list = readPayments();
  write(list.filter((x) => x.id !== id));
  return list.some((x) => x.id === id);
}
export function setQueuedMethod(id: number, method: string) {
  write(readPayments().map((x) => (x.id === id ? { ...x, method } : x)));
}

let syncing = false;
export async function syncPayments(client: ReturnType<typeof createClient>) {
  if (syncing || !navigator.onLine) return;
  syncing = true;
  let done = 0;
  try {
    for (const p of readPayments().filter((x) => !x.error)) {
      const fail = (error: string) => write(readPayments().map((x) => (x.id === p.id ? { ...x, error } : x)));
      const { data: row, error: readError } = await client.from("orders").select("status, payment_status, payment_method, updated_at").eq("id", p.id).maybeSingle();
      if (readError) break;
      if (!row) { fail("Conflict: order nahi mila"); continue; }
      if (row.payment_status === "Paid") {
        if (Date.parse(row.updated_at) === Date.parse(p.at)) { removePayment(p.id); done++; }
        else fail("Conflict: ye order pehle hi Paid hai. Check karo ke paise do baar to nahi liye.");
        continue;
      }
      if (row.status === "Cancelled") { fail("Conflict: order cancel ho chuka hai"); continue; }
      const patch = { payment_status: "Paid", updated_at: p.at, ...(p.method && p.method !== row.payment_method ? { payment_method: p.method } : {}) };
      const { data: changed, error } = await client.from("orders").update(patch).eq("id", p.id).eq("payment_status", "Unpaid").neq("status", "Cancelled").select("id");
      if (error) { if (/fetch|network|abort|timeout/i.test(error.message)) break; fail(error.message); }
      else if (!changed?.length) fail("Conflict: order badal chuka hai");
      else { removePayment(p.id); done++; }
    }
  } finally {
    syncing = false;
    if (done) window.dispatchEvent(new Event("ros-payments-synced"));
  }
}