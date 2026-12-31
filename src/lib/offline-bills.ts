import type { SupabaseClient } from "@supabase/supabase-js";

export type BillItem = { menu_item_id: number; deal_id: number | null; item_name: string; quantity: number; unit_price: number; total_price: number; modifier_option_ids: number[] };
export type Bill = { ref: string; temp: string; createdAt: string; orderType: string; payment: string; customerName: string; customerPhone: string | null; items: BillItem[]; total: number; error?: string };

const KEY = "ros-offline-bills-v1";
export const readBills = (): Bill[] => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } };
const writeBills = (bills: Bill[]) => { localStorage.setItem(KEY, JSON.stringify(bills)); window.dispatchEvent(new Event("ros-bills")); };

export function queueBill(data: Omit<Bill, "ref" | "temp" | "createdAt">): Bill {
  const next = Number(localStorage.getItem("ros-offline-seq") || "0") + 1;
  localStorage.setItem("ros-offline-seq", String(next));
  const bill: Bill = { ...data, ref: crypto.randomUUID(), temp: "OFF-" + String(next).padStart(3, "0"), createdAt: new Date().toISOString() };
  writeBills([...readBills(), bill]);
  return bill;
}

let syncing = false;
export async function syncBills(client: SupabaseClient) {
  if (syncing || !navigator.onLine) return;
  syncing = true;
  try {
    for (const bill of readBills()) {
      const { error } = await client.rpc("sync_offline_pos_bill", {
        p_client_ref: bill.ref, p_created_at: bill.createdAt, p_order_type: bill.orderType, p_payment: bill.payment,
        p_customer_name: bill.customerName, p_customer_phone: bill.customerPhone, p_items: bill.items,
      });
      if (!error) writeBills(readBills().filter((b) => b.ref !== bill.ref));
      else if (/fetch|network|abort|timeout/i.test(error.message)) break;
      else writeBills(readBills().map((b) => (b.ref === bill.ref ? { ...b, error: error.message } : b)));
    }
  } finally { syncing = false; }
}

export function printBill(bill: Bill) {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const rows = bill.items.map((i) => `<tr><td>${i.quantity} x ${esc(i.item_name)}</td><td align="right">${i.total_price.toFixed(2)}</td></tr>`).join("");
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(`<body style="font:12px monospace;width:72mm;margin:0"><h3 style="text-align:center">RECEIPT</h3><p>${bill.temp}<br>${new Date(bill.createdAt).toLocaleString()}<br>${bill.orderType} \u00b7 ${bill.payment}<br>${esc(bill.customerName)}</p><table width="100%">${rows}</table><hr><h3>Total: Rs ${bill.total.toFixed(2)}</h3></body>`);
  doc.close();
  frame.contentWindow!.focus();
  frame.contentWindow!.print();
  setTimeout(() => frame.remove(), 60000);
}