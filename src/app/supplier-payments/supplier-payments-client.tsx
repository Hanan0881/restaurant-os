"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import PageHeading from "@/components/page-heading";
import { createClient } from "@/lib/supabase-browser";
import { useAppRole } from "@/components/app-role-context";

type Supplier = { id: string; supplier_name: string };
type Purchase = { purchase_order_id: string; purchase_number: string; supplier_id: string; supplier_name: string; status: string; order_date: string; received_amount: number; paid_amount: number; outstanding_amount: number };
type Payment = { id: string; supplier_id: string; purchase_order_id: string; amount: number; payment_method: string; paid_at: string; reference: string | null; notes: string | null; reverses_payment_id: string | null };
const supabase = createClient();

export default function SupplierPaymentsClient() {
  const role = useAppRole();
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [purchaseId, setPurchaseId] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("Cash");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const paymentKey = useRef<string | null>(null); const [payablesLimit, setPayablesLimit] = useState(10); const [paymentsLimit, setPaymentsLimit] = useState(10);
  const load = useCallback(async () => {
    const [s, p, h] = await Promise.all([
      supabase.from("suppliers").select("id,supplier_name").order("supplier_name"),
      supabase.rpc("supplier_purchase_report", { p_from: from || null, p_to: to || null }),
      supabase.from("supplier_payments").select("id,supplier_id,purchase_order_id,amount,payment_method,paid_at,reference,notes,reverses_payment_id").order("paid_at", { ascending: false }).limit(200),
    ]);
    if (s.error) setError(s.error.message); else setSuppliers((s.data || []) as Supplier[]);
    if (p.error) setError((old) => old || p.error.message); else setPurchases((p.data || []) as Purchase[]);
    if (h.error) setError((old) => old || h.error.message); else setPayments((h.data || []) as Payment[]);
  }, [from, to]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);
  const payablePurchases = useMemo(() => purchases.filter((p) => p.supplier_id === supplierId && Number(p.outstanding_amount) > 0), [purchases, supplierId]);
  const selectedPurchase = purchases.find((p) => p.purchase_order_id === purchaseId);
  async function record(event: FormEvent) {
    event.preventDefault(); if (role !== "admin") return;
    const amountValue = Number(amount);
    if (!supplierId || !purchaseId || !Number.isFinite(amountValue) || amountValue <= 0 || amountValue > Number(selectedPurchase?.outstanding_amount || 0)) { setError("Enter a positive payment within the selected purchase's outstanding balance."); return; }
    setBusy(true); setError(""); setNotice("");
    paymentKey.current ||= crypto.randomUUID();
    const { error: rpcError } = await supabase.rpc("record_supplier_payment", { p_supplier_id: supplierId, p_purchase_order_id: purchaseId, p_amount: amountValue, p_method: method, p_paid_at: new Date().toISOString(), p_reference: reference.trim() || null, p_notes: notes.trim() || null, p_idempotency_key: paymentKey.current });
    setBusy(false); if (rpcError) { setError(rpcError.message); return; }
    paymentKey.current = null; setNotice("Payment recorded. The payable balance has been updated."); setAmount(""); setReference(""); setNotes(""); await load();
  }
  async function reverse(payment: Payment) {
    const reason = window.prompt("Reason for reversing this payment:"); if (reason === null) return;
    if (!reason.trim()) { setError("A reason is required to reverse a supplier payment."); return; }
    if (!window.confirm("Post an auditable reversal? The original payment will remain in the ledger.")) return;
    setBusy(true); const { error: rpcError } = await supabase.rpc("reverse_supplier_payment", { p_payment_id: payment.id, p_reason: reason.trim() }); setBusy(false);
    if (rpcError) setError(rpcError.message); else { setNotice("Payment reversal recorded; original entry retained."); await load(); }
  }
  const signedPayments = payments.filter((p) => p.reverses_payment_id === null).reduce((sum, p) => sum + Number(p.amount), 0) - payments.filter((p) => p.reverses_payment_id !== null).reduce((sum, p) => sum + Number(p.amount), 0);
  if (role !== "admin") return <main className="min-h-screen bg-[#F7F3E8] p-6"><div className="mx-auto max-w-3xl rounded-2xl bg-[#FCFAF2] p-6">Supplier payment access is restricted to restaurant administrators.</div></main>;
  return <main className="min-h-screen bg-[#F7F3E8] p-4 text-[#28291F] sm:p-6 lg:p-8"><div className="mx-auto max-w-7xl"><PageHeading title="Supplier Payments" subtitle="Record auditable partial or full payments against received purchases." />
    {error&&<p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice&&<p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    <div className="mb-5 grid gap-3 sm:grid-cols-3"><div className="rounded-2xl border border-[#596333]/15 bg-[#FCFAF2] p-4"><p className="text-xs text-[#6A695A]">Open purchases</p><strong className="mt-2 block text-2xl">{purchases.filter((p)=>Number(p.outstanding_amount)>0).length}</strong></div><div className="rounded-2xl border border-[#596333]/15 bg-[#FCFAF2] p-4"><p className="text-xs text-[#6A695A]">Total received value</p><strong className="mt-2 block text-2xl">Rs. {purchases.reduce((s,p)=>s+Number(p.received_amount||0),0).toFixed(2)}</strong></div><div className="rounded-2xl border border-[#596333]/15 bg-[#FCFAF2] p-4"><p className="text-xs text-[#6A695A]">Net payments in loaded history</p><strong className="mt-2 block text-2xl">Rs. {signedPayments.toFixed(2)}</strong></div></div>
    <section className="rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm"><h2 className="text-xl font-bold">Record payment</h2><p className="mt-1 text-sm text-[#6A695A]">A purchase becomes payable only after a receipt is posted. Each payment is linked to one purchase; multiple payments are supported.</p><form onSubmit={record} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><label className="text-sm">Supplier<select required value={supplierId} onChange={(e)=>{paymentKey.current=null;setSupplierId(e.target.value);setPurchaseId("");}} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-3"><option value="">Choose supplier</option>{suppliers.map((s)=><option key={s.id} value={s.id}>{s.supplier_name}</option>)}</select></label><label className="text-sm">Received purchase<select required value={purchaseId} onChange={(e)=>{paymentKey.current=null;setPurchaseId(e.target.value)}} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-3"><option value="">Choose purchase</option>{payablePurchases.map((p)=><option key={p.purchase_order_id} value={p.purchase_order_id}>{p.purchase_number} · Due Rs. {Number(p.outstanding_amount).toFixed(2)}</option>)}</select></label><label className="text-sm">Payment amount<input required type="number" min="0.01" max={selectedPurchase?.outstanding_amount||undefined} step="0.01" value={amount} onChange={(e)=>{paymentKey.current=null;setAmount(e.target.value)}} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-3" /></label><label className="text-sm">Payment method<select value={method} onChange={(e)=>{paymentKey.current=null;setMethod(e.target.value)}} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-3">{["Cash","Bank Transfer","Card","Cheque","Other"].map((m)=><option key={m}>{m}</option>)}</select></label><label className="text-sm">Payment reference<input value={reference} onChange={(e)=>{paymentKey.current=null;setReference(e.target.value)}} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-3" /></label><label className="text-sm">Notes<input value={notes} onChange={(e)=>{paymentKey.current=null;setNotes(e.target.value)}} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-3" /></label><div className="sm:col-span-2 lg:col-span-3 flex items-center justify-between gap-3"><p className="text-sm text-[#6A695A]">Selected balance: <strong>Rs. {Number(selectedPurchase?.outstanding_amount||0).toFixed(2)}</strong></p><button disabled={busy} className="rounded-xl bg-[#596333] px-5 py-3 text-sm font-bold text-white">{busy?"Saving…":"Record payment"}</button></div></form></section>
    <section className="mt-6 rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm"><div className="flex flex-wrap items-end justify-between gap-3"><h2 className="text-xl font-bold">Purchase payables</h2><div className="flex gap-2"><label className="text-xs">From<input type="date" value={from} onChange={(e)=>setFrom(e.target.value)} className="mt-1 block rounded-lg border px-2 py-2" /></label><label className="text-xs">To<input type="date" value={to} onChange={(e)=>setTo(e.target.value)} className="mt-1 block rounded-lg border px-2 py-2" /></label></div></div><div className="mt-4 overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="text-xs text-[#6A695A]"><tr><th className="py-2">Purchase</th><th>Supplier</th><th>Order date</th><th>Status</th><th>Received</th><th>Paid</th><th>Outstanding</th></tr></thead><tbody>{purchases.slice(0,payablesLimit).map((p)=><tr key={p.purchase_order_id} className="border-t border-[#596333]/10"><td className="py-3 font-semibold">{p.purchase_number}</td><td>{p.supplier_name}</td><td>{p.order_date}</td><td>{p.status}</td><td>Rs. {Number(p.received_amount).toFixed(2)}</td><td>Rs. {Number(p.paid_amount).toFixed(2)}</td><td className="font-bold">Rs. {Number(p.outstanding_amount).toFixed(2)}</td></tr>)}{!purchases.length&&<tr><td colSpan={7} className="py-8 text-center text-[#6A695A]">No received purchases in this date range.</td></tr>}</tbody></table></div>{purchases.length>payablesLimit&&<div className="mt-4 text-center"><button type="button" onClick={()=>setPayablesLimit((count)=>count+10)} className="rounded-lg border border-[#596333]/30 px-5 py-2.5 text-sm font-semibold hover:bg-[#E7E1D0]">See more ({purchases.length-payablesLimit} remaining)</button></div>}</section>
    <section className="mt-6 rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm"><h2 className="text-xl font-bold">Payment history</h2><div className="mt-4 space-y-2">{payments.slice(0,paymentsLimit).map((p)=><article key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#596333]/10 p-3"><div><strong>{suppliers.find((s)=>s.id===p.supplier_id)?.supplier_name||"Supplier"}</strong><p className="text-xs text-[#6A695A]">{p.paid_at.slice(0,16).replace("T"," ")} · {p.payment_method} · {p.reference||"No reference"} {p.reverses_payment_id?"· Reversal":""}</p></div><div className="flex items-center gap-3"><strong>Rs. {Number(p.amount).toFixed(2)}</strong>{!p.reverses_payment_id&&!payments.some((r)=>r.reverses_payment_id===p.id)&&<button disabled={busy} onClick={()=>void reverse(p)} className="rounded-lg border border-red-600/20 px-3 py-2 text-xs font-semibold text-red-800">Reverse</button>}</div></article>)}{!payments.length&&<p className="rounded-xl bg-[#F7F3E8] p-5 text-sm text-[#6A695A]">No supplier payments recorded.</p>}{payments.length>paymentsLimit&&<div className="pt-2 text-center"><button type="button" onClick={()=>setPaymentsLimit((count)=>count+10)} className="rounded-lg border border-[#596333]/30 px-5 py-2.5 text-sm font-semibold hover:bg-[#E7E1D0]">See more ({payments.length-paymentsLimit} remaining)</button></div>}</div></section>
  </div></main>;
}
