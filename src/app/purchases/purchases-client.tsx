"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import PageHeading from "@/components/page-heading";
import { createClient } from "@/lib/supabase-browser";
import { useAppRole } from "@/components/app-role-context";

type Supplier = { id: string; supplier_name: string; is_active: boolean; contact_person: string | null; phone: string | null; email: string | null; address: string | null };
type PrintRestaurant = { restaurant_name: string; receipt_address: string | null; receipt_phone: string | null; receipt_footer: string | null };
type Inv = { id: number; item_name: string; unit: string; quantity: number };
type LinkRow = { id: string; inventory_item_id: number; supplier_item_name: string | null; purchase_unit: string; inventory_units_per_purchase_unit: number; last_purchase_unit_cost: number | null };
type Line = { inventory_item_id: string; supplier_inventory_item_id: string; item_description: string; ordered_quantity: string; purchase_unit: string; inventory_unit: string; conversion: string; unit_cost: string; discount_amount: string; tax_amount: string };
type Order = { id: string; supplier_id: string; purchase_number: string; status: string; order_date: string; expected_delivery_date: string | null; subtotal: number; discount_amount: number; tax_amount: number; additional_charges: number; grand_total: number; notes: string | null };
type OrderLine = { id: string; inventory_item_id: number; supplier_inventory_item_id: string | null; item_description: string; ordered_quantity: number; delivered_quantity: number; accepted_quantity: number; rejected_quantity: number; purchase_unit: string; inventory_unit: string; inventory_units_per_purchase_unit: number; unit_cost: number; discount_amount: number; tax_amount: number };
type Receipt = { id: string; purchase_order_id: string; receipt_number: string; status: "Posted" | "Reversed"; received_at: string; supplier_invoice_number: string | null; supplier_invoice_total: number | null };
type ReceiptReversal = { id: string; receipt_id: string; reversal_number: string; reason: string; reversed_at: string };
const supabase = createClient();
const emptyLine: Line = { inventory_item_id: "", supplier_inventory_item_id: "", item_description: "", ordered_quantity: "", purchase_unit: "", inventory_unit: "", conversion: "1", unit_cost: "", discount_amount: "0", tax_amount: "0" };
const money = (v: unknown) => `Rs. ${Number(v || 0).toFixed(2)}`;

export default function PurchasesClient() {
  const role = useAppRole();
  const isAdmin = role === "admin";
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [inventory, setInventory] = useState<Inv[]>([]);
  const [supplierLinks, setSupplierLinks] = useState<LinkRow[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderLines, setOrderLines] = useState<Record<string, OrderLine[]>>({});
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [reversals, setReversals] = useState<ReceiptReversal[]>([]);
  const [printSelection, setPrintSelection] = useState<Order | null>(null);
  const [printRestaurant, setPrintRestaurant] = useState<PrintRestaurant | null>(null);
  const [supplierId, setSupplierId] = useState("");
  const [orderDate, setOrderDate] = useState(new Date().toISOString().slice(0, 10));
  const [expectedDate, setExpectedDate] = useState("");
  const [discount, setDiscount] = useState("0");
  const [tax, setTax] = useState("0");
  const [charges, setCharges] = useState("0");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([{ ...emptyLine }]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [receivingId, setReceivingId] = useState<string | null>(null);
  const [receiveLines, setReceiveLines] = useState<Record<string, { delivered: string; accepted: string; cost: string; rejection: string }>>({});
  const [invoice, setInvoice] = useState({ number: "", date: "", total: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [historySearch, setHistorySearch] = useState("");
  const [historyStatus, setHistoryStatus] = useState("All statuses"); const [historyLimit, setHistoryLimit] = useState(10);
  const receiptKey = useRef<string | null>(null);
  const load = useCallback(async () => {
    const [supplierResult, invResult, orderResult, restaurantResult] = await Promise.all([
      supabase.from("suppliers").select("id,supplier_name,is_active,contact_person,phone,email,address").order("supplier_name"),
      supabase.from("inventory").select("id,item_name,unit,quantity").order("item_name"),
      supabase.from("purchase_orders").select("id,supplier_id,purchase_number,status,order_date,expected_delivery_date,subtotal,discount_amount,tax_amount,additional_charges,grand_total,notes").order("created_at", { ascending: false }).limit(200),
      supabase.from("restaurant_settings").select("restaurant_name,receipt_address,receipt_phone,receipt_footer").maybeSingle(),
    ]);
    if (supplierResult.error) setError(supplierResult.error.message); else setSuppliers((supplierResult.data || []) as Supplier[]);
    if (invResult.error) setError((old) => old || invResult.error.message); else setInventory((invResult.data || []) as Inv[]);
    if (!restaurantResult.error) setPrintRestaurant((restaurantResult.data as PrintRestaurant | null) || null);
    if (orderResult.error) setError((old) => old || orderResult.error.message); else {
      const list = (orderResult.data || []) as Order[]; setOrders(list);
      const ids = list.map((o) => o.id);
      if (ids.length) {
        const [lineResult, receiptResult] = await Promise.all([
          supabase.from("purchase_order_items").select("id,purchase_order_id,inventory_item_id,supplier_inventory_item_id,item_description,ordered_quantity,delivered_quantity,accepted_quantity,rejected_quantity,purchase_unit,inventory_unit,inventory_units_per_purchase_unit,unit_cost,discount_amount,tax_amount").in("purchase_order_id", ids),
          supabase.from("purchase_receipts").select("id,purchase_order_id,receipt_number,status,received_at,supplier_invoice_number,supplier_invoice_total").in("purchase_order_id", ids).order("received_at", { ascending: false }),
        ]);
        if (lineResult.error) setError((old) => old || lineResult.error.message);
        else { const grouped: Record<string, OrderLine[]> = {}; for (const row of (lineResult.data || []) as (OrderLine & { purchase_order_id: string })[]) (grouped[row.purchase_order_id] ||= []).push(row); setOrderLines(grouped); }
        if (receiptResult.error) setError((old) => old || receiptResult.error.message);
        else {
          const receiptRows = (receiptResult.data || []) as Receipt[];
          setReceipts(receiptRows);
          const receiptIds = receiptRows.map((receipt) => receipt.id);
          if (receiptIds.length) {
            const reversalResult = await supabase.from("purchase_receipt_reversals").select("id,receipt_id,reversal_number,reason,reversed_at").in("receipt_id", receiptIds);
            if (reversalResult.error) setError((old) => old || reversalResult.error.message);
            else setReversals((reversalResult.data || []) as ReceiptReversal[]);
          } else setReversals([]);
        }
      } else { setOrderLines({}); setReceipts([]); setReversals([]); }
    }
  }, []);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);
  useEffect(() => { const timer = window.setTimeout(() => { if (!supplierId) { setSupplierLinks([]); return; } void supabase.from("supplier_inventory_items").select("id,inventory_item_id,supplier_item_name,purchase_unit,inventory_units_per_purchase_unit,last_purchase_unit_cost").eq("supplier_id", supplierId).then(({ data, error: e }) => { if (e) setError(e.message); else setSupplierLinks((data || []) as LinkRow[]); }); }, 0); return () => window.clearTimeout(timer); }, [supplierId]);
  useEffect(() => {
    if (!printSelection) return;
    const finishPrint = () => setPrintSelection(null);
    window.addEventListener("afterprint", finishPrint, { once: true });
    const frame = window.requestAnimationFrame(() => window.print());
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("afterprint", finishPrint);
    };
  }, [printSelection]);

  function updateLine(index: number, key: keyof Line, value: string) { setLines((old) => old.map((line, i) => i === index ? { ...line, [key]: value } : line)); }
  function chooseInventory(index: number, id: string) {
    const item = inventory.find((x) => String(x.id) === id); const link = supplierLinks.find((x) => String(x.inventory_item_id) === id);
    setLines((old) => old.map((line, i) => i === index ? { ...line, inventory_item_id: id, item_description: link?.supplier_item_name || item?.item_name || "", inventory_unit: item?.unit || "", purchase_unit: link?.purchase_unit || item?.unit || "", conversion: String(link?.inventory_units_per_purchase_unit || 1), unit_cost: link?.last_purchase_unit_cost == null ? line.unit_cost : String(link.last_purchase_unit_cost), supplier_inventory_item_id: link?.id || "" } : line));
  }
  const subtotal = useMemo(() => lines.reduce((sum, l) => sum + Number(l.ordered_quantity || 0) * Number(l.unit_cost || 0), 0), [lines]);
  const total = subtotal - Number(discount || 0) - lines.reduce((s,l)=>s+Number(l.discount_amount||0),0) + Number(tax || 0) + lines.reduce((s,l)=>s+Number(l.tax_amount||0),0) + Number(charges || 0);
  const filteredOrders = orders.filter((order) => {
    const supplierName = suppliers.find((supplier) => supplier.id === order.supplier_id)?.supplier_name || "";
    return `${order.purchase_number} ${supplierName}`.toLowerCase().includes(historySearch.toLowerCase()) && (historyStatus === "All statuses" || order.status === historyStatus);
  });
  function clearForm() { setEditingId(null); setSupplierId(""); setExpectedDate(""); setDiscount("0"); setTax("0"); setCharges("0"); setNotes(""); setLines([{ ...emptyLine }]); }
  async function saveDraft(event: FormEvent) {
    event.preventDefault(); if (!isAdmin) return;
    const data = lines.filter((l) => l.inventory_item_id).map((l) => ({ inventory_item_id: Number(l.inventory_item_id), supplier_inventory_item_id: l.supplier_inventory_item_id || null, item_description: l.item_description.trim(), ordered_quantity: Number(l.ordered_quantity), purchase_unit: l.purchase_unit.trim(), inventory_units_per_purchase_unit: Number(l.conversion), unit_cost: Number(l.unit_cost), discount_amount: Number(l.discount_amount || 0), tax_amount: Number(l.tax_amount || 0) }));
    if (!supplierId || !data.length || data.some((l) => !Number.isFinite(l.ordered_quantity) || l.ordered_quantity <= 0 || !Number.isFinite(l.inventory_units_per_purchase_unit) || l.inventory_units_per_purchase_unit <= 0 || !Number.isFinite(l.unit_cost) || l.unit_cost < 0)) { setError("Choose a supplier and enter valid item quantities, conversions and costs."); return; }
    setBusy(true); setError(""); setNotice("");
    const { data: id, error: saveError } = await supabase.rpc("save_purchase_order", { p_purchase_order_id: editingId, p_supplier_id: supplierId, p_order_date: orderDate, p_expected_delivery_date: expectedDate || null, p_discount_amount: Number(discount || 0), p_tax_amount: Number(tax || 0), p_additional_charges: Number(charges || 0), p_notes: notes.trim() || null, p_items: data });
    setBusy(false); if (saveError) { setError(saveError.message); return; }
    setNotice(`Draft ${editingId ? "updated" : "created"}: ${id}`); clearForm(); await load();
  }
  async function editDraft(order: Order) {
    const linesForOrder = orderLines[order.id] || [];
    setEditingId(order.id); setSupplierId(order.supplier_id); setOrderDate(order.order_date); setExpectedDate(order.expected_delivery_date || ""); setDiscount(String(order.discount_amount)); setTax(String(order.tax_amount)); setCharges(String(order.additional_charges)); setNotes(order.notes || "");
    setLines(linesForOrder.map((l) => ({ inventory_item_id: String(l.inventory_item_id), supplier_inventory_item_id: l.supplier_inventory_item_id || "", item_description: l.item_description, ordered_quantity: String(l.ordered_quantity), purchase_unit: l.purchase_unit, inventory_unit: l.inventory_unit, conversion: String(l.inventory_units_per_purchase_unit), unit_cost: String(l.unit_cost), discount_amount: String(l.discount_amount || 0), tax_amount: String(l.tax_amount || 0) }))); window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function changeStatus(order: Order, status: "Sent" | "Cancelled") { setError(""); const { error: rpcError } = await supabase.rpc("set_purchase_order_status", { p_purchase_order_id: order.id, p_status: status }); if (rpcError) setError(rpcError.message); else { setNotice(`Purchase order ${status.toLowerCase()}.`); await load(); } }
  async function reverseReceipt(receipt: Receipt) {
    if (!isAdmin || receipt.status !== "Posted") return;
    const reason = window.prompt(`Reason for reversing receipt ${receipt.receipt_number}:`);
    if (reason === null) return;
    if (!reason.trim()) { setError("A reason is required to reverse a receipt."); return; }
    if (!window.confirm(`Reverse ${receipt.receipt_number}? This will remove only its accepted quantity from current stock. It will be blocked if stock history is inconsistent or insufficient.`)) return;
    setBusy(true); setError("");
    const { error: reversalError } = await supabase.rpc("reverse_purchase_receipt", { p_receipt_id: receipt.id, p_reason: reason.trim() });
    setBusy(false);
    if (reversalError) setError(reversalError.message);
    else { setNotice(`Receipt ${receipt.receipt_number} reversed and recorded in the stock ledger.`); await load(); }
  }
  function beginReceive(order: Order) {
    receiptKey.current = crypto.randomUUID();
    setReceivingId(order.id); setInvoice({ number: "", date: new Date().toISOString().slice(0,10), total: "" });
    setReceiveLines(Object.fromEntries((orderLines[order.id] || []).map((l) => [l.id, { delivered: "", accepted: "", cost: String(l.unit_cost), rejection: "" }])));
  }
  async function postReceipt(event: FormEvent) {
    event.preventDefault(); if (!receivingId) return;
    const items = Object.entries(receiveLines).map(([id, row]) => { const delivered=Number(row.delivered||0), accepted=Number(row.accepted||0); return { purchase_order_item_id:id,delivered_quantity:delivered,accepted_quantity:accepted,rejected_quantity:delivered-accepted,landed_unit_cost:Number(row.cost||0),rejection_reason:row.rejection||null }; }).filter((r)=>r.delivered_quantity>0);
    if (!items.length || items.some((r)=>r.accepted_quantity<0||r.accepted_quantity>r.delivered_quantity)) { setError("Enter at least one received line. Accepted quantity must not exceed delivered quantity."); return; }
    setBusy(true); setError(""); receiptKey.current ||= crypto.randomUUID(); const { error: rpcError } = await supabase.rpc("post_purchase_receipt", { p_purchase_order_id: receivingId, p_idempotency_key: receiptKey.current, p_received_at: new Date().toISOString(), p_invoice_number: invoice.number.trim() || null, p_invoice_date: invoice.date || null, p_invoice_total: invoice.total === "" ? null : Number(invoice.total), p_notes: null, p_items: items });
    setBusy(false); if (rpcError) { setError(rpcError.message); return; }
    receiptKey.current = null; setReceivingId(null); setNotice("Receipt posted. Accepted stock and weighted-average costs were updated atomically."); await load();
  }
  function printOrder(order: Order) { setPrintSelection(order); setNotice(`Print dialog opened for ${order.purchase_number}.`); }

  return <main className="min-h-screen bg-[#F7F3E8] p-4 text-[#28291F] sm:p-6 lg:p-8"><div className="mx-auto max-w-7xl"><div className="purchase-order-screen"><PageHeading title="Purchases" subtitle="Create supplier orders, record partial deliveries, and post stock receipts." />
    {error&&<p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice&&<p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {isAdmin&&<section className="rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm"><h2 className="text-xl font-bold">{editingId?"Edit draft purchase order":"New purchase order"}</h2><form onSubmit={saveDraft} className="mt-4 space-y-4"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><label className="text-sm">Supplier *<select required value={supplierId} onChange={(e)=>setSupplierId(e.target.value)} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5"><option value="">Select supplier</option>{suppliers.filter((s)=>s.is_active).map((s)=><option key={s.id} value={s.id}>{s.supplier_name}</option>)}</select></label><label className="text-sm">Order date<input type="date" value={orderDate} onChange={(e)=>setOrderDate(e.target.value)} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5" /></label><label className="text-sm">Expected delivery<input type="date" value={expectedDate} onChange={(e)=>setExpectedDate(e.target.value)} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5" /></label><label className="text-sm">Additional charges<input type="number" min="0" step="0.01" value={charges} onChange={(e)=>setCharges(e.target.value)} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5" /></label></div>
      {lines.map((line,index)=><div key={index} className="grid gap-3 rounded-xl border border-[#596333]/15 p-3 md:grid-cols-4"><select value={line.inventory_item_id} onChange={(e)=>chooseInventory(index,e.target.value)} className="rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5 text-sm"><option value="">Choose inventory item</option>{inventory.map((i)=><option key={i.id} value={i.id}>{i.item_name} · {i.quantity} {i.unit} available</option>)}</select><input required placeholder="Description" value={line.item_description} onChange={(e)=>updateLine(index,"item_description",e.target.value)} className="rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5 text-sm" /><div className="grid grid-cols-2 gap-2"><input required type="number" min="0.0001" step="0.0001" placeholder="Qty" value={line.ordered_quantity} onChange={(e)=>updateLine(index,"ordered_quantity",e.target.value)} className="rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5 text-sm" /><input required placeholder="Purchase unit" value={line.purchase_unit} onChange={(e)=>updateLine(index,"purchase_unit",e.target.value)} className="rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5 text-sm" /></div><div className="grid grid-cols-2 gap-2"><input required type="number" min="0.000001" step="0.000001" title="Inventory units per purchase unit" placeholder={`Conversion (${line.inventory_unit || "inventory units"})`} value={line.conversion} onChange={(e)=>updateLine(index,"conversion",e.target.value)} className="rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5 text-sm" /><input required type="number" min="0" step="0.0001" placeholder="Unit cost" value={line.unit_cost} onChange={(e)=>updateLine(index,"unit_cost",e.target.value)} className="rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5 text-sm" /></div><div className="grid grid-cols-2 gap-2"><input type="number" min="0" step="0.01" placeholder="Line discount" value={line.discount_amount} onChange={(e)=>updateLine(index,"discount_amount",e.target.value)} className="rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5 text-sm" /><input type="number" min="0" step="0.01" placeholder="Line tax" value={line.tax_amount} onChange={(e)=>updateLine(index,"tax_amount",e.target.value)} className="rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5 text-sm" /></div><p className="self-center text-xs text-[#6A695A]">1 {line.purchase_unit || "purchase unit"} = {line.conversion || "1"} {line.inventory_unit || "inventory units"}</p><button type="button" disabled={lines.length===1} onClick={()=>setLines((all)=>all.filter((_,i)=>i!==index))} className="justify-self-start rounded-lg border border-red-600/20 px-3 py-2 text-xs text-red-800 disabled:opacity-40">Remove line</button></div>)}
      <div className="flex flex-wrap gap-2"><button type="button" onClick={()=>setLines((old)=>[...old,{...emptyLine}])} className="rounded-xl border border-[#596333]/30 px-4 py-3 text-sm font-semibold">Add item</button><label className="text-sm">Order discount<input type="number" min="0" step="0.01" value={discount} onChange={(e)=>setDiscount(e.target.value)} className="ml-2 w-28 rounded-lg border border-[#596333]/25 bg-white px-2 py-2" /></label><label className="text-sm">Order tax<input type="number" min="0" step="0.01" value={tax} onChange={(e)=>setTax(e.target.value)} className="ml-2 w-28 rounded-lg border border-[#596333]/25 bg-white px-2 py-2" /></label><label className="min-w-52 flex-1 text-sm">Notes<input value={notes} onChange={(e)=>setNotes(e.target.value)} className="ml-2 w-3/4 rounded-lg border border-[#596333]/25 bg-white px-2 py-2" /></label><div className="ml-auto self-center text-right text-sm">Subtotal {money(subtotal)} · Estimated total <strong>{money(total)}</strong></div><button disabled={busy} className="rounded-xl bg-[#596333] px-5 py-3 text-sm font-bold text-white">{busy?"Saving…":"Save draft"}</button>{editingId&&<button type="button" onClick={clearForm} className="rounded-xl border px-4 py-3 text-sm">Cancel edit</button>}</div></form></section>}
    <section className="mt-6 rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-bold">Purchase history</h2><p className="text-sm text-[#6A695A]">Amounts become payable only when receipts are posted.</p></div><p className="mt-2 text-xs text-[#6A695A]">Latest 200 orders loaded.</p><div className="mt-4 flex flex-wrap gap-2"><input value={historySearch} onChange={(e)=>{ setHistorySearch(e.target.value); setHistoryLimit(10); }} placeholder="Search purchase number or supplier" className="min-w-56 flex-1 rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5 text-sm" /><select value={historyStatus} onChange={(e)=>{ setHistoryStatus(e.target.value); setHistoryLimit(10); }} className="rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5 text-sm"><option>All statuses</option>{["Draft","Sent","Partially Received","Received","Cancelled"].map((status)=><option key={status}>{status}</option>)}</select></div><div className="mt-4 space-y-3">{filteredOrders.length?filteredOrders.slice(0,historyLimit).map((order)=><article key={order.id} className="rounded-xl border border-[#596333]/15 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><strong>{order.purchase_number}</strong><span className="rounded-full bg-[#596333]/10 px-2.5 py-1 text-xs font-semibold">{order.status}</span></div><p className="mt-1 text-sm text-[#6A695A]">{suppliers.find((s)=>s.id===order.supplier_id)?.supplier_name||"Supplier"} · {order.order_date}{order.expected_delivery_date?` · Expected ${order.expected_delivery_date}`:""}</p><p className="mt-2 text-sm">{money(order.grand_total)} · {orderLines[order.id]?.length||0} line(s)</p></div><div className="flex flex-wrap gap-2">{isAdmin&&order.status==="Draft"&&<><button onClick={()=>void editDraft(order)} className="rounded-lg border px-3 py-2 text-xs font-semibold">Edit draft</button><button onClick={()=>void changeStatus(order,"Sent")} className="rounded-lg bg-[#596333] px-3 py-2 text-xs font-bold text-white">Mark sent</button><button onClick={()=>void changeStatus(order,"Cancelled")} className="rounded-lg border border-red-600/20 px-3 py-2 text-xs text-red-800">Cancel</button></>}{isAdmin&&order.status==="Sent"&&<button onClick={()=>void changeStatus(order,"Cancelled")} className="rounded-lg border border-red-600/20 px-3 py-2 text-xs text-red-800">Cancel</button>}{["Sent","Partially Received"].includes(order.status)&&<button onClick={()=>beginReceive(order)} className="rounded-lg bg-[#9f1d48] px-3 py-2 text-xs font-bold text-white">Receive stock</button>}<button onClick={()=>printOrder(order)} className="rounded-lg border px-3 py-2 text-xs font-semibold">Print</button></div></div><div className="mt-3 overflow-x-auto"><table className="w-full min-w-[560px] text-left text-xs"><thead className="text-[#6A695A]"><tr><th className="py-2">Item</th><th>Ordered</th><th>Accepted</th><th>Rejected</th><th>Outstanding</th><th>Cost / purchase unit</th></tr></thead><tbody>{(orderLines[order.id]||[]).map((line)=><tr key={line.id} className="border-t border-[#596333]/10"><td className="py-2">{line.item_description}</td><td>{line.ordered_quantity} {line.purchase_unit}</td><td>{line.accepted_quantity}</td><td>{line.rejected_quantity}</td><td>{Number(line.ordered_quantity)-Number(line.delivered_quantity)}</td><td>{money(line.unit_cost)}</td></tr>)}</tbody></table></div>{receipts.filter((receipt)=>receipt.purchase_order_id===order.id).map((receipt)=>{const reversal=reversals.find((entry)=>entry.receipt_id===receipt.id);return <div key={receipt.id} className="mt-3 flex flex-wrap items-start justify-between gap-3 rounded-xl bg-[#F7F3E8] p-3 text-sm"><div><strong>{receipt.receipt_number}</strong><span className="ml-2 rounded-full bg-[#596333]/10 px-2 py-1 text-xs">{receipt.status}</span><p className="mt-1 text-xs text-[#6A695A]">{new Date(receipt.received_at).toLocaleString()} · Invoice {receipt.supplier_invoice_number||"—"} · Total {receipt.supplier_invoice_total===null?"Line costs":money(receipt.supplier_invoice_total)} (allocated across accepted lines)</p>{reversal&&<p className="mt-1 text-xs text-[#9f1d48]">Reversed {new Date(reversal.reversed_at).toLocaleString()} · {reversal.reason}</p>}</div>{isAdmin&&receipt.status==="Posted"&&<button disabled={busy} onClick={()=>void reverseReceipt(receipt)} className="rounded-lg border border-red-600/25 px-3 py-2 text-xs font-semibold text-red-800 disabled:opacity-50">Reverse receipt</button>}</div>})}</article>):<p className="rounded-xl bg-[#F7F3E8] p-6 text-sm text-[#6A695A]">No purchase orders yet. Add a supplier, then create a draft order.</p>}{filteredOrders.length>historyLimit&&<div className="pt-2 text-center"><button type="button" onClick={()=>setHistoryLimit((count)=>count+10)} className="rounded-lg border border-[#596333]/30 px-5 py-2.5 text-sm font-semibold hover:bg-[#E7E1D0]">See more ({filteredOrders.length-historyLimit} remaining)</button></div>}</div></section>
    {receivingId&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3"><form onSubmit={postReceipt} className="max-h-[92dvh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-white/50 bg-[#FCFAF2] p-5 shadow-2xl"><div className="flex justify-between"><div><h2 className="text-xl font-bold">Receive delivery</h2><p className="mt-1 text-sm text-[#6A695A]">Only accepted quantities increase stock. Record actual landed cost per purchase unit.</p></div><button type="button" onClick={()=>{ if (!busy) setReceivingId(null); }} disabled={busy} aria-label="Close" className="text-xl">×</button></div><div className="mt-4 grid gap-3 sm:grid-cols-3"><label className="text-sm">Supplier invoice #<input value={invoice.number} onChange={(e)=>setInvoice({...invoice,number:e.target.value})} className="mt-1 w-full rounded-lg border px-3 py-2" /></label><label className="text-sm">Invoice date<input type="date" value={invoice.date} onChange={(e)=>setInvoice({...invoice,date:e.target.value})} className="mt-1 w-full rounded-lg border px-3 py-2" /></label><label className="text-sm">Invoice total (optional)<input type="number" min="0" step="0.01" value={invoice.total} onChange={(e)=>setInvoice({...invoice,total:e.target.value})} className="mt-1 w-full rounded-lg border px-3 py-2" /><span className="mt-1 block text-xs text-[#6A695A]">Allocated across accepted items in proportion to their landed line costs.</span></label></div><div className="mt-4 space-y-3">{(orderLines[receivingId]||[]).filter((l)=>Number(l.ordered_quantity)>Number(l.delivered_quantity)).map((line)=>{const row=receiveLines[line.id]||{delivered:"",accepted:"",cost:String(line.unit_cost),rejection:""}; return <div key={line.id} className="rounded-xl border border-[#596333]/15 p-3"><strong className="text-sm">{line.item_description}</strong><p className="text-xs text-[#6A695A]">Outstanding: {Number(line.ordered_quantity)-Number(line.delivered_quantity)} {line.purchase_unit}</p><div className="mt-2 grid gap-2 sm:grid-cols-4"><label className="text-xs">Delivered<input type="number" min="0" max={Number(line.ordered_quantity)-Number(line.delivered_quantity)} step="0.0001" value={row.delivered} onChange={(e)=>setReceiveLines({...receiveLines,[line.id]:{...row,delivered:e.target.value,accepted:row.accepted||e.target.value}})} className="mt-1 w-full rounded-lg border px-2 py-2" /></label><label className="text-xs">Accepted<input type="number" min="0" max={row.delivered||undefined} step="0.0001" value={row.accepted} onChange={(e)=>setReceiveLines({...receiveLines,[line.id]:{...row,accepted:e.target.value}})} className="mt-1 w-full rounded-lg border px-2 py-2" /></label><label className="text-xs">Landed cost / purchase unit<input type="number" min="0" step="0.0001" value={row.cost} onChange={(e)=>setReceiveLines({...receiveLines,[line.id]:{...row,cost:e.target.value}})} className="mt-1 w-full rounded-lg border px-2 py-2" /></label><label className="text-xs">Rejected reason (if any)<input value={row.rejection} onChange={(e)=>setReceiveLines({...receiveLines,[line.id]:{...row,rejection:e.target.value}})} className="mt-1 w-full rounded-lg border px-2 py-2" /></label></div></div>;})}</div><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={()=>{ if (!busy) setReceivingId(null); }} disabled={busy} className="rounded-xl border px-4 py-3 text-sm">Close</button><button disabled={busy} className="rounded-xl bg-[#9f1d48] px-5 py-3 text-sm font-bold text-white">{busy?"Posting…":"Post receipt"}</button></div></form></div>}
    </div>
    {printSelection && (() => {
      const supplier = suppliers.find((entry) => entry.id === printSelection.supplier_id);
      const printLines = orderLines[printSelection.id] || [];
      return <section id="purchase-order-print-document" aria-hidden="true">
        <header className="po-print-header">
          <div><h1>{printRestaurant?.restaurant_name || "Restaurant"}</h1>{printRestaurant?.receipt_address && <p>{printRestaurant.receipt_address}</p>}{printRestaurant?.receipt_phone && <p>Phone: {printRestaurant.receipt_phone}</p>}</div>
          <div className="po-print-title"><p>PURCHASE ORDER</p><h2>{printSelection.purchase_number}</h2><span>{printSelection.status}</span></div>
        </header>
        <div className="po-print-details">
          <section><h3>Supplier</h3><strong>{supplier?.supplier_name || "Supplier"}</strong>{supplier?.contact_person && <p>Attn: {supplier.contact_person}</p>}{supplier?.address && <p>{supplier.address}</p>}{supplier?.phone && <p>Phone: {supplier.phone}</p>}{supplier?.email && <p>Email: {supplier.email}</p>}</section>
          <section><h3>Order details</h3><p><strong>Order date:</strong> {printSelection.order_date}</p><p><strong>Expected delivery:</strong> {printSelection.expected_delivery_date || "Not specified"}</p></section>
        </div>
        <table className="po-print-table"><thead><tr><th>Item</th><th>Quantity</th><th>Unit</th><th>Unit price</th><th>Discount</th><th>Tax</th><th>Line total</th></tr></thead><tbody>
          {printLines.map((line) => <tr key={line.id}><td>{line.item_description}</td><td>{Number(line.ordered_quantity).toLocaleString()}</td><td>{line.purchase_unit}</td><td>{money(line.unit_cost)}</td><td>{money(line.discount_amount)}</td><td>{money(line.tax_amount)}</td><td>{money(Number(line.ordered_quantity) * Number(line.unit_cost) - Number(line.discount_amount || 0) + Number(line.tax_amount || 0))}</td></tr>)}
          {!printLines.length && <tr><td colSpan={7}>No items recorded.</td></tr>}
        </tbody></table>
        <div className="po-print-summary"><p><span>Subtotal</span><strong>{money(printSelection.subtotal)}</strong></p><p><span>Discount</span><strong>− {money(printSelection.discount_amount)}</strong></p><p><span>Tax</span><strong>{money(printSelection.tax_amount)}</strong></p><p><span>Additional charges</span><strong>{money(printSelection.additional_charges)}</strong></p><p className="po-print-grand-total"><span>Grand total</span><strong>{money(printSelection.grand_total)}</strong></p></div>
        {printSelection.notes && <section className="po-print-notes"><h3>Notes</h3><p>{printSelection.notes}</p></section>}
        {printRestaurant?.receipt_footer && <footer>{printRestaurant.receipt_footer}</footer>}
      </section>;
    })()}
    <style jsx global>{`#purchase-order-print-document{display:none}@media print{@page{size:A4;margin:0}html,body{width:210mm!important;min-height:297mm!important;margin:0!important;padding:0!important;background:#fff!important}main{min-height:0!important;padding:0!important;background:#fff!important}.purchase-order-screen{display:none!important}body *{visibility:hidden!important}#purchase-order-print-document{display:block!important;visibility:visible!important;position:relative!important;inset:auto!important;z-index:auto!important;box-sizing:border-box!important;width:210mm!important;min-height:297mm!important;margin:0 auto!important;padding:14mm!important;background:#fff!important;color:#111!important;font:10pt/1.45 Arial,sans-serif!important}#purchase-order-print-document *{visibility:visible!important;box-sizing:border-box!important;color:#111!important}.po-print-header{display:flex;justify-content:space-between;gap:18mm;border-bottom:2px solid #333;padding-bottom:8mm}.po-print-header h1{margin:0;font-size:20pt}.po-print-header p,.po-print-details p{margin:2mm 0}.po-print-title{text-align:right}.po-print-title p{margin:0;font-size:9pt;letter-spacing:1.5pt}.po-print-title h2{margin:2mm 0;font-size:16pt}.po-print-title span{font-size:9pt;text-transform:uppercase}.po-print-details{display:grid;grid-template-columns:1fr 1fr;gap:12mm;margin:9mm 0}.po-print-details h3,.po-print-notes h3{margin:0 0 3mm;font-size:10pt;text-transform:uppercase;letter-spacing:.7pt}.po-print-table{width:100%;border-collapse:collapse;margin-top:4mm}.po-print-table th,.po-print-table td{padding:3mm 2mm;border-bottom:1px solid #ccc;text-align:left}.po-print-table th{border-bottom:2px solid #555;font-size:9pt}.po-print-table th:nth-child(n+2),.po-print-table td:nth-child(n+2){text-align:right}.po-print-summary{width:78mm;margin:7mm 0 0 auto}.po-print-summary p{display:flex;justify-content:space-between;gap:5mm;margin:2mm 0}.po-print-grand-total{border-top:2px solid #333;padding-top:3mm;font-size:12pt}.po-print-notes{margin-top:10mm}.po-print-notes p{white-space:pre-wrap}.po-print-header,.po-print-details,.po-print-table,.po-print-summary,.po-print-notes{break-inside:avoid}#purchase-order-print-document footer{margin-top:12mm;padding-top:4mm;border-top:1px solid #ccc;text-align:center}}`}</style>
  </div></main>;
}
