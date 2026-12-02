"use client";

import { useEffect, useState } from "react";
import { createClient } from "../../lib/supabase-browser";
import PageHeading from "../../components/page-heading";
import { priceAfterDiscount } from "@/lib/menu-pricing";
import AnimatedNumber from "@/components/animated-number";

type MenuItem = {
  id: number;
  name: string;
  category: string;
  price: number;
  price_medium: number | null;
  price_large: number | null;
  price_xl: number | null;
  discount_percentage: number;
  image_url: string | null;
  available: boolean;
};

function displayPrice(item: MenuItem, discounted = true) {
  const prices = [item.price, item.price_medium, item.price_large, item.price_xl]
    .filter((value): value is number => value != null && value > 0);
  const shownPrices = discounted
    ? prices.map((value) => priceAfterDiscount(value, item.discount_percentage))
    : prices;
  if (shownPrices.length > 1) {
    return `Rs. ${Math.min(...shownPrices).toLocaleString()} – Rs. ${Math.max(...shownPrices).toLocaleString()}`;
  }
  return `Rs. ${(shownPrices[0] ?? item.price).toLocaleString()}`;
}

export default function MenuPage() {
  const supabase = createClient();

  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);

  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [hasSizes, setHasSizes] = useState(false);
  const [priceMedium, setPriceMedium] = useState("");
  const [priceLarge, setPriceLarge] = useState("");
  const [priceXl, setPriceXl] = useState("");
  const [discountPercentage, setDiscountPercentage] = useState("0");
  const [imageUrl, setImageUrl] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState("");
  const [newCategory, setNewCategory] = useState("Burgers");

  async function loadItems() {
    setLoading(true);
    setError("");

    const { data, error } = await supabase
      .from("menu_items")
      .select("id, name, category, price, price_medium, price_large, price_xl, discount_percentage, image_url, is_available")
      .order("id", { ascending: true });

    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }

    setItems(
      (data || []).map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category,
        price: Number(item.price),
        price_medium: item.price_medium == null ? null : Number(item.price_medium),
        price_large: item.price_large == null ? null : Number(item.price_large),
        price_xl: item.price_xl == null ? null : Number(item.price_xl),
        discount_percentage: Number(item.discount_percentage || 0),
        image_url: item.image_url || null,
        available: item.is_available,
      }))
    );

    setLoading(false);
  }

  useEffect(() => {
    void (async () => {
      await loadItems();
    })();
  }, []);

  useEffect(() => {
    return () => {
      if (imagePreview.startsWith("blob:")) URL.revokeObjectURL(imagePreview);
    };
  }, [imagePreview]);

  const categories = [
    "All",
    ...Array.from(new Set(items.map((item) => item.category))),
  ];

  const filteredItems = items.filter((item) => {
    const matchesSearch = item.name
      .toLowerCase()
      .includes(search.toLowerCase());

    const matchesCategory =
      category === "All" || item.category === category;

    return matchesSearch && matchesCategory;
  });

  function openAddForm() {
    setEditingId(null);
    setName("");
    setPrice("");
    setHasSizes(false);
    setPriceMedium("");
    setPriceLarge("");
    setPriceXl("");
    setDiscountPercentage("0");
    setImageUrl("");
    setImageFile(null);
    setImagePreview("");
    setNewCategory("Burgers");
    setShowForm(true);
  }

  function openEditForm(item: MenuItem) {
    setEditingId(item.id);
    setName(item.name);
    setPrice(String(item.price));
    setHasSizes([item.price_medium, item.price_large, item.price_xl].some((value) => value != null && value > 0));
    setPriceMedium(String(item.price_medium ?? ""));
    setPriceLarge(String(item.price_large ?? ""));
    setPriceXl(String(item.price_xl ?? ""));
    setDiscountPercentage(String(item.discount_percentage || 0));
    setImageUrl(item.image_url || "");
    setImageFile(null);
    setImagePreview(item.image_url || "");
    setNewCategory(item.category);
    setShowForm(true);
  }

  async function saveItem(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (!name.trim() || !price || Number(price) <= 0) return;

    if (!Number.isFinite(Number(discountPercentage)) || Number(discountPercentage) < 0 || Number(discountPercentage) > 100) {
      setError("Discount must be between 0% and 100%.");
      return;
    }

    const optionalSizePrices = [priceMedium, priceLarge, priceXl];
    if (hasSizes && optionalSizePrices.every((value) => !value.trim())) {
      setError("Enter at least one additional size price, or turn off size options.");
      return;
    }
    if (hasSizes && optionalSizePrices.some((value) => value.trim() && (!Number.isFinite(Number(value)) || Number(value) <= 0))) {
      setError("Every size price you enter must be greater than zero.");
      return;
    }

    setSaving(true);
    setError("");

    let savedImageUrl = imageUrl || null;
    if (imageFile) {
      const extension = imageFile.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
      const imagePath = `menu-items/${crypto.randomUUID()}.${extension}`;
      const { error: uploadError } = await supabase.storage
        .from("product-images")
        .upload(imagePath, imageFile, {
          cacheControl: "3600",
          contentType: imageFile.type,
          upsert: false,
        });

      if (uploadError) {
        setError(`Could not upload the picture: ${uploadError.message}`);
        setSaving(false);
        return;
      }

      savedImageUrl = supabase.storage.from("product-images").getPublicUrl(imagePath).data.publicUrl;
    }

    const itemData = {
      name: name.trim(),
      price: Number(price),
      price_medium: hasSizes && priceMedium.trim() ? Number(priceMedium) : null,
      price_large: hasSizes && priceLarge.trim() ? Number(priceLarge) : null,
      price_xl: hasSizes && priceXl.trim() ? Number(priceXl) : null,
      discount_percentage: Number(discountPercentage),
      image_url: savedImageUrl,
      category: newCategory,
    };

    if (editingId !== null) {
      const { error } = await supabase
        .from("menu_items")
        .update(itemData)
        .eq("id", editingId);

      if (error) {
        setError(error.message);
        setSaving(false);
        return;
      }
    } else {
      const { error } = await supabase
        .from("menu_items")
        .insert({
          ...itemData,
          description: hasSizes
            ? `${name.trim()} · Choose your preferred size`
            : name.trim(),
          is_available: true,
        });

      if (error) {
        setError(error.message);
        setSaving(false);
        return;
      }
    }

    setShowForm(false);
    setSaving(false);
    await loadItems();
  }

  async function deleteItem(id: number) {
    if (!window.confirm("Are you sure you want to delete this item?")) {
      return;
    }

    setError("");

    const { error } = await supabase
      .from("menu_items")
      .delete()
      .eq("id", id);

    if (error) {
      setError(error.message);
      return;
    }

    setItems((current) => current.filter((item) => item.id !== id));
  }

  async function toggleAvailability(item: MenuItem) {
    setError("");

    const newAvailability = !item.available;

    const { error } = await supabase
      .from("menu_items")
      .update({ is_available: newAvailability })
      .eq("id", item.id);

    if (error) {
      setError(error.message);
      return;
    }

    setItems((current) =>
      current.map((currentItem) =>
        currentItem.id === item.id
          ? { ...currentItem, available: newAvailability }
          : currentItem
      )
    );
  }

  return (
    <main className="min-h-screen bg-[#F7F3E8] p-4 text-[#28291F] sm:p-5 lg:p-8">
      <div className="mx-auto max-w-7xl">

        <PageHeading title="Menu Management" subtitle="Manage your restaurant food items, prices and availability." />

        {error && (
          <div className="mb-5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
            {error}
          </div>
        )}

        <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
          <div className="ros-hover-shine group rounded-2xl border border-white/10 bg-[#FCFAF2] p-5 transition duration-300 hover:-translate-y-1 hover:shadow-lg">
            <p className="text-sm text-[#6A695A]">Total Items</p>
            <p className="mt-2 text-3xl font-bold tabular-nums"><AnimatedNumber value={items.length} loading={loading} duration={400} /></p>
          </div>

          <div className="ros-hover-shine group rounded-2xl border border-white/10 bg-[#FCFAF2] p-5 transition duration-300 hover:-translate-y-1 hover:shadow-lg">
            <p className="text-sm text-[#6A695A]">Available</p>
            <p className="mt-2 text-3xl font-bold text-green-300">
              {items.filter((item) => item.available).length}
            </p>
          </div>

          <div className="ros-hover-shine group col-span-2 rounded-2xl border border-white/10 bg-[#FCFAF2] p-5 transition duration-300 hover:-translate-y-1 hover:shadow-lg md:col-span-1">
            <p className="text-sm text-[#6A695A]">Unavailable</p>
            <p className="mt-2 text-3xl font-bold text-red-300">
              {items.filter((item) => !item.available).length}
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#FCFAF2] p-4 sm:p-5 lg:p-6">
          <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-xl font-bold">Food Items</h2>

            <button
              onClick={openAddForm}
              className="rounded-xl bg-[#99A269] px-5 py-3 text-sm font-semibold hover:bg-[#596333]"
            >
              + Add New Item
            </button>
          </div>

          <div className="mb-6 flex flex-col gap-3 sm:flex-row">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search food items..."
              className="w-full rounded-xl border border-white/10 bg-[#F7F3E8] px-4 py-3 text-sm outline-none focus:border-[#99A269] md:max-w-xs"
            />

            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="rounded-xl border border-white/10 bg-[#F7F3E8] px-4 py-3 text-sm outline-none"
            >
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[650px] text-left text-sm">
              <thead>
                <tr className="border-b border-white/10 text-[#6A695A]">
                  <th className="p-4">Food Item</th>
                  <th className="p-4">Category</th>
                  <th className="p-4">Price</th>
                  <th className="p-4">Availability</th>
                  <th className="p-4">Actions</th>
                </tr>
              </thead>

              <tbody>
                {!loading &&
                  filteredItems.map((item) => (
                    <tr
                      key={item.id}
                      className="ros-hover-shine-row border-b border-white/5 transition hover:bg-white/[0.03]"
                    >
                      <td className="p-4 font-semibold">{item.name}</td>
                      <td className="p-4 text-[#6A695A]">
                        {item.category}
                      </td>
                      <td className="p-4 font-semibold">
                        {item.discount_percentage > 0 ? <>
                          <span className="mr-2 block text-xs font-normal text-[#6A695A] line-through">{displayPrice(item, false)}</span>
                          <span>{displayPrice(item)}</span>
                          <span className="ml-2 rounded-full bg-red-100 px-2 py-1 text-[10px] font-bold text-red-800">{item.discount_percentage}% OFF</span>
                        </> : displayPrice(item)}
                      </td>

                      <td className="p-4">
                        <button
                          onClick={() => toggleAvailability(item)}
                          className={`rounded-full px-3 py-1 text-xs font-semibold ${
                            item.available
                              ? "bg-green-500/15 text-green-300"
                              : "bg-red-500/15 text-red-300"
                          }`}
                        >
                          {item.available ? "Available" : "Unavailable"}
                        </button>
                      </td>

                      <td className="p-4">
                        <div className="flex gap-2">
                          <button
                            onClick={() => openEditForm(item)}
                            className="rounded-lg bg-blue-500/15 px-3 py-2 text-xs text-blue-800"
                          >
                            Edit
                          </button>

                          <button
                            onClick={() => deleteItem(item.id)}
                            className="rounded-lg bg-red-500/15 px-3 py-2 text-xs text-red-300"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>

            {loading && (
              <p className="py-10 text-center text-[#6A695A]">
                Loading menu items...
              </p>
            )}

            {!loading && filteredItems.length === 0 && (
              <p className="py-10 text-center text-[#6A695A]">
                No food items found.
              </p>
            )}
          </div>
        </div>

        {showForm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
            <form
              role="dialog"
              aria-modal="true"
              aria-labelledby="menu-item-form-title"
              onSubmit={saveItem}
              className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-white/10 bg-[#FCFAF2] p-4 sm:p-6"
            >
              <h2 id="menu-item-form-title" className="mb-6 text-xl font-bold">
                {editingId !== null ? "Edit Food Item" : "Add New Food Item"}
              </h2>

              <label className="mb-2 block text-sm text-[#6A695A]">
                Food Name
              </label>

              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Chicken Burger"
                className="mb-4 w-full rounded-xl border border-white/10 bg-[#F7F3E8] px-4 py-3 outline-none"
              />

              <label className="mb-2 flex cursor-pointer items-center gap-3 text-sm text-[#6A695A]">
                <input
                  type="checkbox"
                  checked={hasSizes}
                  onChange={(event) => setHasSizes(event.target.checked)}
                  className="h-4 w-4 accent-[#99A269]"
                />
                This item has different sizes
              </label>

              <label className="mb-2 block text-sm text-[#6A695A]">
                {hasSizes ? "Small Price (Rs.)" : "Price (Rs.)"}
              </label>

              <input
                required
                type="number"
                min="1"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="e.g. 500"
                className="mb-4 w-full rounded-xl border border-white/10 bg-[#F7F3E8] px-4 py-3 outline-none"
              />

              {hasSizes && (
                <div className="mb-4 grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-2 block text-sm text-[#6A695A]">Medium Price (Rs.)</label>
                    <input type="number" min="1" value={priceMedium} onChange={(e) => setPriceMedium(e.target.value)} placeholder="Optional" className="w-full rounded-xl border border-white/10 bg-[#F7F3E8] px-3 py-3 outline-none" />
                  </div>
                  <div>
                    <label className="mb-2 block text-sm text-[#6A695A]">Large Price (Rs.)</label>
                    <input type="number" min="1" value={priceLarge} onChange={(e) => setPriceLarge(e.target.value)} placeholder="Optional" className="w-full rounded-xl border border-white/10 bg-[#F7F3E8] px-3 py-3 outline-none" />
                  </div>
                  <div>
                    <label className="mb-2 block text-sm text-[#6A695A]">XL Price (Rs.)</label>
                    <input type="number" min="1" value={priceXl} onChange={(e) => setPriceXl(e.target.value)} placeholder="Optional" className="w-full rounded-xl border border-white/10 bg-[#F7F3E8] px-3 py-3 outline-none" />
                  </div>
                </div>
              )}

              <label className="mb-2 block text-sm text-[#6A695A]" htmlFor="menu-item-discount">Discount Percentage (%)</label>
              <div className="relative mb-5">
                <input id="menu-item-discount" type="number" min="0" max="100" step="0.01" value={discountPercentage} onChange={(event) => setDiscountPercentage(event.target.value)} placeholder="0" className="w-full rounded-xl border border-white/10 bg-[#F7F3E8] px-4 py-3 pr-10 outline-none" />
                <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm text-[#6A695A]">%</span>
                <p className="mt-1 text-xs text-[#6A695A]">Enter 0 for no discount. The percentage applies to every size.</p>
              </div>

              <label className="mb-2 block text-sm text-[#6A695A]">Category</label>

              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                className="mb-6 w-full rounded-xl border border-white/10 bg-[#F7F3E8] px-4 py-3 outline-none"
              >
                {["Burgers", "Pizza", "Sides", "Drinks", "Desserts", "Other"].map(
                  (cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  )
                )}
              </select>

              <div className="mb-6">
                <label htmlFor="menu-item-image" className="mb-2 block text-sm text-[#6A695A]">
                  Food Picture (optional)
                </label>
                {imagePreview && (
                  <div className="mb-3 flex items-center gap-3">
                    <img src={imagePreview} alt="Menu item preview" className="h-20 w-24 rounded-lg object-cover" />
                    <button
                      type="button"
                      onClick={() => {
                        setImageUrl("");
                        setImageFile(null);
                        setImagePreview("");
                      }}
                      className="text-sm text-red-300 hover:text-red-800"
                    >
                      Remove picture
                    </button>
                  </div>
                )}
                <input
                  id="menu-item-image"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    if (!file) return;
                    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
                      setError("Choose a PNG, JPG, or WebP image.");
                      event.currentTarget.value = "";
                      return;
                    }
                    if (file.size > 5 * 1024 * 1024) {
                      setError("The picture must be 5 MB or smaller.");
                      event.currentTarget.value = "";
                      return;
                    }
                    setError("");
                    setImageFile(file);
                    setImagePreview(URL.createObjectURL(file));
                  }}
                  className="w-full rounded-xl border border-white/10 bg-[#F7F3E8] px-3 py-3 text-sm text-[#6A695A] file:mr-3 file:rounded-lg file:border-0 file:bg-[#596333] file:px-3 file:py-2 file:text-white"
                />
                <p className="mt-2 text-xs text-[#6A695A]/70">
                  Choose PNG, JPG, or WebP up to 5 MB. It will appear on the POS menu.
                </p>
              </div>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  disabled={saving}
                  className="flex-1 rounded-xl bg-[#F7F3E8] py-3 text-sm font-semibold"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 rounded-xl bg-[#99A269] py-3 text-sm font-semibold disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save Item"}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </main>
  );
}
