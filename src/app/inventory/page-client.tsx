"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "../../lib/supabase-browser";
import InventoryOperations from "./InventoryOperations";
import PageHeading from "../../components/page-heading";
import AnimatedNumber from "@/components/animated-number";

type InventoryItem = {
  id: number;
  name: string;
  category: string;
  quantity: number;
  unit: string;
  minStock: number;
  cost: number;
};

const supabase = createClient();

export default function InventoryPage() {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [showForm, setShowForm] = useState(false); const [showAllItems, setShowAllItems] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);

  const [form, setForm] = useState({
    name: "",
    category: "Meat",
    quantity: "",
    unit: "kg",
    minStock: "",
    cost: "",
  });

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError("");

    const { data, error } = await supabase
      .from("inventory")
      .select(
        "id, item_name, category, unit, quantity, minimum_quantity, cost_per_unit"
      )
      .order("id", { ascending: true });

    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }

    setItems(
      (data || []).map((item) => ({
        id: item.id,
        name: item.item_name,
        category: item.category,
        quantity: Number(item.quantity),
        unit: item.unit || "pieces",
        minStock: Number(item.minimum_quantity),
        cost: Number(item.cost_per_unit),
      }))
    );

    setLoading(false);
  }, []);

  useEffect(() => {
    void (async () => {
      await loadItems();
    })();
  }, [loadItems]);

  const filteredItems = items.filter((item) => {
    const matchesSearch =
      item.name.toLowerCase().includes(search.toLowerCase()) ||
      item.category.toLowerCase().includes(search.toLowerCase());

    const matchesFilter =
      filter === "All" ||
      (filter === "Low Stock" && item.quantity <= item.minStock) ||
      (filter === "In Stock" && item.quantity > item.minStock);

    return matchesSearch && matchesFilter;
  });

  const lowStockItems = items.filter(
    (item) => item.quantity <= item.minStock
  );

  const totalStockValue = items.reduce(
    (sum, item) => sum + item.quantity * item.cost,
    0
  );

  function resetForm() {
    setForm({
      name: "",
      category: "Meat",
      quantity: "",
      unit: "kg",
      minStock: "",
      cost: "",
    });
    setEditingId(null);
    setShowForm(false);
  }

  function openAddForm() {
    setEditingId(null);
    setForm({
      name: "",
      category: "Meat",
      quantity: "",
      unit: "kg",
      minStock: "",
      cost: "",
    });
    setShowForm(true);
  }

  async function saveItem() {
    if (
      !form.name.trim() ||
      form.quantity === "" ||
      form.minStock === "" ||
      form.cost === ""
    ) {
      setError("Please fill in all required fields.");
      return;
    }

    const quantity = Number(form.quantity);
    const minStock = Number(form.minStock);
    const cost = Number(form.cost);

    if (
      !Number.isFinite(quantity) ||
      !Number.isFinite(minStock) ||
      !Number.isFinite(cost) ||
      quantity < 0 ||
      minStock < 0 ||
      cost < 0
    ) {
      setError("Please enter valid non-negative numbers.");
      return;
    }

    setSaving(true);
    setError("");

    const itemData = {
      item_name: form.name.trim(),
      category: form.category,
      unit: form.unit,
      quantity,
      minimum_quantity: minStock,
      cost_per_unit: cost,
    };

    if (editingId !== null) {
      const { error } = await supabase
        .from("inventory")
        .update(itemData)
        .eq("id", editingId);

      if (error) {
        setError(error.message);
        setSaving(false);
        return;
      }
    } else {
      const { error } = await supabase
        .from("inventory")
        .insert(itemData);

      if (error) {
        setError(error.message);
        setSaving(false);
        return;
      }
    }

    resetForm();
    setSaving(false);
    await loadItems();
  }

  function editItem(item: InventoryItem) {
    setForm({
      name: item.name,
      category: item.category,
      quantity: String(item.quantity),
      unit: item.unit,
      minStock: String(item.minStock),
      cost: String(item.cost),
    });

    setEditingId(item.id);
    setError("");
    setShowForm(true);
  }

  async function deleteItem(id: number) {
    if (!window.confirm("Are you sure you want to delete this item?")) {
      return;
    }

    setError("");

    const { error } = await supabase
      .from("inventory")
      .delete()
      .eq("id", id);

    if (error) {
      setError(error.message);
      return;
    }

    setItems((current) => current.filter((item) => item.id !== id));
  }

  return (
    <main className="min-h-screen bg-[#F7F3E8] p-4 text-[#28291F] sm:p-6 lg:p-8">
      <div className="w-full">

        <PageHeading title="Inventory Management" subtitle="Manage ingredients, stock levels and inventory value." action={<button
            onClick={openAddForm}
            className="rounded-xl bg-[#596333] px-5 py-3 font-semibold transition hover:bg-[#748044]"
          >
            + Add Inventory Item
          </button>} />

        {error && (
          <div className="mb-6 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
            {error}
          </div>
        )}

        {/* Statistics */}
        <div className="mb-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <div className="ros-hover-shine group rounded-2xl bg-[#FCFAF2] p-4 transition duration-300 hover:-translate-y-1 hover:shadow-lg sm:p-6">
            <p className="text-sm text-[#6A695A]">Total Items</p>
            <h2 className="mt-3 text-3xl font-bold">
              <AnimatedNumber value={items.length} loading={loading} duration={400} />
            </h2>
          </div>

          <div className="ros-hover-shine group rounded-2xl bg-[#FCFAF2] p-4 transition duration-300 hover:-translate-y-1 hover:shadow-lg sm:p-6">
            <p className="text-sm text-[#6A695A]">Low Stock Items</p>
            <h2 className="mt-3 text-3xl font-bold text-red-400">
              <AnimatedNumber value={lowStockItems.length} loading={loading} duration={400} />
            </h2>
          </div>

          <div className="ros-hover-shine group rounded-2xl bg-[#FCFAF2] p-4 transition duration-300 hover:-translate-y-1 hover:shadow-lg sm:p-6">
            <p className="text-sm text-[#6A695A]">Total Stock Value</p>
            <h2 className="mt-3 text-3xl font-bold">
              <AnimatedNumber value={`Rs. ${Math.round(totalStockValue)}`} loading={loading} duration={450} />
            </h2>
          </div>
        </div>

        {/* Low Stock Alert */}
        {lowStockItems.length > 0 && (
          <div className="mb-6 rounded-xl border border-red-500/30 bg-red-500/10 p-5">
            <h3 className="font-semibold text-red-300">
              Low Stock Alert
            </h3>
            <p className="mt-2 text-sm text-[#6A695A]">
              {lowStockItems.map((item) => item.name).join(", ")}
              {" "}need restocking.
            </p>
          </div>
        )}

        {/* Search and Filters */}
        <div className="mb-6 flex flex-wrap gap-3">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search inventory..."
            className="min-w-[220px] flex-1 rounded-xl border border-[#414923] bg-[#FCFAF2] p-4 outline-none"
          />

          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="rounded-xl border border-[#414923] bg-[#FCFAF2] px-5 py-3 outline-none"
          >
            <option>All</option>
            <option>Low Stock</option>
            <option>In Stock</option>
          </select>
        </div>

        {/* Inventory Table */}
        <div className="overflow-x-auto rounded-2xl bg-[#FCFAF2]">
          <table className="w-full min-w-[850px] text-left">
            <thead className="border-b border-[#414923] text-sm text-[#6E6B58]">
              <tr>
                <th className="p-5">Item Name</th>
                <th className="p-5">Category</th>
                <th className="p-5">Quantity</th>
                <th className="p-5">Minimum Stock</th>
                <th className="p-5">Cost / Unit</th>
                <th className="p-5">Stock Value</th>
                <th className="p-5">Status</th>
                <th className="p-5"><div className="flex items-center gap-3"><span>Actions</span>{filteredItems.length > 15 && <button type="button" onClick={() => setShowAllItems((value) => !value)} className="rounded-lg border border-[#414923] px-3 py-1 text-xs font-semibold text-[#28291F] hover:bg-[#E7E1D0]">{showAllItems ? "Show less" : ("See all (" + filteredItems.length + ")")}</button>}</div></th>
              </tr>
            </thead>

            <tbody>
              {(showAllItems ? filteredItems : filteredItems.slice(0, 15)).map((item) => (
                <tr
                  key={item.id}
                  className="ros-hover-shine-row border-b border-[#414923]/50 transition-colors hover:bg-white/40"
                >
                  <td className="p-5 font-semibold">{item.name}</td>
                  <td className="p-5">{item.category}</td>
                  <td className="p-5">
                    {item.quantity} {item.unit}
                  </td>
                  <td className="p-5">
                    {item.minStock} {item.unit}
                  </td>
                  <td className="p-5">
                    Rs. {item.cost.toLocaleString()}
                  </td>
                  <td className="p-5">
                    Rs. {(item.quantity * item.cost).toLocaleString()}
                  </td>
                  <td className="p-5">
                    {item.quantity <= item.minStock ? (
                      <span className="rounded-full bg-red-500/15 px-3 py-1 text-xs text-red-300">
                        Low Stock
                      </span>
                    ) : (
                      <span className="rounded-full bg-green-500/15 px-3 py-1 text-xs text-green-300">
                        In Stock
                      </span>
                    )}
                  </td>
                  <td className="p-5">
                    <div className="flex gap-3">
                      <button
                        onClick={() => editItem(item)}
                        className="text-[#6E6B58] hover:text-white"
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => deleteItem(item.id)}
                        className="text-red-300 hover:text-red-800"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}

              {loading && (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-[#6A695A]">
                    Loading inventory...
                  </td>
                </tr>
              )}

              {!loading && filteredItems.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="p-8 text-center text-[#6A695A]"
                  >
                    No inventory items found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Add / Edit Form */}
        {showForm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/70 p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="inventory-form-title" className="my-auto max-h-[calc(100dvh-2rem)] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#414923] bg-[#FCFAF2] p-4 sm:p-6">
              <h2 id="inventory-form-title" className="mb-6 text-2xl font-bold">
                {editingId !== null ? "Edit Inventory Item" : "Add Inventory Item"}
              </h2>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-2 block text-sm text-[#6E6B58]">
                    Item Name *
                  </label>
                  <input
                    value={form.name}
                    onChange={(e) =>
                      setForm({ ...form, name: e.target.value })
                    }
                    placeholder="Enter item name"
                    className="w-full rounded-lg border border-[#414923] bg-[#F7F3E8] p-3 outline-none"
                  />
                </div>

                <div>
                  <label className="mb-2 block text-sm text-[#6E6B58]">
                    Category
                  </label>
                  <select
                    value={form.category}
                    onChange={(e) =>
                      setForm({ ...form, category: e.target.value })
                    }
                    className="w-full rounded-lg border border-[#414923] bg-[#F7F3E8] p-3 outline-none"
                  >
                    <option>Meat</option>
                    <option>Dairy</option>
                    <option>Vegetables</option>
                    <option>Dry Goods</option>
                    <option>Other</option>
                  </select>
                </div>

                <div>
                  <label className="mb-2 block text-sm text-[#6E6B58]">
                    Quantity *
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={form.quantity}
                    onChange={(e) =>
                      setForm({ ...form, quantity: e.target.value })
                    }
                    placeholder="Enter quantity"
                    className="w-full rounded-lg border border-[#414923] bg-[#F7F3E8] p-3 outline-none"
                  />
                </div>

                <div>
                  <label className="mb-2 block text-sm text-[#6E6B58]">
                    Unit
                  </label>
                  <select
                    value={form.unit}
                    onChange={(e) =>
                      setForm({ ...form, unit: e.target.value })
                    }
                    className="w-full rounded-lg border border-[#414923] bg-[#F7F3E8] p-3 outline-none"
                  >
                    <option>kg</option>
                    <option>liters</option>
                    <option>pieces</option>
                    <option>packs</option>
                    <option>grams</option>
                  </select>
                </div>

                <div>
                  <label className="mb-2 block text-sm text-[#6E6B58]">
                    Minimum Stock *
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={form.minStock}
                    onChange={(e) =>
                      setForm({ ...form, minStock: e.target.value })
                    }
                    placeholder="Minimum stock level"
                    className="w-full rounded-lg border border-[#414923] bg-[#F7F3E8] p-3 outline-none"
                  />
                </div>

                <div>
                  <label className="mb-2 block text-sm text-[#6E6B58]">
                    Cost Per Unit (Rs.) *
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={form.cost}
                    onChange={(e) =>
                      setForm({ ...form, cost: e.target.value })
                    }
                    placeholder="Enter cost"
                    className="w-full rounded-lg border border-[#414923] bg-[#F7F3E8] p-3 outline-none"
                  />
                </div>
              </div>

              <div className="mt-6 flex flex-wrap justify-end gap-3">
                <button
                  type="button"
                  onClick={resetForm}
                  disabled={saving}
                  className="rounded-lg bg-[#E7E1D0] px-5 py-3 disabled:opacity-50"
                >
                  Cancel
                </button>

                <button
                  type="button"
                  onClick={saveItem}
                  disabled={saving}
                  className="rounded-lg bg-[#596333] px-5 py-3 font-semibold hover:bg-[#748044] disabled:opacity-50"
                >
                  {saving
                    ? "Saving..."
                    : editingId !== null
                      ? "Update Item"
                      : "Save Item"}
                </button>
              </div>
            </div>
          </div>
        )}

        <InventoryOperations
          items={items}
          onRefresh={loadItems}
        />

        <p className="mt-6 text-xs text-[#6A695A]">
          Inventory data is saved in your Supabase database.
        </p>
      </div>
    </main>
  );
}
