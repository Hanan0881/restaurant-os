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

export async function cacheReceiptSettings(client: SupabaseClient) {
  if (!navigator.onLine) return;
  try {
    const { data, error } = await client.rpc("receipt_settings_for_app");
    const row = !error && Array.isArray(data) ? data[0] : null;
    if (!row) return;
    localStorage.setItem("ros-receipt-v1", JSON.stringify(row));
    if (!row.receipt_logo_url) { localStorage.removeItem("ros-receipt-logo-v1"); return; }
    const response = await fetch(row.receipt_logo_url);
    if (!response.ok) return;
    const blob = await response.blob();
    const reader = new FileReader();
    reader.onload = () => { try { localStorage.setItem("ros-receipt-logo-v1", String(reader.result)); } catch {} };
    reader.readAsDataURL(blob);
  } catch {}
}

export function printBill(bill: Bill) {
  const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  let shop: { restaurant_name?: string; receipt_address?: string; receipt_phone?: string; receipt_footer?: string } = {};
  try { shop = JSON.parse(localStorage.getItem("ros-receipt-v1") || "{}"); } catch {}
  const logo = localStorage.getItem("ros-receipt-logo-v1");
  const money = (n: number) => "Rs " + n.toLocaleString("en-PK", { minimumFractionDigits: 2 });
  const rows = bill.items.map((i) => `<tr><td>${i.quantity} x ${esc(i.item_name)}${(i as { is_takeaway?: boolean }).is_takeaway ? " [TAKEAWAY]" : ""}</td><td align="right">${money(i.total_price)}</td></tr>`).join("");
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;width:1px;height:1px;border:0;opacity:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(`<style>body{font:12px Arial,sans-serif;width:72mm;margin:0 auto}.c{text-align:center}img{max-width:90px;max-height:72px}table{width:100%}td{padding:3px 0;vertical-align:top}hr{border:0;border-top:1px dashed #555}p{margin:3px 0;white-space:pre-wrap}</style><body>
<div class="c">${logo ? `<img src="${esc(logo)}" alt="">` : ""}<h2>${esc(shop.restaurant_name || "Restaurant")}</h2>${shop.receipt_address ? `<p>${esc(shop.receipt_address)}</p>` : ""}${shop.receipt_phone ? `<p>${esc(shop.receipt_phone)}</p>` : ""}</div><hr>
<p>Order: <b>${esc(bill.temp)}</b></p><p>${esc(new Date(bill.createdAt).toLocaleString())}</p><p>Customer: ${esc(bill.customerName)}</p><p>${esc(bill.orderType)} \u00b7 ${esc(bill.payment)} \u00b7 Paid</p><hr>
<table>${rows}</table><hr><h3>Total: ${money(bill.total)}</h3><hr><p class="c">${esc(shop.receipt_footer || "Thank you for your visit!")}</p></body>`);
  doc.close();
  setTimeout(() => { frame.contentWindow?.focus(); frame.contentWindow?.print(); }, 250);
  setTimeout(() => frame.remove(), 60000);
}
