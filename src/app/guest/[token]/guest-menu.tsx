"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { priceAfterDiscount } from "@/lib/menu-pricing";

type Item = { id: number; name: string; description: string | null; category: string; price: number; price_medium: number | null; price_large: number | null; price_xl: number | null; discount_percentage: number; image_url: string | null; is_available: boolean };
type CartLine = { item: Item; size: string; price: number; quantity: number };
type GuestOrder = { order_number: string; status: string; created_at: string };
const money = (n: number) => `Rs ${n.toLocaleString("en-PK")}`;

export default function GuestMenu({ token, preview = false }: { token: string; preview?: boolean }) {
  const [tableName, setTableName] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [category, setCategory] = useState("All");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [selected, setSelected] = useState<Item | null>(null);
  const [size, setSize] = useState("");
  const [order, setOrder] = useState<GuestOrder | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [requesting, setRequesting] = useState("");
  const [cartExpanded, setCartExpanded] = useState(false);

  const loadMenu = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/guest/menu?token=${encodeURIComponent(token)}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not open this table menu.");
      setTableName(data.table.name); setItems(data.items || []);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load the menu."); }
    finally { setLoading(false); }
  }, [token]);

  useEffect(() => { void loadMenu(); }, [loadMenu]);
  useEffect(() => {
    if (!order) return;
    const refresh = async () => {
      const response = await fetch(`/api/guest/status?token=${encodeURIComponent(token)}&order=${encodeURIComponent(order.order_number)}`, { cache: "no-store" });
      const data = await response.json();
      if (response.ok) setOrder(data);
    };
    const timer = window.setInterval(() => { void refresh(); }, 12000);
    return () => window.clearInterval(timer);
  }, [order?.order_number, token]);

  const categories = useMemo(() => ["All", ...Array.from(new Set(items.map((i) => i.category || "Other")))], [items]);
  const shownItems = items.filter((i) => category === "All" || (i.category || "Other") === category);
  const total = cart.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const count = cart.reduce((sum, line) => sum + line.quantity, 0);
  const sizes = (item: Item) => [
    { name: "Small", originalPrice: Number(item.price) }, { name: "Medium", originalPrice: Number(item.price_medium || 0) },
    { name: "Large", originalPrice: Number(item.price_large || 0) }, { name: "XL", originalPrice: Number(item.price_xl || 0) },
  ].filter((s) => s.originalPrice > 0).map((s) => ({ ...s, price: priceAfterDiscount(s.originalPrice, item.discount_percentage) }));

  function add(item: Item, chosenSize: string, price: number) {
    setCart((old) => {
      const existing = old.find((line) => line.item.id === item.id && line.size === chosenSize);
      return existing ? old.map((line) => line === existing ? { ...line, quantity: line.quantity + 1 } : line) : [...old, { item, size: chosenSize, price, quantity: 1 }];
    });
    setSelected(null); setNotice(`${item.name} added to your order.`); window.setTimeout(() => setNotice(""), 2200);
  }

  function changeQuantity(itemId: number, itemSize: string, change: number) {
    setCart((current) => current
      .map((line) => line.item.id === itemId && line.size === itemSize
        ? { ...line, quantity: line.quantity + change }
        : line)
      .filter((line) => line.quantity > 0));
  }

  async function placeOrder() {
    if (!cart.length || submitting) return;
    setSubmitting(true); setError("");
    const response = await fetch("/api/guest/order", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, items: cart.map((line) => ({ menu_item_id: line.item.id, quantity: line.quantity, size: line.size })) }) });
    const data = await response.json();
    if (!response.ok) setError(data.error || "Could not send your order.");
    else { setCart([]); setOrder({ ...data.order, status: "Pending", created_at: new Date().toISOString() }); setNotice(`Order ${data.order.order_number} sent to staff.`); }
    setSubmitting(false);
  }

  async function requestHelp(kind: string) {
    setRequesting(kind); setError("");
    const response = await fetch("/api/guest/request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, requestType: kind }) });
    const data = await response.json();
    if (!response.ok) setError(data.error || "Could not send your request.");
    else { setNotice("Your request was sent to the staff."); setHelpOpen(false); window.setTimeout(() => setNotice(""), 3000); }
    setRequesting("");
  }

  return <main className={`min-h-screen bg-[#F7F3E8] px-3 text-[#28291F] sm:px-6 ${cart.length === 0 ? "pb-10" : cartExpanded ? "pb-72 sm:pb-72" : "pb-32 sm:pb-32"}`}>
    <div className="mx-auto max-w-5xl">
      <header className="sticky top-0 z-20 -mx-3 border-b border-[#596333]/30 bg-[#F7F3E8]/95 px-4 py-4 backdrop-blur sm:-mx-6 sm:px-6">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3"><div>{preview && <Link href="/tables" className="mb-2 inline-flex rounded-xl border border-[#748044]/50 bg-[#FCFAF2] px-3 py-2 text-xs font-bold text-[#28291F]">← Back to Tables</Link>}<p className="text-xs font-semibold uppercase tracking-[.2em] text-[#6E6B58]/70">Restaurant OS · Guest menu{preview ? " preview" : ""}</p><h1 className="mt-1 text-2xl font-black">Menu</h1><p className="text-sm text-[#6E6B58]">Table {tableName || "…"} · Dine in</p></div><button onClick={() => setHelpOpen(true)} className="shrink-0 rounded-2xl border border-[#748044]/60 bg-[#FCFAF2] px-4 py-3 text-sm font-bold">Need help?</button></div>
        <div className="mx-auto mt-4 flex max-w-5xl gap-2 overflow-x-auto pb-1">{categories.map((c) => <button key={c} onClick={() => setCategory(c)} className={`shrink-0 rounded-full px-4 py-2 text-xs font-bold ${category === c ? "bg-[#748044] text-white" : "bg-[#FCFAF2] text-[#6E6B58]"}`}>{c}</button>)}</div>
      </header>
      {error && <p role="alert" className="my-4 rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="my-4 rounded-xl border border-green-400/30 bg-green-500/10 p-3 text-sm text-green-800">{notice}</p>}
      {order && <section className="my-5 rounded-3xl border border-[#748044]/45 bg-gradient-to-r from-[#E7DFCA] to-[#F7F3E8] p-5"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-xs uppercase tracking-widest text-[#6E6B58]">Order progress · {order.order_number}</p><h2 className="mt-1 text-xl font-black">{order.status === "Pending" ? "Your order is with our staff" : order.status === "Preparing" ? "Your food is being prepared" : order.status === "Ready" ? "Your order is ready" : order.status}</h2></div><span className="rounded-full bg-[#748044]/35 px-3 py-2 text-sm font-bold">{order.status}</span></div><p className="mt-2 text-sm text-[#6E6B58]">Estimated time: about 15 minutes. Please ask staff if you need an update.</p><div className="mt-4 h-2 overflow-hidden rounded-full bg-black/20"><div className={`h-full rounded-full bg-[#ACAD78] transition-all ${order.status === "Pending" ? "w-1/4" : order.status === "Preparing" ? "w-2/3" : "w-full"}`} /></div></section>}
      {loading ? <div className="py-20 text-center text-[#6E6B58]">Loading menu…</div> : items.length === 0 ? <div className="py-20 text-center text-[#6E6B58]">No menu items are available right now.</div> : <>
        <section className="my-5 rounded-3xl border border-[#596333]/35 bg-gradient-to-r from-[#EEE6D4] to-[#FCFAF2] p-5 sm:p-7"><p className="text-xs font-bold uppercase tracking-[.2em] text-[#6C7541]">Made fresh for you</p><h2 className="mt-2 text-2xl font-black sm:text-3xl">Choose something delicious</h2><p className="mt-2 text-sm text-[#6E6B58]">Freshly prepared · Order from your table</p></section>
        <section className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-3">
          {shownItems.map((item) => <article key={item.id} className="overflow-hidden rounded-2xl border border-[#596333]/25 bg-[#FCFAF2] shadow-lg shadow-black/10 sm:rounded-3xl sm:shadow-xl">
            <button onClick={() => { setSelected(item); setSize(""); }} className="block w-full text-left">
              {item.image_url ? <img src={item.image_url} alt={item.name} className="h-32 w-full object-cover sm:h-44 lg:h-48" /> : <div className="flex h-32 items-center justify-center bg-gradient-to-br from-[#EFE9D8] to-[#EEE8D8] text-4xl sm:h-36 sm:text-5xl">🍽️</div>}
              <div className="p-3 sm:p-4">
                <p className="text-[10px] font-bold uppercase tracking-wide text-[#6E6B58] sm:text-xs">{item.category}</p>
                <h3 className="mt-1 line-clamp-2 min-h-10 text-sm font-extrabold leading-snug sm:text-lg">{item.name}</h3>
                <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-black text-[#7A8445] sm:text-sm">
                  {item.discount_percentage > 0 && <><span className="text-[10px] font-normal text-[#6A695A] line-through sm:text-xs">{money(Number(item.price))}</span><span className="rounded-full bg-red-100 px-1.5 py-0.5 text-[9px] font-bold text-red-800 sm:text-[10px]">-{item.discount_percentage}%</span></>}
                  <span>{money(priceAfterDiscount(Number(item.price), item.discount_percentage))}</span>
                </div>
                {item.description && <p className="mt-2 line-clamp-2 min-h-8 text-[11px] leading-snug text-[#6A695A] sm:text-sm">{item.description}</p>}
              </div>
            </button>
            <div className="flex flex-col items-stretch gap-2 border-t border-white/5 p-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-4 sm:py-3">
              <span className="text-[10px] text-[#6A695A] sm:text-xs">{sizes(item).length > 1 ? "Sizes available" : "Ready to order"}</span>
              <button onClick={() => { if (sizes(item).length > 1) { setSelected(item); setSize(""); } else add(item, "", priceAfterDiscount(Number(item.price), item.discount_percentage)); }} className="rounded-xl bg-[#748044] px-3 py-2 text-xs font-extrabold text-white sm:px-4 sm:text-sm">+ Add</button>
            </div>
          </article>)}
        </section>
      </>}
    </div>
    {cart.length > 0 && createPortal(<aside className="fixed inset-x-3 bottom-3 z-30 mx-auto max-w-5xl rounded-3xl border border-[#8F9958]/60 bg-[#FCFAF2] p-4 shadow-2xl shadow-black/50 sm:bottom-6"><details onToggle={(event) => setCartExpanded(event.currentTarget.open)}><summary className="cursor-pointer list-none"><div className="flex items-center justify-between gap-3"><div><p className="font-black">Your order · {count} item{count === 1 ? "" : "s"}</p><p className="text-sm text-[#6E6B58]">{money(total)} · Tap to review</p></div><button type="button" onClick={(e) => { e.preventDefault(); void placeOrder(); }} disabled={submitting} className="rounded-2xl bg-[#748044] px-5 py-3 font-black disabled:opacity-60">{submitting ? "Sending…" : "Send order"}</button></div></summary><div className="mt-3 max-h-44 space-y-2 overflow-y-auto border-t border-white/10 pt-3">{cart.map((line) => <div key={`${line.item.id}-${line.size}`} className="flex items-center justify-between gap-3 text-sm"><div className="min-w-0 flex-1"><p className="truncate font-semibold">{line.item.name} {line.size && `(${line.size})`}</p><p className="text-xs text-[#6E6B58]">{money(line.price * line.quantity)}</p></div><div className="flex shrink-0 items-center gap-2"><button type="button" aria-label={`Remove one ${line.item.name}`} title="Remove one" onClick={() => changeQuantity(line.item.id, line.size, -1)} className="flex h-8 w-8 items-center justify-center rounded-full border border-[#748044]/50 font-black text-[#6C7541]">−</button><span className="min-w-5 text-center font-bold">{line.quantity}</span><button type="button" aria-label={`Add one ${line.item.name}`} title="Add one" onClick={() => changeQuantity(line.item.id, line.size, 1)} className="flex h-8 w-8 items-center justify-center rounded-full bg-[#748044] font-black">+</button></div></div>)}</div></details></aside>, document.body)}
    {selected && createPortal(<div className="fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto bg-black/70 p-3" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}><section role="dialog" aria-modal="true" aria-labelledby="guest-customize-title" className="my-auto max-h-[calc(100dvh-1.5rem)] w-full max-w-md overflow-y-auto rounded-3xl border border-[#748044]/50 bg-[#FCFAF2] p-5"><div className="flex items-start justify-between"><div><p className="text-xs uppercase tracking-widest text-[#6E6B58]">Customize</p><h2 id="guest-customize-title" className="mt-1 text-2xl font-black">{selected.name}</h2></div><button onClick={() => setSelected(null)} aria-label="Close" className="rounded-full bg-white/10 px-3 py-1">×</button></div><p className="mt-4 text-xs font-bold uppercase tracking-widest text-[#6E6B58]">Choose a size</p><div className="mt-2 grid grid-cols-2 gap-2">{sizes(selected).map((s) => <button key={s.name} onClick={() => setSize(s.name === "Small" && sizes(selected).length === 1 ? "" : s.name)} className={`rounded-xl border p-3 text-left ${size === s.name ? "border-[#6E6B58] bg-[#596333]" : "border-white/10 bg-[#F7F3E8]"}`}><span className="block font-bold">{s.name}</span>{s.originalPrice !== s.price && <span className="mr-2 text-xs text-[#6E6B58] line-through">{money(s.originalPrice)}</span>}<span className="text-sm font-bold text-[#6E6B58]">{money(s.price)}</span></button>)}</div><button disabled={!size} onClick={() => { const chosen = sizes(selected).find((s) => s.name === size); if (chosen) add(selected, size, chosen.price); }} className="mt-4 w-full rounded-2xl bg-[#748044] p-3 font-black disabled:opacity-40">Add to order {size ? `· ${money(sizes(selected).find((s) => s.name === size)?.price || 0)}` : "· Choose size"}</button></section></div>, document.body)}
    {helpOpen && createPortal(<div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/70 p-4"><section role="dialog" aria-modal="true" aria-labelledby="guest-help-title" className="my-auto w-full max-w-sm rounded-3xl border border-[#748044]/40 bg-[#FCFAF2] p-6"><p className="text-xs font-bold uppercase tracking-[.2em] text-[#6E6B58]">Table {tableName}</p><h2 id="guest-help-title" className="mt-2 text-2xl font-black">Need something?</h2><div className="mt-5 grid grid-cols-2 gap-3">{[["waiter", "Call waiter"], ["water", "Water"], ["napkins", "Napkins"], ["bill", "Ask for bill"]].map(([key, label]) => <button disabled={!!requesting} key={key} onClick={() => void requestHelp(key)} className="rounded-2xl border border-[#748044]/35 bg-[#F7F3E8] p-4 font-bold disabled:opacity-50">{requesting === key ? "Sending…" : label}</button>)}</div><button onClick={() => setHelpOpen(false)} className="mt-4 w-full rounded-xl p-3 text-sm text-[#6E6B58]">Close</button></section></div>, document.body)}
  </main>;
}
