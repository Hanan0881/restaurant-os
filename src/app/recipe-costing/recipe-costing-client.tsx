"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import PageHeading from "@/components/page-heading";
import { createClient } from "@/lib/supabase-browser";

type CostRow = { menu_item_id: number; menu_item_name: string; variant_size: string; selling_price: number; recipe_cost: number | null; ingredient_count: number; cost_complete: boolean; gross_profit: number | null; gross_profit_margin: number | null };
type CostHistory = { inventory_item_id: number; item_name: string; unit: string; supplier_name: string; receipt_number: string; supplier_invoice_number: string | null; received_at: string; received_quantity: number; allocated_invoice_amount: number; unit_cost: number; previous_average: number; new_average: number | null; rejected_quantity: number };
type Movement = { id: number; inventory_item_id: number; order_number: string | null; transaction_type: string; quantity_change: number; quantity_before: number; quantity_after: number; unit_cost: number | null; reason: string | null; created_at: string };
type Inventory = { id: number; item_name: string; unit: string; quantity: number; minimum_quantity: number; cost_per_unit: number };
const supabase = createClient();
const movementColumns = "id,inventory_item_id,order_number,transaction_type,quantity_change,quantity_before,quantity_after,unit_cost,reason,created_at";

function movementPage(from: string, to: string, offset: number, orderOnly = false) {
  let query = supabase.from("inventory_transactions").select(movementColumns).order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 20);
  if (from) query = query.gte("created_at", `${from}T00:00:00.000Z`);
  if (to) query = query.lte("created_at", `${to}T23:59:59.999Z`);
  if (orderOnly) query = query.not("order_number", "is", null);
  return query;
}

export default function RecipeCostingClient() {
  const [costs, setCosts] = useState<CostRow[]>([]);
  const [history, setHistory] = useState<CostHistory[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [wastageMovements, setWastageMovements] = useState<Movement[]>([]);
  const [consumption, setConsumption] = useState<Movement[]>([]);
  const [menuCreatedAt, setMenuCreatedAt] = useState<Record<number, string>>({});
  const [visibleCosts, setVisibleCosts] = useState(15); const [historyVisible, setHistoryVisible] = useState(15);
  const [movementsHasMore, setMovementsHasMore] = useState(false);
  const [consumptionHasMore, setConsumptionHasMore] = useState(false);
  const [movementsLoadingMore, setMovementsLoadingMore] = useState(false);
  const [consumptionLoadingMore, setConsumptionLoadingMore] = useState(false);
  const [inventory, setInventory] = useState<Inventory[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setLoading(true); setError("");
    const [costResult, historyResult, inventoryResult, movementResult, consumptionResult, wastageResult] = await Promise.all([
      supabase.rpc("restaurant_recipe_costing_report"),
      supabase.rpc("supplier_cost_history_report", { p_from: from || null, p_to: to || null }),
      supabase.from("inventory").select("id,item_name,unit,quantity,minimum_quantity,cost_per_unit").order("item_name"),
      movementPage(from, to, 0),
      movementPage(from, to, 0, true),
      (() => { let query=supabase.from("inventory_transactions").select(movementColumns).order("created_at",{ascending:false}).limit(500);if(from)query=query.gte("created_at",`${from}T00:00:00.000Z`);if(to)query=query.lte("created_at",`${to}T23:59:59.999Z`);return query; })(),
    ]);
    if (costResult.error) setError(costResult.error.message); else {
      const rows=(costResult.data||[]) as CostRow[];
      setCosts(rows); setVisibleCosts(15);
      const menuIds=[...new Set(rows.map((row)=>row.menu_item_id))];
      if(menuIds.length){const {data:dateRows}=await supabase.from("menu_items").select("id,created_at").in("id",menuIds);if(dateRows)setMenuCreatedAt(Object.fromEntries(dateRows.map((row)=>[Number(row.id),String(row.created_at||"")])));}
    }
    if (historyResult.error) setError((old)=>old||historyResult.error.message); else setHistory((historyResult.data||[]) as CostHistory[]);
    if (inventoryResult.error) setError((old)=>old||inventoryResult.error.message); else setInventory((inventoryResult.data||[]) as Inventory[]);
    if (movementResult.error) setError((old)=>old||movementResult.error.message); else { const rows=(movementResult.data||[]) as Movement[]; setMovements(rows.slice(0,20)); setMovementsHasMore(rows.length>20); }
    if (consumptionResult.error) setError((old)=>old||consumptionResult.error.message); else { const rows=(consumptionResult.data||[]) as Movement[]; setConsumption(rows.slice(0,20)); setConsumptionHasMore(rows.length>20); }
    if (wastageResult.error) setError((old)=>old||wastageResult.error.message); else setWastageMovements((wastageResult.data||[]) as Movement[]);
    setLoading(false);
  }, [from,to]);
  useEffect(()=>{const timer=window.setTimeout(()=>{void load();},0);return()=>window.clearTimeout(timer);},[load]);
  const filtered = useMemo(()=>costs.filter((row)=>`${row.menu_item_name} ${row.variant_size}`.toLowerCase().includes(search.toLowerCase())).sort((a,b)=>{
    const aDate=Date.parse(menuCreatedAt[a.menu_item_id]||""); const bDate=Date.parse(menuCreatedAt[b.menu_item_id]||"");
    if(Number.isFinite(aDate)&&Number.isFinite(bDate)&&aDate!==bDate)return bDate-aDate;
    return b.menu_item_id-a.menu_item_id||a.variant_size.localeCompare(b.variant_size);
  }),[costs,menuCreatedAt,search]);
  const visibleCostRows=filtered.slice(0,visibleCosts);
  async function loadMoreMovements() {
    setMovementsLoadingMore(true);
    const {data,error:pageError}=await movementPage(from,to,movements.length);
    if(pageError)setError(pageError.message);else{const rows=(data||[]) as Movement[];const page=rows.slice(0,20);setMovements((current)=>{const ids=new Set(current.map((row)=>row.id));return [...current,...page.filter((row)=>!ids.has(row.id))];});setMovementsHasMore(rows.length>20);}
    setMovementsLoadingMore(false);
  }
  async function loadMoreConsumption() {
    setConsumptionLoadingMore(true);
    const {data,error:pageError}=await movementPage(from,to,consumption.length,true);
    if(pageError)setError(pageError.message);else{const rows=(data||[]) as Movement[];const page=rows.slice(0,20);setConsumption((current)=>{const ids=new Set(current.map((row)=>row.id));return [...current,...page.filter((row)=>!ids.has(row.id))];});setConsumptionHasMore(rows.length>20);}
    setConsumptionLoadingMore(false);
  }
  const lowMargin = filtered.filter((r)=>r.cost_complete&&Number(r.gross_profit_margin)<30).length;
  const rejected = history.reduce((sum,r)=>sum+Number(r.rejected_quantity||0),0);
  const stockValue = inventory.reduce((sum,item)=>sum+Number(item.quantity||0)*Number(item.cost_per_unit||0),0);
  const lowStock = inventory.filter((item)=>Number(item.quantity)<=Number(item.minimum_quantity||0));
  const unknownCostItems = inventory.filter((item)=>Number(item.quantity)>0 && Number(item.cost_per_unit||0)<=0).length;
  const wastage = wastageMovements.filter((movement)=>movement.reason?.startsWith("WASTAGE:")).reduce((sum,movement)=>sum+Math.abs(Number(movement.quantity_change)),0);
  return <main className="min-h-screen bg-[#F7F3E8] p-4 text-[#28291F] sm:p-6 lg:p-8"><div className="w-full"><PageHeading title="Recipe Costing & Reports" subtitle="Ingredient cost, selling-price comparison, cost history, stock movements, and rejected deliveries." />
    {error&&<p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    <section className="mb-5 grid gap-3 sm:grid-cols-3"><article className="rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-4"><p className="text-xs text-[#6A695A]">Known-cost stock valuation</p><strong className="mt-2 block text-2xl">Rs. {stockValue.toFixed(2)}</strong><p className="mt-1 text-xs text-[#6A695A]">On-hand quantity × current weighted-average cost · excludes {unknownCostItems} positive-stock items without a reliable cost</p></article><article className="rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-4"><p className="text-xs text-[#6A695A]">Low stock items</p><strong className="mt-2 block text-2xl">{lowStock.length}</strong><p className="mt-1 text-xs text-[#6A695A]">At or below each item&apos;s existing minimum quantity</p></article><article className="rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-4"><p className="text-xs text-[#6A695A]">Recorded wastage (loaded movements)</p><strong className="mt-2 block text-2xl">{wastage.toFixed(2)}</strong><p className="mt-1 text-xs text-[#6A695A]">Up to 500 recent stock transactions in the selected period</p></article></section>
    <section className="mb-5 flex flex-wrap items-end justify-between gap-3 rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-4"><p className="max-w-2xl text-sm text-[#6A695A]">Cost uses each recipe quantity multiplied by the current inventory weighted-average cost. Unknown/zero ingredient costs or missing recipes are marked incomplete; no estimated profit is shown.</p><div className="flex flex-wrap items-end gap-2"><label className="text-xs">From<input type="date" value={from} onChange={(e)=>setFrom(e.target.value)} className="mt-1 block rounded-lg border px-2 py-2" /></label><label className="text-xs">To<input type="date" value={to} onChange={(e)=>setTo(e.target.value)} className="mt-1 block rounded-lg border px-2 py-2" /></label><button onClick={()=>void load()} className="rounded-lg bg-[#596333] px-4 py-2 text-sm font-bold text-white">Refresh reports</button></div></section>
    <section className="rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-bold">Menu recipe profitability</h2><p className="mt-1 text-sm text-[#6A695A]">{loading?"Loading…":`${filtered.length} variants · ${lowMargin} with margin below 30%`}</p></div><input value={search} onChange={(e)=>{setSearch(e.target.value);setVisibleCosts(15);}} placeholder="Search menu items" className="rounded-xl border border-[#596333]/25 bg-white px-3 py-2.5 text-sm" /></div><div className="mt-4 overflow-x-auto"><table className="w-full min-w-[850px] text-left text-sm"><thead className="text-xs text-[#6A695A]"><tr><th className="py-2">Menu item</th><th>Variant</th><th>Recipe</th><th>Ingredients</th><th>Selling price</th><th>Cost / serving</th><th>Gross profit</th><th>Margin</th></tr></thead><tbody>{visibleCostRows.map((row)=><tr key={`${row.menu_item_id}-${row.variant_size}`} className="border-t border-[#596333]/10"><td className="py-3 font-semibold">{row.menu_item_name}</td><td>{row.variant_size}</td><td><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${row.cost_complete?"bg-emerald-100 text-emerald-800":"bg-amber-100 text-amber-900"}`}>{row.cost_complete?"Complete":"Incomplete"}</span></td><td>{row.ingredient_count}</td><td>Rs. {Number(row.selling_price).toFixed(2)}</td><td>{row.cost_complete?`Rs. ${Number(row.recipe_cost).toFixed(2)}`:"—"}</td><td>{row.gross_profit==null?"—":`Rs. ${Number(row.gross_profit).toFixed(2)}`}</td><td>{row.gross_profit_margin==null?"—":`${Number(row.gross_profit_margin).toFixed(2)}%`}</td></tr>)}{!loading&&!filtered.length&&<tr><td colSpan={8} className="py-8 text-center text-[#6A695A]">No menu recipe rows found.</td></tr>}</tbody></table></div>{visibleCostRows.length<filtered.length&&<div className="mt-4 text-center"><button type="button" onClick={()=>setVisibleCosts((count)=>count+15)} className="rounded-lg border border-[#596333]/30 px-5 py-2.5 text-sm font-semibold hover:bg-[#E7E1D0]">See More</button></div>}<p className="mt-3 text-xs text-[#6A695A]">Margins compare current menu price to ingredient cost only. Labor, packaging, overhead, deal discounts, taxes, and payment fees are not included.</p></section>
    <section className="mt-6 rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-xl font-bold">Inventory purchase cost history</h2><p className="mt-1 text-sm text-[#6A695A]">{rejected} rejected units in the selected period. Rejected units never enter stock valuation.</p></div></div><div className="mt-4 overflow-x-auto"><table className="w-full min-w-[980px] text-left text-sm"><thead className="text-xs text-[#6A695A]"><tr><th className="py-2">Received</th><th>Ingredient</th><th>Supplier</th><th>Receipt / invoice</th><th>Accepted qty</th><th>Allocated invoice total</th><th>Allocated cost / inventory unit</th><th>Prior average</th><th>New average</th><th>Rejected</th></tr></thead><tbody>{history.slice(0,historyVisible).map((row,i)=><tr key={`${row.receipt_number}-${row.inventory_item_id}-${i}`} className="border-t border-[#596333]/10"><td className="py-3">{new Date(row.received_at).toLocaleDateString()}</td><td>{row.item_name} ({row.unit})</td><td>{row.supplier_name}</td><td>{row.receipt_number}{row.supplier_invoice_number?` · ${row.supplier_invoice_number}`:""}</td><td>{row.received_quantity}</td><td>Rs. {Number(row.allocated_invoice_amount).toFixed(2)}</td><td>Rs. {Number(row.unit_cost).toFixed(4)}</td><td>Rs. {Number(row.previous_average).toFixed(4)}</td><td>{row.new_average==null?"Unknown historical basis":`Rs. ${Number(row.new_average).toFixed(4)}`}</td><td>{row.rejected_quantity}</td></tr>)}{!history.length&&<tr><td colSpan={10} className="py-8 text-center text-[#6A695A]">No purchase cost history recorded for this period.</td></tr>}</tbody></table></div>{history.length>historyVisible&&<div className="mt-4 text-center"><button type="button" onClick={()=>setHistoryVisible((count)=>count+15)} className="rounded-lg border border-[#596333]/30 px-5 py-2.5 text-sm font-semibold hover:bg-[#E7E1D0]">See More</button></div>}</section>
    <section className="mt-6 rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm"><h2 className="text-xl font-bold">Stock movements</h2><p className="mt-1 text-sm text-[#6A695A]">Latest {movements.length} movements in the selected period. Order deductions are recipe ingredient consumption; generic Stock Out entries remain reason-coded, not automatically classified as wastage.</p><div className="mt-4 overflow-x-auto"><table className="w-full min-w-[800px] text-left text-sm"><thead className="text-xs text-[#6A695A]"><tr><th className="py-2">Date</th><th>Ingredient</th><th>Movement</th><th>Change</th><th>Before → after</th><th>Order / reason</th><th>Unit cost</th></tr></thead><tbody>{movements.map((m)=><tr key={m.id} className="border-t border-[#596333]/10"><td className="py-3">{new Date(m.created_at).toLocaleString()}</td><td>{inventory.find((i)=>i.id===m.inventory_item_id)?.item_name||`Item ${m.inventory_item_id}`}</td><td>{m.transaction_type}</td><td>{m.quantity_change}</td><td>{m.quantity_before} → {m.quantity_after}</td><td>{m.order_number?`Order ${m.order_number}`:""}{m.reason?` ${m.reason}`:""}</td><td>{m.unit_cost==null?"—":`Rs. ${Number(m.unit_cost).toFixed(4)}`}</td></tr>)}{!movements.length&&<tr><td colSpan={7} className="py-8 text-center text-[#6A695A]">No stock movements recorded in this period.</td></tr>}</tbody></table></div>{movementsHasMore&&<div className="mt-4 text-center"><button type="button" disabled={movementsLoadingMore} onClick={()=>void loadMoreMovements()} className="rounded-lg border border-[#596333]/30 px-5 py-2.5 text-sm font-semibold hover:bg-[#E7E1D0] disabled:opacity-50">{movementsLoadingMore?"Loading…":"See More"}</button></div>}</section>
    <section className="mt-6 rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm"><h2 className="text-xl font-bold">Ingredient consumption</h2><p className="mt-1 text-sm text-[#6A695A]">Order-linked inventory deductions only · latest {consumption.length} in the selected period.</p><div className="mt-4 overflow-x-auto"><table className="w-full min-w-[800px] text-left text-sm"><thead className="text-xs text-[#6A695A]"><tr><th className="py-2">Date</th><th>Ingredient</th><th>Order</th><th>Quantity consumed</th><th>Before → after</th><th>Unit cost</th></tr></thead><tbody>{consumption.map((m)=><tr key={m.id} className="border-t border-[#596333]/10"><td className="py-3">{new Date(m.created_at).toLocaleString()}</td><td>{inventory.find((i)=>i.id===m.inventory_item_id)?.item_name||`Item ${m.inventory_item_id}`}</td><td>{m.order_number}</td><td>{Math.abs(Number(m.quantity_change))}</td><td>{m.quantity_before} → {m.quantity_after}</td><td>{m.unit_cost==null?"—":`Rs. ${Number(m.unit_cost).toFixed(4)}`}</td></tr>)}{!consumption.length&&<tr><td colSpan={6} className="py-8 text-center text-[#6A695A]">No order-linked ingredient consumption recorded in this period.</td></tr>}</tbody></table></div>{consumptionHasMore&&<div className="mt-4 text-center"><button type="button" disabled={consumptionLoadingMore} onClick={()=>void loadMoreConsumption()} className="rounded-lg border border-[#596333]/30 px-5 py-2.5 text-sm font-semibold hover:bg-[#E7E1D0] disabled:opacity-50">{consumptionLoadingMore?"Loading…":"See More"}</button></div>}</section>
  </div></main>;
}
