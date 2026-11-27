"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "../../lib/supabase-browser";

const supabase = createClient();

type Product = {
  id: number;
  name: string;
  category: string;
  price: number;
  description: string;
  image_url: string | null;
};

type CartItem = {
  product: Product;
  quantity: number;
};

const money = (amount: number) => `Rs ${amount.toLocaleString("en-PK", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})}`;

export default function POSPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [orderType, setOrderType] = useState("Dine In");
  const [table, setTable] = useState("Table 01");
  const [payment, setPayment] = useState("Cash");
  const [customerName, setCustomerName] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<{
    id: string;
    total: number;
  } | null>(null);

  useEffect(() => {
    async function loadMenu() {
      const { data, error } = await supabase
        .from("menu_items")
        .select("*")
        .eq("is_available", true)
        .order("name");

      if (error) {
        setError(error.message);
      } else {
        setProducts(
          (data || []).map((item) => ({
            id: item.id,
            name: item.name,
            category: item.category || "Other",
            price: Number(item.price),
            description: item.description || "",
            image_url: item.image_url || null,
          }))
        );
      }

      setLoading(false);
    }

    loadMenu();
  }, []);

  const categories = [
    "All",
    ...Array.from(new Set(products.map((p) => p.category))),
  ];

  const filteredProducts = products.filter((product) => {
    const matchesCategory =
      category === "All" || product.category === category;
    const matchesSearch = product.name
      .toLowerCase()
      .includes(search.toLowerCase());

    return matchesCategory && matchesSearch;
  });

  const addToCart = (product: Product) => {
    setError("");
    setConfirmation(null);

    setCart((current) => {
      const existing = current.find(
        (item) => item.product.id === product.id
      );

      if (existing) {
        return current.map((item) =>
          item.product.id === product.id
            ? { ...item, quantity: item.quantity + 1 }
            : item
        );
      }

      return [...current, { product, quantity: 1 }];
    });
  };

  const updateQuantity = (id: number, change: number) => {
    setCart((current) =>
      current
        .map((item) =>
          item.product.id === id
            ? { ...item, quantity: item.quantity + change }
            : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  const subtotal = cart.reduce(
    (sum, item) => sum + item.product.price * item.quantity,
    0
  );

  const tax = 0;
  const total = subtotal;

  const itemCount = cart.reduce(
    (sum, item) => sum + item.quantity,
    0
  );

  const completeOrder = async () => {
    if (cart.length === 0 || saving) return;

    setSaving(true);
    setError("");

    const orderNumber = `POS-${Date.now()}`;

    const { data: order, error: orderError } = await supabase
      .from("orders")
      .insert({
        order_number: orderNumber,
        customer_name: customerName.trim() || "Walk-in Customer",
        customer_phone: null,
        order_type: orderType,
        status: "Pending",
        payment_method: payment,
        payment_status: "Paid",
        subtotal,
        tax,
        discount: 0,
        total_amount: total,
        notes: orderType === "Dine In" ? table : null,
      })
      .select()
      .single();

    if (orderError) {
      setError(orderError.message);
      setSaving(false);
      return;
    }

    const orderItems = cart.map((item) => ({
      order_id: order.id,
      menu_item_id: item.product.id,
      item_name: item.product.name,
      quantity: item.quantity,
      unit_price: item.product.price,
      total_price: item.product.price * item.quantity,
    }));

    const { error: itemsError } = await supabase
      .from("order_items")
      .insert(orderItems);

    if (itemsError) {
      await supabase.from("orders").delete().eq("id", order.id);
      setError(`Order items could not be saved: ${itemsError.message}`);
      setSaving(false);
      return;
    }

    setConfirmation({
      id: orderNumber,
      total,
    });

    setCart([]);
    setCustomerName("");
    setSaving(false);
  };

  return (
    <main className="min-h-screen bg-[#F7F3E8] text-[#28291F]">
      <header className="sticky top-0 z-30 border-b border-[#596333]/25 bg-[#F7F3E8]/95 px-4 py-4 backdrop-blur sm:px-6">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#596333]/30 bg-[#FCFAF2] text-[#6E6B58] hover:bg-[#596333]"
            >
              ?
            </Link>
            <div>
              <h1 className="text-xl font-bold">Point of Sale</h1>
              <p className="text-xs text-[#6E6B58]/60">
                Restaurant OS / POS System
              </p>
            </div>
          </div>

          <span className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
            ? System Online
          </span>
        </div>
      </header>

      <div className="mx-auto grid max-w-[1600px] grid-cols-1 gap-6 p-4 sm:p-6 xl:grid-cols-[1fr_390px]">
        <section className="min-w-0">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-2xl font-bold">Create New Order</h2>
              <p className="mt-1 text-sm text-[#6E6B58]/65">
                Select products to add them to your order.
              </p>
            </div>

            <div className="rounded-xl border border-[#596333]/25 bg-[#FCFAF2] px-4 py-2 text-sm">
              <span className="text-[#6E6B58]/65">Items: </span>
              <span className="font-bold">{itemCount}</span>
            </div>
          </div>

          <div className="mb-6">
            <div className="flex items-center gap-3 rounded-xl border border-[#596333]/30 bg-[#FCFAF2] px-4 py-3">
              <span className="text-[#6E6B58]">?</span>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search food and drinks..."
                className="w-full bg-transparent text-sm outline-none placeholder:text-[#6E6B58]/45"
              />
              {search && (
                <button onClick={() => setSearch("")} className="text-[#6E6B58]">
                  Ãƒâ€”
                </button>
              )}
            </div>
          </div>

          <div className="mb-6 flex flex-wrap gap-2">
            {categories.map((item) => (
              <button
                key={item}
                onClick={() => setCategory(item)}
                className={`rounded-xl px-4 py-2.5 text-sm font-medium transition ${
                  category === item
                    ? "bg-[#596333] text-white shadow-lg"
                    : "border border-[#596333]/25 bg-[#FCFAF2] text-[#6E6B58]/80 hover:text-white"
                }`}
              >
                {item}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="rounded-2xl border border-[#596333]/25 bg-[#FCFAF2] py-16 text-center">
              Loading menu from database...
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {filteredProducts.map((product) => (
                <button
                  key={product.id}
                  onClick={() => addToCart(product)}
                  className="group overflow-hidden rounded-2xl border border-[#596333]/25 bg-[#FCFAF2] text-left transition hover:-translate-y-1 hover:border-[#99A269]/60 hover:shadow-xl"
                >
                  <div className="flex h-36 items-center justify-center overflow-hidden bg-gradient-to-br from-[#596333]/35 to-[#F7F3E8]">
                    {product.image_url ? (
                      <img
                        src={product.image_url}
                        alt={product.name}
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <span className="text-5xl">ðŸ”</span>
                    )}
                  </div>

                  <div className="p-4">
                    <div className="mb-2 flex items-start justify-between gap-2">
                      <h3 className="font-semibold">{product.name}</h3>
                      <span className="whitespace-nowrap text-sm font-bold text-[#6E6B58]">
                        {money(product.price)}
                      </span>
                    </div>

                    <p className="mb-4 text-xs text-[#6E6B58]/55">
                      {product.description}
                    </p>

                    <div className="flex items-center justify-between">
                      <span className="text-xs text-[#6E6B58]/60">
                        {product.category}
                      </span>
                      <span className="rounded-lg bg-[#596333]/30 px-3 py-1.5 text-xs font-semibold text-[#6E6B58] group-hover:bg-[#99A269] group-hover:text-white">
                        + Add
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {!loading && filteredProducts.length === 0 && (
            <div className="rounded-2xl border border-[#596333]/25 bg-[#FCFAF2] py-16 text-center">
              <p className="text-2xl font-semibold text-[#6E6B58]">Search</p>
              <p className="mt-4 font-semibold">No products found</p>
              <p className="mt-1 text-sm text-[#6E6B58]/60">
                Add available items to Menu Management first.
              </p>
            </div>
          )}
        </section>

        <aside className="h-fit rounded-2xl border border-[#596333]/30 bg-[#FCFAF2] xl:sticky xl:top-24">
          <div className="border-b border-[#596333]/25 p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold">Current Order</h2>
                <p className="mt-1 text-xs text-[#6E6B58]/60">Your shopping cart</p>
              </div>
              <span className="rounded-full bg-[#596333]/40 px-3 py-1.5 text-xs font-bold text-[#6E6B58]">
                {itemCount} items
              </span>
            </div>
          </div>

          <div className="border-b border-[#596333]/25 p-5">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#6E6B58]/60">
              Customer Name (Optional)
            </p>
            <input
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Walk-in Customer"
              className="w-full rounded-lg border border-[#596333]/30 bg-[#F7F3E8] px-3 py-3 text-sm outline-none"
            />

            <p className="mb-3 mt-5 text-xs font-semibold uppercase tracking-wider text-[#6E6B58]/60">
              Order Type
            </p>
            <div className="grid grid-cols-3 gap-2">
              {["Dine In", "Takeaway", "Delivery"].map((type) => (
                <button
                  key={type}
                  onClick={() => setOrderType(type)}
                  className={`rounded-lg border px-2 py-3 text-xs font-semibold ${
                    orderType === type
                      ? "border-[#99A269] bg-[#596333]/50 text-white"
                      : "border-[#596333]/25 bg-[#F7F3E8] text-[#6E6B58]/65"
                  }`}
                >
                  {type}
                </button>
              ))}
            </div>

            {orderType === "Dine In" && (
              <div className="mt-4">
                <label className="mb-2 block text-xs text-[#6E6B58]/65">
                  Select Table
                </label>
                <select
                  value={table}
                  onChange={(e) => setTable(e.target.value)}
                  className="w-full rounded-lg border border-[#596333]/30 bg-[#F7F3E8] px-3 py-3 text-sm outline-none"
                >
                  {Array.from({ length: 12 }, (_, i) => (
                    <option key={i} value={`Table ${String(i + 1).padStart(2, "0")}`}>
                      Table {String(i + 1).padStart(2, "0")}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="max-h-[360px] min-h-[130px] space-y-4 overflow-y-auto p-5">
            {cart.length === 0 ? (
              <div className="py-10 text-center">
                <p className="text-2xl font-semibold text-[#6E6B58]">Cart</p>
                <p className="mt-4 font-semibold">Your cart is empty</p>
                <p className="mt-1 text-xs text-[#6E6B58]/55">
                  Add products from the menu.
                </p>
              </div>
            ) : (
              cart.map((item) => (
                <div
                  key={item.product.id}
                  className="flex items-center gap-3 border-b border-[#596333]/20 pb-4"
                >
                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-[#596333]/30">
                    {item.product.image_url ? (
                      <img
                        src={item.product.image_url}
                        alt={item.product.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs text-[#6E6B58]">
                        No image
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{item.product.name}</p>
                    <p className="mt-1 text-xs text-[#6E6B58]/65">
                      {money(item.product.price)}
                    </p>
                    <div className="mt-2 flex items-center gap-3">
                      <button
                        onClick={() => updateQuantity(item.product.id, -1)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#F7F3E8] text-[#6E6B58]"
                      >
                        -
                      </button>
                      <span className="text-sm font-semibold">{item.quantity}</span>
                      <button
                        onClick={() => updateQuantity(item.product.id, 1)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#F7F3E8] text-[#6E6B58]"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <div className="text-right">
                    <p className="text-sm font-bold text-[#6E6B58]">
                      {money(item.product.price * item.quantity)}
                    </p>
                    <button
                      onClick={() =>
                        setCart((current) =>
                          current.filter((entry) => entry.product.id !== item.product.id)
                        )
                      }
                      className="mt-3 text-xs text-red-400"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="space-y-4 border-t border-[#596333]/25 p-5">
            <div>
              <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#6E6B58]/60">
                Payment Method
              </p>
              <div className="grid grid-cols-2 gap-2">
                {["Cash", "Card"].map((method) => (
                  <button
                    key={method}
                    onClick={() => setPayment(method)}
                    className={`rounded-lg border px-3 py-3 text-sm font-semibold ${
                      payment === method
                        ? "border-[#99A269] bg-[#596333]/40 text-white"
                        : "border-[#596333]/25 bg-[#F7F3E8] text-[#6E6B58]/65"
                    }`}
                  >
                    {method}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3 border-t border-[#596333]/20 pt-4">
              <div className="flex justify-between text-sm text-[#6E6B58]/70">
                <span>Subtotal</span>
                <span>{money(subtotal)}</span>
              </div>
              <div className="flex justify-between border-t border-[#596333]/20 pt-4">
                <span className="font-semibold">Total Amount</span>
                <span className="text-xl font-bold text-[#6E6B58]">{money(total)}</span>
              </div>
            </div>

            {error && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
                {error}
              </div>
            )}

            <button
              onClick={completeOrder}
              disabled={cart.length === 0 || saving}
              className="w-full rounded-xl bg-[#596333] py-4 text-sm font-bold text-white shadow-lg transition hover:bg-[#99A269] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving ? "Saving Order..." : `Complete Order Ã‚Â· ${money(total)}`}
            </button>

            <button
              onClick={() => {
                setCart([]);
                setConfirmation(null);
                setError("");
              }}
              disabled={cart.length === 0 || saving}
              className="w-full rounded-xl border border-[#596333]/25 py-3 text-xs font-semibold text-[#6E6B58]/70 disabled:opacity-30"
            >
              Clear Cart
            </button>

            <p className="text-center text-[10px] text-[#6E6B58]/45">
              Connected checkout Ã‚Â· Orders saved to database
            </p>
          </div>
        </aside>
      </div>

      {confirmation && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm rounded-2xl border border-[#99A269]/40 bg-[#FCFAF2] p-5 shadow-2xl">
          <div className="flex items-start gap-3">
            <span className="text-3xl">?</span>
            <div>
              <h3 className="font-bold text-[#28291F]">Order Saved Successfully!</h3>
              <p className="mt-1 text-xs text-[#6E6B58]/70">
                Order ID: {confirmation.id}
              </p>
              <p className="mt-1 text-sm font-semibold text-[#6E6B58]">
                Total: {money(confirmation.total)}
              </p>
              <p className="mt-2 text-xs text-[#6E6B58]/50">
                This order is saved in Supabase and visible in Orders Management.
              </p>
              <button
                onClick={() => setConfirmation(null)}
                className="mt-3 text-xs font-semibold text-[#99A269]"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}




