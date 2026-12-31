"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import PageHeading from "@/components/page-heading";
import { createClient } from "@/lib/supabase-browser";

type Supplier = { id: string; supplier_name: string; contact_person: string | null; phone: string | null; email: string | null; address: string | null; tax_registration_number: string | null; notes: string | null; is_active: boolean; created_at: string };
type InventoryItem = { id: number; item_name: string; unit: string; cost_per_unit: number };
type SupplierItem = { id: string; supplier_id: string; inventory_item_id: number; supplier_item_name: string | null; purchase_unit: string; inventory_units_per_purchase_unit: number; last_purchase_unit_cost: number | null; is_preferred: boolean };
type PurchaseSummary = { purchase_order_id: string; purchase_number: string; supplier_id: string; supplier_name: string; order_date: string; status: string; received_amount: number; paid_amount: number; outstanding_amount: number };
const supabase = createClient();
const blank = { supplier_name: "", contact_person: "", phone: "", email: "", address: "", tax_registration_number: "", notes: "" };

export default function SuppliersClient() {
  const [rows, setRows] = useState<Supplier[]>([]);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [links, setLinks] = useState<SupplierItem[]>([]);
  const [summary, setSummary] = useState<Record<string, { total_purchases: number; total_paid: number; outstanding_balance: number }>>({});
  const [purchaseHistory, setPurchaseHistory] = useState<PurchaseSummary[]>([]);
  const [form, setForm] = useState(blank);
  const [editing, setEditing] = useState<string | null>(null);
  const [selected, setSelected] = useState<string>("");
  const [search, setSearch] = useState("");
  const [linkForm, setLinkForm] = useState({ inventory_item_id: "", supplier_item_name: "", purchase_unit: "", conversion: "1", cost: "", preferred: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(""); const [historyLimit, setHistoryLimit] = useState(10);
  const load = useCallback(async () => {
    setError("");
    const [supplierResult, inventoryResult, summaryResult, purchaseResult] = await Promise.all([
      supabase.from("suppliers").select("id,supplier_name,contact_person,phone,email,address,tax_registration_number,notes,is_active,created_at").order("supplier_name"),
      supabase.from("inventory").select("id,item_name,unit,cost_per_unit").order("item_name"),
      supabase.rpc("supplier_account_summary"),
      supabase.rpc("supplier_purchase_report", { p_from: null, p_to: null }),
    ]);
    if (supplierResult.error) setError(supplierResult.error.message);
    else { setRows((supplierResult.data || []) as Supplier[]); if (!selected && supplierResult.data?.[0]) setSelected(supplierResult.data[0].id); }
    if (inventoryResult.error) setError((old) => old || inventoryResult.error.message);
    else setItems((inventoryResult.data || []) as InventoryItem[]);
    if (!summaryResult.error) setSummary(Object.fromEntries((summaryResult.data || []).map((r: { supplier_id: string; total_purchases: number; total_paid: number; outstanding_balance: number }) => [r.supplier_id, r])));
    if (purchaseResult.error) setError((old) => old || purchaseResult.error.message); else setPurchaseHistory((purchaseResult.data || []) as PurchaseSummary[]);
  }, [selected]);
  const loadLinks = useCallback(async () => {
    if (!selected) { setLinks([]); return; }
    const { data, error: queryError } = await supabase.from("supplier_inventory_items").select("id,supplier_id,inventory_item_id,supplier_item_name,purchase_unit,inventory_units_per_purchase_unit,last_purchase_unit_cost,is_preferred").eq("supplier_id", selected).order("is_preferred", { ascending: false });
    if (queryError) setError(queryError.message); else setLinks((data || []) as SupplierItem[]);
  }, [selected]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);
  useEffect(() => { const timer = window.setTimeout(() => { void loadLinks(); }, 0); return () => window.clearTimeout(timer); }, [loadLinks]);
  const filtered = useMemo(() => rows.filter((r) => `${r.supplier_name} ${r.contact_person || ""} ${r.phone || ""} ${r.email || ""}`.toLowerCase().includes(search.toLowerCase())), [rows, search]);
  const activeSupplier = rows.find((r) => r.id === selected);

  function beginEdit(row: Supplier) {
    setEditing(row.id);
    setForm({ supplier_name: row.supplier_name, contact_person: row.contact_person || "", phone: row.phone || "", email: row.email || "", address: row.address || "", tax_registration_number: row.tax_registration_number || "", notes: row.notes || "" });
  }
  async function saveSupplier(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    const payload = { supplier_name: form.supplier_name.trim(), contact_person: form.contact_person.trim() || null, phone: form.phone.trim() || null, email: form.email.trim() || null, address: form.address.trim() || null, tax_registration_number: form.tax_registration_number.trim() || null, notes: form.notes.trim() || null, updated_at: new Date().toISOString() };
    const result = editing ? await supabase.from("suppliers").update(payload).eq("id", editing) : await supabase.from("suppliers").insert(payload);
    setBusy(false);
    if (result.error) { setError(result.error.message); return; }
    setNotice(editing ? "Supplier updated." : "Supplier added."); setEditing(null); setForm(blank); await load();
  }
  async function toggleActive(row: Supplier) {
    setError(""); const { error: updateError } = await supabase.from("suppliers").update({ is_active: !row.is_active, updated_at: new Date().toISOString() }).eq("id", row.id);
    if (updateError) setError(updateError.message); else { setNotice(row.is_active ? "Supplier deactivated. Purchase history remains available." : "Supplier activated."); await load(); }
  }
  async function saveSupplierItem(event: FormEvent) {
    event.preventDefault(); if (!selected || !linkForm.inventory_item_id) return;
    const conversion = Number(linkForm.conversion); const cost = linkForm.cost === "" ? null : Number(linkForm.cost);
    if (!Number.isFinite(conversion) || conversion <= 0 || (cost !== null && (!Number.isFinite(cost) || cost < 0))) { setError("Enter a positive unit conversion and a valid optional cost."); return; }
    setBusy(true); setError("");
    const { error: saveError } = await supabase.from("supplier_inventory_items").upsert({ supplier_id: selected, inventory_item_id: Number(linkForm.inventory_item_id), supplier_item_name: linkForm.supplier_item_name.trim() || null, purchase_unit: linkForm.purchase_unit.trim(), inventory_units_per_purchase_unit: conversion, last_purchase_unit_cost: cost, is_preferred: linkForm.preferred, updated_at: new Date().toISOString() }, { onConflict: "restaurant_id,supplier_id,inventory_item_id" });
    setBusy(false); if (saveError) setError(saveError.message); else { setLinkForm({ inventory_item_id: "", supplier_item_name: "", purchase_unit: "", conversion: "1", cost: "", preferred: false }); setNotice("Supplier item association saved."); await loadLinks(); }
  }
  async function removeSupplierItem(id: string) {
    if (!window.confirm("Remove this supplier-item association? Existing purchase history will remain.")) return;
    const { error: deleteError } = await supabase.from("supplier_inventory_items").delete().eq("id", id);
    if (deleteError) setError(deleteError.message); else await loadLinks();
  }

  return <main className="min-h-screen bg-[#F7F3E8] p-4 text-[#28291F] sm:p-6 lg:p-8"><div className="mx-auto max-w-7xl">
    <PageHeading title="Suppliers" subtitle="Manage suppliers and their inventory item units." />
    {error && <p role="alert" className="mb-4 rounded-xl border border-red-600/25 bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice && <p role="status" className="mb-4 rounded-xl border border-emerald-700/20 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    <div className="grid gap-6 xl:grid-cols-[0.8fr_1.2fr]"><section className="rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm">
      <h2 className="text-lg font-bold">{editing ? "Edit supplier" : "Add supplier"}</h2>
      <form onSubmit={saveSupplier} className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="sm:col-span-2 text-sm">Supplier name *<input required maxLength={160} value={form.supplier_name} onChange={(e) => setForm({ ...form, supplier_name: e.target.value })} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5" /></label>
        <label className="text-sm">Contact person<input value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5" /></label>
        <label className="text-sm">Phone<input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5" /></label>
        <label className="text-sm">Email<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5" /></label>
        <label className="text-sm">Tax / registration no.<input value={form.tax_registration_number} onChange={(e) => setForm({ ...form, tax_registration_number: e.target.value })} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5" /></label>
        <label className="sm:col-span-2 text-sm">Address<textarea value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} rows={2} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5" /></label>
        <label className="sm:col-span-2 text-sm">Notes<textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5" /></label>
        <div className="sm:col-span-2 flex gap-2"><button disabled={busy} className="rounded-xl bg-[#596333] px-4 py-3 text-sm font-bold text-white disabled:opacity-50">{busy ? "Saving…" : editing ? "Save supplier" : "Add supplier"}</button>{editing && <button type="button" onClick={() => { setEditing(null); setForm(blank); }} className="rounded-xl border border-[#596333]/30 px-4 py-3 text-sm">Cancel</button>}</div>
      </form>
    </section><section className="rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">Supplier directory</h2><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search suppliers" className="rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5 text-sm" /></div>
      <div className="mt-4 space-y-3">{filtered.length ? filtered.map((row) => { const s = summary[row.id]; return <article key={row.id} className={`rounded-xl border p-4 ${selected === row.id ? "border-[#9f1d48]/50 bg-[#9f1d48]/5" : "border-[#596333]/15"}`}><div className="flex flex-wrap items-start justify-between gap-3"><button onClick={() => { setSelected(row.id); setHistoryLimit(10); }} className="text-left"><strong>{row.supplier_name}</strong><span className={`ml-2 rounded-full px-2 py-1 text-[10px] font-bold ${row.is_active ? "bg-emerald-100 text-emerald-800" : "bg-stone-200 text-stone-600"}`}>{row.is_active ? "Active" : "Inactive"}</span><p className="mt-1 text-xs text-[#6A695A]">{row.contact_person || ""} {row.phone ? `· ${row.phone}` : ""} {row.email ? `· ${row.email}` : ""}</p></button><div className="flex gap-2"><button onClick={() => beginEdit(row)} className="rounded-lg border border-[#596333]/25 px-3 py-2 text-xs font-semibold">Edit</button><button onClick={() => void toggleActive(row)} className="rounded-lg border border-[#9f1d48]/25 px-3 py-2 text-xs font-semibold text-[#9f1d48]">{row.is_active ? "Deactivate" : "Activate"}</button></div></div><div className="mt-3 grid grid-cols-3 gap-2 text-xs"><p>Purchases<strong className="mt-1 block">Rs. {Number(s?.total_purchases || 0).toFixed(2)}</strong></p><p>Paid<strong className="mt-1 block">Rs. {Number(s?.total_paid || 0).toFixed(2)}</strong></p><p>Due<strong className="mt-1 block">Rs. {Number(s?.outstanding_balance || 0).toFixed(2)}</strong></p></div></article>; }) : <p className="rounded-xl bg-[#F7F3E8] p-6 text-sm text-[#6A695A]">No suppliers match your search yet.</p>}</div></section></div>
    <section className="mt-6 rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm"><h2 className="text-lg font-bold">Supplier inventory items</h2><p className="mt-1 text-sm text-[#6A695A]">Set an explicit conversion, such as 1 case = 12 inventory pieces. Units are never assumed interchangeable.</p>{activeSupplier ? <><p className="mt-3 font-semibold">{activeSupplier.supplier_name}</p><form onSubmit={saveSupplierItem} className="mt-4 grid gap-3 md:grid-cols-3"><select required value={linkForm.inventory_item_id} onChange={(e) => { const item = items.find((i) => String(i.id) === e.target.value); setLinkForm({ ...linkForm, inventory_item_id: e.target.value, purchase_unit: item?.unit || "" }); }} className="rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5 text-sm"><option value="">Choose inventory item</option>{items.map((i) => <option key={i.id} value={i.id}>{i.item_name} ({i.unit})</option>)}</select><input required placeholder="Purchase unit (case, bag…)" value={linkForm.purchase_unit} onChange={(e) => setLinkForm({ ...linkForm, purchase_unit: e.target.value })} className="rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5 text-sm" /><input placeholder="Supplier's item name (optional)" value={linkForm.supplier_item_name} onChange={(e) => setLinkForm({ ...linkForm, supplier_item_name: e.target.value })} className="rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5 text-sm" /><label className="text-sm">Inventory units per purchase unit<input required type="number" min="0.000001" step="0.000001" value={linkForm.conversion} onChange={(e) => setLinkForm({ ...linkForm, conversion: e.target.value })} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5" /></label><label className="text-sm">Last purchase cost (optional)<input type="number" min="0" step="0.0001" value={linkForm.cost} onChange={(e) => setLinkForm({ ...linkForm, cost: e.target.value })} className="mt-1 w-full rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5" /></label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={linkForm.preferred} onChange={(e) => setLinkForm({ ...linkForm, preferred: e.target.checked })} />Preferred supplier</label><button disabled={busy} className="rounded-xl bg-[#596333] px-4 py-3 text-sm font-bold text-white">Save item association</button></form><div className="mt-4 overflow-x-auto"><table className="w-full min-w-[650px] text-left text-sm"><thead><tr className="border-b text-xs text-[#6A695A]"><th className="py-2">Inventory item</th><th>Purchase unit</th><th>Conversion</th><th>Last cost</th><th></th></tr></thead><tbody>{links.map((link) => <tr key={link.id} className="border-b border-[#596333]/10"><td className="py-3">{items.find((i) => i.id === link.inventory_item_id)?.item_name || link.supplier_item_name || "Item"}{link.is_preferred && <span className="ml-2 text-xs text-[#9f1d48]">Preferred</span>}</td><td>{link.purchase_unit}</td><td>{link.inventory_units_per_purchase_unit} {items.find((i) => i.id === link.inventory_item_id)?.unit || "inventory units"}</td><td>{link.last_purchase_unit_cost == null ? "—" : `Rs. ${Number(link.last_purchase_unit_cost).toFixed(2)}`}</td><td className="space-x-3"><button onClick={() => setLinkForm({ inventory_item_id: String(link.inventory_item_id), supplier_item_name: link.supplier_item_name || "", purchase_unit: link.purchase_unit, conversion: String(link.inventory_units_per_purchase_unit), cost: link.last_purchase_unit_cost == null ? "" : String(link.last_purchase_unit_cost), preferred: link.is_preferred })} className="text-xs font-semibold">Edit</button><button onClick={() => void removeSupplierItem(link.id)} className="text-xs font-semibold text-[#9f1d48]">Remove</button></td></tr>)}</tbody></table></div>
      <div className="mt-6"><h3 className="font-bold">Purchase history</h3><div className="mt-2 space-y-2">{purchaseHistory.filter((p) => p.supplier_id === activeSupplier.id).slice(0, historyLimit).map((p) => <div key={p.purchase_order_id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-[#F7F3E8] p-3 text-sm"><span>{p.purchase_number} · {p.order_date} · {p.status}</span><span>Received Rs. {Number(p.received_amount).toFixed(2)} · Paid Rs. {Number(p.paid_amount).toFixed(2)} · Due Rs. {Number(p.outstanding_amount).toFixed(2)}</span></div>)}{!purchaseHistory.some((p) => p.supplier_id === activeSupplier.id)&&<p className="text-sm text-[#6A695A]">No purchase history yet.</p>}{purchaseHistory.filter((p) => p.supplier_id === activeSupplier.id).length > historyLimit && <button type="button" onClick={() => setHistoryLimit((count) => count + 10)} className="w-full rounded-lg border border-[#596333]/30 px-4 py-2.5 text-sm font-semibold hover:bg-[#E7E1D0]">See more</button>}</div></div></> : <p className="mt-3 text-sm text-[#6A695A]">Add or select a supplier to manage its item list.</p>}</section>
  </div></main>;
}
