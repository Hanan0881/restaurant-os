
"use client";

import { useState } from "react";
import Link from "next/link";

const products = [
  { id: 1, name: "Classic Burger", category: "Burgers", price: 12.50, emoji: "🍔", description: "Beef, cheese and fresh lettuce" },
  { id: 2, name: "Cheese Burger", category: "Burgers", price: 14.00, emoji: "🍔", description: "Double cheese special" },
  { id: 3, name: "Chicken Burger", category: "Burgers", price: 11.00, emoji: "🍔", description: "Crispy chicken fillet" },
  { id: 4, name: "Pepperoni Pizza", category: "Pizza", price: 15.00, emoji: "🍕", description: "Pepperoni and mozzarella" },
  { id: 5, name: "Margherita Pizza", category: "Pizza", price: 13.00, emoji: "🍕", description: "Tomato, basil and cheese" },
  { id: 6, name: "BBQ Pizza", category: "Pizza", price: 17.00, emoji: "🍕", description: "BBQ chicken and onions" },
  { id: 7, name: "French Fries", category: "Sides", price: 5.00, emoji: "🍟", description: "Golden crispy fries" },
  { id: 8, name: "Chicken Wings", category: "Sides", price: 9.50, emoji: "🍗", description: "Six spicy chicken wings" },
  { id: 9, name: "Chocolate Shake", category: "Drinks", price: 6.50, emoji: "🥤", description: "Creamy chocolate milkshake" },
  { id: 10, name: "Fresh Lemonade", category: "Drinks", price: 4.00, emoji: "🍋", description: "Freshly squeezed lemonade" },
  { id: 11, name: "Coffee", category: "Drinks", price: 3.50, emoji: "☕", description: "Freshly brewed coffee" },
  { id: 12, name: "Chocolate Cake", category: "Desserts", price: 7.00, emoji: "🍰", description: "Rich chocolate cake" },
];

type Product = typeof products[number];

type CartItem = {
  product: Product;
  quantity: number;
};

const categories = ["All", "Burgers", "Pizza", "Sides", "Drinks", "Desserts"];

const money = (amount: number) => `$${amount.toFixed(2)}`;

export default function POSPage() {
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [orderType, setOrderType] = useState("Dine In");
  const [table, setTable] = useState("Table 01");
  const [payment, setPayment] = useState("Cash");
  const [confirmation, setConfirmation] = useState<{
    id: string;
    total: number;
  } | null>(null);

  const filteredProducts = products.filter((product) => {
    const matchesCategory =
      category === "All" || product.category === category;

    const matchesSearch = product.name
      .toLowerCase()
      .includes(search.toLowerCase());

    return matchesCategory && matchesSearch;
  });

  const addToCart = (product: Product) => {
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

  const tax = subtotal * 0.05;
  const total = subtotal + tax;

  const itemCount = cart.reduce(
    (sum, item) => sum + item.quantity,
    0
  );

  const completeOrder = () => {
    if (cart.length === 0) return;

    const orderId = `ORD-${Date.now().toString().slice(-6)}`;

    setConfirmation({
      id: orderId,
      total,
    });

    setCart([]);
  };

  return (
    <main className="min-h-screen bg-[#F7F3E8] text-[#28291F]">

      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-[#596333]/25 bg-[#F7F3E8]/95 px-4 py-4 backdrop-blur sm:px-6">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#596333]/30 bg-[#FCFAF2] text-[#6E6B58] hover:bg-[#596333]"
            >
              ←
            </Link>

            <div>
              <h1 className="text-xl font-bold">Point of Sale</h1>
              <p className="text-xs text-[#6E6B58]/60">
                Restaurant OS / POS System
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400 sm:block">
              ● System Online
            </span>

            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#596333] font-bold">
              A
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-[1600px] grid-cols-1 gap-6 p-4 sm:p-6 xl:grid-cols-[1fr_390px]">

        {/* Product Section */}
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

          {/* Search */}
          <div className="mb-6">
            <div className="flex items-center gap-3 rounded-xl border border-[#596333]/30 bg-[#FCFAF2] px-4 py-3">
              <span className="text-[#6E6B58]">⌕</span>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search food and drinks..."
                className="w-full bg-transparent text-sm outline-none placeholder:text-[#6E6B58]/45"
              />
              {search && (
                <button
                  onClick={() => setSearch("")}
                  className="text-[#6E6B58]"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {/* Categories */}
          <div className="mb-6 flex flex-wrap gap-2">
            {categories.map((item) => (
              <button
                key={item}
                onClick={() => setCategory(item)}
                className={`rounded-xl px-4 py-2.5 text-sm font-medium transition ${
                  category === item
                    ? "bg-[#596333] text-white shadow-lg shadow-[#596333]/20"
                    : "border border-[#596333]/25 bg-[#FCFAF2] text-[#6E6B58]/80 hover:border-[#99A269]/50 hover:text-white"
                }`}
              >
                {item}
              </button>
            ))}
          </div>

          {/* Product Grid */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {filteredProducts.map((product) => (
              <button
                key={product.id}
                onClick={() => addToCart(product)}
                className="group overflow-hidden rounded-2xl border border-[#596333]/25 bg-[#FCFAF2] text-left transition hover:-translate-y-1 hover:border-[#99A269]/60 hover:shadow-xl hover:shadow-[#596333]/10"
              >
                <div className="flex h-36 items-center justify-center bg-gradient-to-br from-[#596333]/35 to-[#F7F3E8] text-6xl transition group-hover:scale-[1.02]">
                  {product.emoji}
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
                    <span className="rounded-lg bg-[#596333]/30 px-3 py-1.5 text-xs font-semibold text-[#6E6B58] transition group-hover:bg-[#99A269] group-hover:text-white">
                      + Add
                    </span>
                  </div>
                </div>
              </button>
            ))}
          </div>

          {filteredProducts.length === 0 && (
            <div className="rounded-2xl border border-[#596333]/25 bg-[#FCFAF2] py-16 text-center">
              <p className="text-4xl">🔍</p>
              <p className="mt-4 font-semibold">No products found</p>
              <p className="mt-1 text-sm text-[#6E6B58]/60">
                Try another search or category.
              </p>
            </div>
          )}
        </section>

        {/* Order Cart */}
        <aside className="h-fit rounded-2xl border border-[#596333]/30 bg-[#FCFAF2] xl:sticky xl:top-24">

          <div className="border-b border-[#596333]/25 p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold">Current Order</h2>
                <p className="mt-1 text-xs text-[#6E6B58]/60">
                  Your shopping cart
                </p>
              </div>

              <span className="rounded-full bg-[#596333]/40 px-3 py-1.5 text-xs font-bold text-[#6E6B58]">
                {itemCount} items
              </span>
            </div>
          </div>

          {/* Order Type */}
          <div className="border-b border-[#596333]/25 p-5">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#6E6B58]/60">
              Order Type
            </p>

            <div className="grid grid-cols-3 gap-2">
              {["Dine In", "Takeaway", "Delivery"].map((type) => (
                <button
                  key={type}
                  onClick={() => setOrderType(type)}
                  className={`rounded-lg border px-2 py-3 text-xs font-semibold transition ${
                    orderType === type
                      ? "border-[#99A269] bg-[#596333]/50 text-white"
                      : "border-[#596333]/25 bg-[#F7F3E8] text-[#6E6B58]/65 hover:text-white"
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

          {/* Cart Items */}
          <div className="max-h-[360px] min-h-[130px] space-y-4 overflow-y-auto p-5">
            {cart.length === 0 ? (
              <div className="py-10 text-center">
                <p className="text-5xl">🛒</p>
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
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#596333]/30 text-2xl">
                    {item.product.emoji}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">
                      {item.product.name}
                    </p>
                    <p className="mt-1 text-xs text-[#6E6B58]/65">
                      {money(item.product.price)}
                    </p>

                    <div className="mt-2 flex items-center gap-3">
                      <button
                        onClick={() => updateQuantity(item.product.id, -1)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#F7F3E8] text-[#6E6B58] hover:bg-[#596333]"
                      >
                        −
                      </button>

                      <span className="text-sm font-semibold">
                        {item.quantity}
                      </span>

                      <button
                        onClick={() => updateQuantity(item.product.id, 1)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#F7F3E8] text-[#6E6B58] hover:bg-[#596333]"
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
                          current.filter(
                            (entry) => entry.product.id !== item.product.id
                          )
                        )
                      }
                      className="mt-3 text-xs text-red-400 hover:text-red-300"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Payment */}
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
                    className={`rounded-lg border px-3 py-3 text-sm font-semibold transition ${
                      payment === method
                        ? "border-[#99A269] bg-[#596333]/40 text-white"
                        : "border-[#596333]/25 bg-[#F7F3E8] text-[#6E6B58]/65"
                    }`}
                  >
                    {method === "Cash" ? "💵 Cash" : "💳 Card"}
                  </button>
                ))}
              </div>
            </div>

            {/* Totals */}
            <div className="space-y-3 border-t border-[#596333]/20 pt-4">
              <div className="flex justify-between text-sm text-[#6E6B58]/70">
                <span>Subtotal</span>
                <span>{money(subtotal)}</span>
              </div>

              <div className="flex justify-between text-sm text-[#6E6B58]/70">
                <span>Tax (5%)</span>
                <span>{money(tax)}</span>
              </div>

              <div className="flex justify-between border-t border-[#596333]/20 pt-4">
                <span className="font-semibold">Total Amount</span>
                <span className="text-xl font-bold text-[#6E6B58]">
                  {money(total)}
                </span>
              </div>
            </div>

            <button
              onClick={completeOrder}
              disabled={cart.length === 0}
              className="w-full rounded-xl bg-[#596333] py-4 text-sm font-bold text-white shadow-lg shadow-[#596333]/20 transition hover:bg-[#99A269] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Complete Demo Order · {money(total)}
            </button>

            <button
              onClick={() => {
                setCart([]);
                setConfirmation(null);
              }}
              disabled={cart.length === 0}
              className="w-full rounded-xl border border-[#596333]/25 py-3 text-xs font-semibold text-[#6E6B58]/70 transition hover:bg-[#F7F3E8] disabled:opacity-30"
            >
              Clear Cart
            </button>

            <p className="text-center text-[10px] text-[#6E6B58]/45">
              Demo checkout only · No real payment is processed
            </p>
          </div>
        </aside>
      </div>

      {/* Confirmation */}
      {confirmation && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm rounded-2xl border border-[#99A269]/40 bg-[#FCFAF2] p-5 shadow-2xl shadow-black/40">
          <div className="flex items-start gap-3">
            <span className="text-3xl">✅</span>
            <div>
              <h3 className="font-bold text-[#28291F]">
                Demo Order Created!
              </h3>
              <p className="mt-1 text-xs text-[#6E6B58]/70">
                Order ID: {confirmation.id}
              </p>
              <p className="mt-1 text-sm font-semibold text-[#6E6B58]">
                Total: {money(confirmation.total)}
              </p>
              <p className="mt-2 text-xs text-[#6E6B58]/50">
                This order is temporary and has not been saved to a database.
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
