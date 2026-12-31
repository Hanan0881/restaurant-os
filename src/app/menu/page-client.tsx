"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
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

type MenuDealItem = { menu_item_id: number; quantity: number };
type MenuDeal = {
  id: number;
  name: string;
  discount_percentage: number;
  image_url: string | null;
  available: boolean;
  items: MenuDealItem[];
};
type ModifierDraft = { key: string; name: string; selection_mode: "single" | "multiple"; required: boolean; options: { name: string; price_delta: number }[] };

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
  const [deals, setDeals] = useState<MenuDeal[]>([]);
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
  const [modifierGroups, setModifierGroups] = useState<ModifierDraft[]>([]);
  const [newCategory, setNewCategory] = useState("Burgers");
  const [customCategory, setCustomCategory] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [savedCategories, setSavedCategories] = useState<string[]>([]);
  const [showCategoryForm, setShowCategoryForm] = useState(false);
  const [showManageCategories, setShowManageCategories] = useState(false);
  const [editingCategory, setEditingCategory] = useState<string | null>(null);
  const [renamedCategory, setRenamedCategory] = useState("");
  const [categoryActionError, setCategoryActionError] = useState("");
  const [categorySaving, setCategorySaving] = useState(false);
  const [showDealForm, setShowDealForm] = useState(false);
  const [editingDealId, setEditingDealId] = useState<number | null>(null);
  const [dealName, setDealName] = useState("");
  const [dealDiscount, setDealDiscount] = useState("0");
  const [dealQuantities, setDealQuantities] = useState<Record<number, number>>({});
  const [dealImageUrl, setDealImageUrl] = useState("");
  const [dealImageFile, setDealImageFile] = useState<File | null>(null);
  const [dealImagePreview, setDealImagePreview] = useState("");

  async function loadDeals(menuItems: MenuItem[]) {
    const { data: dealRows, error: dealsError } = await supabase
      .from("menu_deals")
      .select("id, name, discount_percentage, image_url, is_available")
      .order("id", { ascending: false });

    if (dealsError) {
      setError(`Could not load menu deals: ${dealsError.message}`);
      setDeals([]);
      return;
    }

    const ids = (dealRows || []).map((deal) => Number(deal.id));
    const { data: dealItemRows, error: dealItemsError } = ids.length
      ? await supabase.from("menu_deal_items").select("deal_id, menu_item_id, quantity").in("deal_id", ids)
      : { data: [], error: null };
    if (dealItemsError) {
      setError(`Could not load deal items: ${dealItemsError.message}`);
      setDeals([]);
      return;
    }

    const rowsByDeal = new Map<number, MenuDealItem[]>();
    for (const row of dealItemRows || []) {
      const dealId = Number(row.deal_id);
      rowsByDeal.set(dealId, [...(rowsByDeal.get(dealId) || []), {
        menu_item_id: Number(row.menu_item_id),
        quantity: Number(row.quantity),
      }]);
    }
    setDeals((dealRows || []).map((deal) => ({
      id: Number(deal.id),
      name: deal.name,
      discount_percentage: Number(deal.discount_percentage || 0),
      image_url: deal.image_url || null,
      available: Boolean(deal.is_available),
      items: rowsByDeal.get(Number(deal.id)) || [],
    })));
  }

  async function loadItems() {
    setLoading(true);
    setError("");
    const { data: categoryRows, error: categoryError } = await supabase.from("menu_categories").select("name").order("name");
    if (categoryError) setError(`Could not load categories: ${categoryError.message}`);
    setSavedCategories((categoryRows || []).map((row) => String(row.name)));

    const { data, error } = await supabase
      .from("menu_items")
      .select("id, name, category, price, price_medium, price_large, price_xl, discount_percentage, image_url, is_available")
      .order("id", { ascending: true });

    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }

    const loadedItems = (data || []).map((item) => ({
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
      }));
    setItems(loadedItems);
    await loadDeals(loadedItems);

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
      if (dealImagePreview.startsWith("blob:")) URL.revokeObjectURL(dealImagePreview);
    };
  }, [imagePreview, dealImagePreview]);

  const categories = [
    "All",
    ...Array.from(new Set([...savedCategories, ...items.map((item) => item.category)])),
  ];
  const itemCategories = Array.from(new Set([...savedCategories, ...items.map((item) => item.category)].filter(Boolean)));

  async function saveCategory(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = categoryName.trim().replace(/\s+/g, " ");
    if (!name || name.length > 80) { setError("Enter a category name of up to 80 characters."); return; }
    if (itemCategories.some((entry) => entry.toLowerCase() === name.toLowerCase())) { setError("That category already exists."); return; }
    setCategorySaving(true); setError("");
    const { error } = await supabase.from("menu_categories").insert({ name });
    setCategorySaving(false);
    if (error) { setError(`Could not save category: ${error.message}`); return; }
    setSavedCategories((current) => [...current, name]); setCategoryName(""); setShowCategoryForm(false);
  }

  async function renameCategory(oldName: string) {
    const name = renamedCategory.trim().replace(/\s+/g, " ");
    if (!name || name.length > 80) { setCategoryActionError("Enter a category name of up to 80 characters."); return; }
    setCategorySaving(true);
    setCategoryActionError("");
    const { error } = await supabase.rpc("rename_restaurant_menu_category", { p_old_name: oldName, p_new_name: name });
    setCategorySaving(false);
    if (error) { setCategoryActionError(error.message); return; }
    if (category === oldName) setCategory(name);
    setEditingCategory(null);
    await loadItems();
  }

  async function deleteCategory(name: string) {
    if (items.some((item) => item.category.trim().toLowerCase() === name.trim().toLowerCase())) {
      setCategoryActionError("Move the items to another category before deleting this category.");
      return;
    }
    if (!window.confirm(`Delete the category "${name}"?`)) return;
    setCategorySaving(true);
    setCategoryActionError("");
    const { error } = await supabase.rpc("delete_restaurant_menu_category", { p_name: name });
    setCategorySaving(false);
    if (error) { setCategoryActionError(error.message); return; }
    if (category === name) setCategory("All");
    setEditingCategory(null);
    await loadItems();
  }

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
    setNewCategory(itemCategories[0] || "");
    setCustomCategory(false);
    setModifierGroups([]);
    setShowForm(true);
  }

  async function openEditForm(item: MenuItem) {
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
    setCustomCategory(false);
    setModifierGroups([]);
    setShowForm(true);
    const { data: groups, error: groupsError } = await supabase.from("menu_item_modifier_groups").select("id, name, selection_mode, required").eq("menu_item_id", item.id).order("sort_order");
    if (groupsError) { setError(`Could not load item options: ${groupsError.message}`); return; }
    const groupIds = (groups || []).map((group) => Number(group.id));
    const { data: options, error: optionsError } = groupIds.length ? await supabase.from("menu_item_modifier_options").select("group_id, name, price_delta").in("group_id", groupIds).order("sort_order") : { data: [], error: null };
    if (optionsError) { setError(`Could not load item choices: ${optionsError.message}`); return; }
    setModifierGroups((groups || []).map((group) => ({ key: crypto.randomUUID(), name: group.name, selection_mode: group.selection_mode, required: group.required, options: (options || []).filter((option) => Number(option.group_id) === Number(group.id)).map((option) => ({ name: option.name, price_delta: Number(option.price_delta) })) })));
  }

  function openAddDealForm() {
    setEditingDealId(null);
    setDealName("");
    setDealDiscount("0");
    setDealQuantities({});
    setDealImageUrl("");
    setDealImageFile(null);
    setDealImagePreview("");
    setError("");
    setShowDealForm(true);
  }

  function openEditDealForm(deal: MenuDeal) {
    setEditingDealId(deal.id);
    setDealName(deal.name);
    setDealDiscount(String(deal.discount_percentage));
    setDealQuantities(Object.fromEntries(deal.items.map((line) => [line.menu_item_id, line.quantity])));
    setDealImageUrl(deal.image_url || "");
    setDealImageFile(null);
    setDealImagePreview(deal.image_url || "");
    setError("");
    setShowDealForm(true);
  }

  const selectedDealItems = Object.entries(dealQuantities)
    .map(([id, quantity]) => ({ menu_item_id: Number(id), quantity: Number(quantity) }))
    .filter((line) => line.quantity > 0);
  const dealBaseTotal = selectedDealItems.reduce((sum, line) => {
    const item = items.find((menuItem) => menuItem.id === line.menu_item_id);
    return sum + (item?.price || 0) * line.quantity;
  }, 0);
  const dealFinalTotal = priceAfterDiscount(dealBaseTotal, Number(dealDiscount) || 0);

  async function saveDeal(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dealName.trim()) {
      setError("Enter a name for this deal.");
      return;
    }
    if (selectedDealItems.length === 0) {
      setError("Choose at least one menu item for this deal.");
      return;
    }
    if (!Number.isFinite(Number(dealDiscount)) || Number(dealDiscount) < 0 || Number(dealDiscount) > 100) {
      setError("Deal discount must be between 0% and 100%.");
      return;
    }

    setSaving(true);
    setError("");
    let savedImageUrl = dealImageUrl || null;
    if (dealImageFile) {
      const { data: restaurantId, error: restaurantError } = await supabase.rpc("current_restaurant_id");
      if (restaurantError || !restaurantId) {
        setError("Could not verify this restaurant before uploading the deal picture. Refresh and try again.");
        setSaving(false);
        return;
      }
      const extension = dealImageFile.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
      const imagePath = `${restaurantId}/menu-deals/${crypto.randomUUID()}.${extension}`;
      const { error: uploadError } = await supabase.storage.from("product-images").upload(imagePath, dealImageFile, {
        cacheControl: "3600",
        contentType: dealImageFile.type,
        upsert: false,
      });
      if (uploadError) {
        setError(`Could not upload the deal picture: ${uploadError.message}`);
        setSaving(false);
        return;
      }
      savedImageUrl = supabase.storage.from("product-images").getPublicUrl(imagePath).data.publicUrl;
    }

    const { error: saveError } = await supabase.rpc("save_menu_deal", {
      p_deal_id: editingDealId,
      p_name: dealName.trim(),
      p_discount_percentage: Number(dealDiscount),
      p_image_url: savedImageUrl,
      p_items: selectedDealItems,
    });
    if (saveError) {
      setError(`Could not save the deal: ${saveError.message}`);
      setSaving(false);
      return;
    }

    setShowDealForm(false);
    setSaving(false);
    await loadItems();
  }

  async function deleteDeal(dealId: number) {
    if (!window.confirm("Delete this deal?")) return;
    const { error: deleteError } = await supabase.from("menu_deals").delete().eq("id", dealId);
    if (deleteError) {
      setError(`Could not delete the deal: ${deleteError.message}`);
      return;
    }
    setDeals((current) => current.filter((deal) => deal.id !== dealId));
  }

  async function toggleDealAvailability(deal: MenuDeal) {
    const { error: updateError } = await supabase.from("menu_deals").update({ is_available: !deal.available }).eq("id", deal.id);
    if (updateError) {
      setError(`Could not update the deal: ${updateError.message}`);
      return;
    }
    setDeals((current) => current.map((item) => item.id === deal.id ? { ...item, available: !deal.available } : item));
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
      const { data: restaurantId, error: restaurantError } = await supabase.rpc("current_restaurant_id");
      if (restaurantError || !restaurantId) {
        setError("Could not verify this restaurant before uploading the menu picture. Refresh and try again.");
        setSaving(false);
        return;
      }
      const extension = imageFile.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
      const imagePath = `${restaurantId}/menu-items/${crypto.randomUUID()}.${extension}`;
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

    let savedItemId = editingId;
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
      const { data: insertedItem, error } = await supabase
        .from("menu_items")
        .insert({
          ...itemData,
          description: hasSizes
            ? `${name.trim()} · Choose your preferred size`
            : name.trim(),
          is_available: true,
        }).select("id").single();

      if (error) {
        setError(error.message);
        setSaving(false);
        return;
      }
      savedItemId = Number(insertedItem.id);
    }

    if (savedItemId != null) {
      const { error: modifierError } = await supabase.rpc("save_menu_item_modifiers", {
        p_menu_item_id: savedItemId,
        p_groups: modifierGroups.map((group) => ({ name: group.name.trim(), selection_mode: group.selection_mode, required: group.required, options: group.options.filter((option) => option.name.trim()).map((option) => ({ name: option.name.trim(), price_delta: Number(option.price_delta) || 0 })) })),
      });
      if (modifierError) { setError(`Food item saved, but its options could not be saved: ${modifierError.message}`); setSaving(false); return; }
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
      <div className="w-full">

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
            <div className="flex flex-col gap-2 sm:flex-row">
              <button type="button" onClick={openAddForm} className="rounded-xl bg-[#99A269] px-5 py-3 text-sm font-semibold hover:bg-[#596333]">+ Add New Item</button>
              <button type="button" onClick={() => { setError(""); setShowCategoryForm(true); }} className="rounded-xl border border-[#596333]/30 px-5 py-3 text-sm font-semibold">+ Add Category</button>
              <button type="button" onClick={() => { setCategoryActionError(""); setEditingCategory(null); setShowManageCategories(true); }} className="rounded-xl border border-[#596333]/30 px-5 py-3 text-sm font-semibold">Manage Categories</button>
              <button type="button" onClick={openAddDealForm} className="rounded-xl border border-[#9f1d48]/25 bg-[#F5DDE6] px-5 py-3 text-sm font-semibold text-[#5e0d28] transition hover:-translate-y-0.5 hover:bg-[#f0c6d6]">+ Add New Deal</button>
            </div>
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

          {deals.length > 0 && <section className="mb-6 rounded-2xl border border-[#9f1d48]/15 bg-[#F7F3E8] p-4 sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-lg font-bold">Deals</h3><p className="text-xs text-[#6A695A]">Bundle multiple menu items with a deal discount.</p></div><span className="rounded-full bg-[#9f1d48]/10 px-3 py-1 text-xs font-bold text-[#5e0d28]">{deals.length} deals</span></div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {deals.map((deal) => {
                const lines = deal.items.map((line) => ({ line, item: items.find((menuItem) => menuItem.id === line.menu_item_id) })).filter((entry): entry is { line: MenuDealItem; item: MenuItem } => Boolean(entry.item));
                const subtotal = lines.reduce((sum, entry) => sum + entry.item.price * entry.line.quantity, 0);
                return <article key={deal.id} className="overflow-hidden rounded-2xl border border-[#9f1d48]/15 bg-[#FCFAF2] shadow-sm">
                  <div className="relative h-36 bg-[#F5DDE6]">{deal.image_url ? <img src={deal.image_url} alt={`${deal.name} deal`} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-sm font-semibold text-[#9f1d48]/65">No deal picture</div>}{deal.discount_percentage > 0 && <span className="absolute left-3 top-3 rounded-full bg-[#A8392D] px-3 py-1 text-xs font-extrabold text-white shadow">{deal.discount_percentage}% OFF</span>}</div>
                  <div className="p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><h4 className="truncate text-base font-bold">{deal.name}</h4><p className="mt-2 text-sm text-[#514F42]">{lines.map(({ line, item }) => `${line.quantity}× ${item.name}`).join(" · ") || "No items"}</p></div><button type="button" role="switch" aria-checked={deal.available} aria-label={`${deal.name} availability`} onClick={() => void toggleDealAvailability(deal)} style={{ display: "inline-flex", alignItems: "center", gap: 6, whiteSpace: "nowrap", flex: "none" }}><span aria-hidden="true" style={{ position: "relative", display: "inline-block", flex: "none", width: 36, height: 20, borderRadius: 9999, background: deal.available ? "#16a34a" : "rgba(239,68,68,.7)", transition: "background .2s" }}><span style={{ position: "absolute", top: 2, left: deal.available ? 18 : 2, width: 16, height: 16, borderRadius: 9999, background: "#fff", boxShadow: "0 1px 3px rgba(0,0,0,.3)", transition: "left .2s" }} /></span><span className={`text-[10px] font-bold ${deal.available ? "text-emerald-800" : "text-red-700"}`}>{deal.available ? "Available" : "Sold out"}</span></button></div>
                    <div className="mt-3 flex items-baseline gap-2 text-sm">{deal.discount_percentage > 0 && <span className="text-xs text-[#6A695A] line-through">Rs. {subtotal.toLocaleString()}</span>}<span className="font-extrabold text-[#5e0d28]">Rs. {priceAfterDiscount(subtotal, deal.discount_percentage).toLocaleString()}</span></div>
                    <div className="mt-4 flex gap-2"><button type="button" onClick={() => openEditDealForm(deal)} className="flex-1 rounded-lg bg-[#9f1d48]/10 px-3 py-2 text-xs font-bold text-[#5e0d28] hover:bg-[#9f1d48]/15">Edit deal</button><button type="button" onClick={() => void deleteDeal(deal.id)} className="rounded-lg bg-red-100 px-3 py-2 text-xs font-bold text-red-800 hover:bg-red-200">Delete</button></div>
                  </div>
                </article>;
              })}
            </div>
          </section>}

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
                        <button type="button" role="switch" aria-checked={item.available} aria-label={`${item.name} availability`} onClick={() => toggleAvailability(item)} style={{ display: "inline-flex", alignItems: "center", gap: 8, whiteSpace: "nowrap" }}><span aria-hidden="true" style={{ position: "relative", display: "inline-block", flex: "none", width: 44, height: 24, borderRadius: 9999, background: item.available ? "#16a34a" : "rgba(239,68,68,.7)", transition: "background .2s" }}><span style={{ position: "absolute", top: 2, left: item.available ? 22 : 2, width: 20, height: 20, borderRadius: 9999, background: "#fff", boxShadow: "0 1px 3px rgba(0,0,0,.3)", transition: "left .2s" }} /></span><span className={`text-xs font-semibold ${item.available ? "text-green-800" : "text-red-700"}`}>{item.available ? "Available" : "Sold out"}</span></button>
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

        {showManageCategories && createPortal(<div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-3 sm:p-6">
          <section role="dialog" aria-modal="true" aria-labelledby="manage-categories-title" className="max-h-[min(85dvh,45rem)] w-full max-w-lg overflow-y-auto rounded-2xl border border-[var(--theme-border)] bg-[var(--surface-raised)] p-4 text-[var(--foreground)] shadow-2xl sm:p-5">
            <div className="flex items-center justify-between gap-3"><h2 id="manage-categories-title" className="text-xl font-bold">Manage Categories</h2><button type="button" onClick={() => setShowManageCategories(false)} className="rounded-lg border px-3 py-2">Close</button></div>
            <p className="mt-2 text-sm text-[var(--muted)]">Renaming updates the category on all its menu items. Move items before deleting a category.</p>
            {categoryActionError && <p role="alert" className="mt-3 text-sm text-[var(--foreground)]">{categoryActionError}</p>}
            {!itemCategories.length && <p className="mt-4">No categories yet.</p>}
            <div className="mt-4 space-y-3">{itemCategories.map((name) => {
              const count = items.filter((item) => item.category.trim().toLowerCase() === name.trim().toLowerCase()).length;
              return <div key={name} className="rounded-xl border border-[#596333]/25 p-3">
                {editingCategory === name ? <form onSubmit={(event) => { event.preventDefault(); void renameCategory(name); }} className="flex flex-wrap gap-2">
                  <input aria-label="Category name" required maxLength={80} value={renamedCategory} onChange={(event) => setRenamedCategory(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-[var(--theme-border)] bg-[var(--theme-input-surface)] px-3 py-2 text-[var(--foreground)]" />
                  <button disabled={categorySaving} className="rounded-lg bg-[#596333] px-3 py-2 text-white">Save</button>
                  <button type="button" onClick={() => setEditingCategory(null)} className="px-2">Cancel</button>
                </form> : <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1"><p className="break-words font-semibold">{name}</p><p className="text-xs text-[var(--muted)]">{count} menu item{count === 1 ? "" : "s"}</p></div>
                  <button type="button" onClick={() => { setEditingCategory(name); setRenamedCategory(name); setCategoryActionError(""); }} className="rounded-lg border px-3 py-2">Edit</button>
                  <button type="button" disabled={categorySaving} onClick={() => void deleteCategory(name)} className="rounded-lg border border-red-500/50 px-3 py-2 text-red-500">Delete</button>
                </div>}
              </div>;
            })}</div>
          </section>
        </div>, document.body)}
        {showCategoryForm && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"><form role="dialog" aria-modal="true" aria-labelledby="category-form-title" onSubmit={saveCategory} className="w-full max-w-sm rounded-2xl bg-[#FCFAF2] p-5 shadow-xl"><h2 id="category-form-title" className="text-xl font-bold">Add Category</h2><label className="mt-4 block text-sm">Category name<input autoFocus required maxLength={80} value={categoryName} onChange={(event) => setCategoryName(event.target.value)} placeholder="e.g. Sandwich" className="mt-1 w-full rounded-xl border px-3 py-3" /></label>{error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}<div className="mt-4 flex justify-end gap-2"><button type="button" onClick={() => { setShowCategoryForm(false); setCategoryName(""); setError(""); }} className="px-3 py-2">Cancel</button><button type="submit" disabled={categorySaving} className="rounded-lg bg-[#596333] px-4 py-2 text-white disabled:opacity-50">{categorySaving ? "Saving…" : "Save category"}</button></div></form></div>}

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

              <section className="mb-5 rounded-xl border border-[#596333]/20 bg-[#F7F3E8] p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div><h3 className="font-bold">Item customizations</h3><p className="text-xs text-[#6A695A]">Add choices such as spice level or paid extras.</p></div>
                  <button type="button" onClick={() => setModifierGroups((current) => [...current, { key: crypto.randomUUID(), name: "", selection_mode: "multiple", required: false, options: [{ name: "", price_delta: 0 }] }])} className="rounded-lg bg-[#596333] px-3 py-2 text-xs font-bold text-white">+ Add choice group</button>
                </div>
                <div className="mt-3 space-y-3">
                  {modifierGroups.map((group, groupIndex) => <div key={group.key} className="rounded-lg border border-[#596333]/15 bg-[#FCFAF2] p-3">
                    <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
                      <input aria-label="Choice group name" value={group.name} onChange={(event) => setModifierGroups((current) => current.map((entry, index) => index === groupIndex ? { ...entry, name: event.target.value } : entry))} placeholder="Group name (e.g. Spice level)" className="min-w-0 rounded-lg border border-[#596333]/20 bg-white px-3 py-2 text-sm" />
                      <select aria-label="Choice selection type" value={group.selection_mode} onChange={(event) => setModifierGroups((current) => current.map((entry, index) => index === groupIndex ? { ...entry, selection_mode: event.target.value as "single" | "multiple" } : entry))} className="rounded-lg border border-[#596333]/20 bg-white px-2 py-2 text-sm"><option value="single">Choose one</option><option value="multiple">Choose any</option></select>
                      <button type="button" onClick={() => setModifierGroups((current) => current.filter((_, index) => index !== groupIndex))} className="rounded-lg px-2 text-sm text-red-700">Remove group</button>
                    </div>
                    <label className="mt-2 flex items-center gap-2 text-xs text-[#514F42]"><input type="checkbox" checked={group.required} onChange={(event) => setModifierGroups((current) => current.map((entry, index) => index === groupIndex ? { ...entry, required: event.target.checked } : entry))} />Customer must choose an option</label>
                    <div className="mt-3 space-y-2">{group.options.map((option, optionIndex) => <div key={`${group.key}-${optionIndex}`} className="grid grid-cols-[minmax(0,1fr)_7rem_auto] gap-2">
                      <input aria-label="Option name" value={option.name} onChange={(event) => setModifierGroups((current) => current.map((entry, index) => index === groupIndex ? { ...entry, options: entry.options.map((choice, i) => i === optionIndex ? { ...choice, name: event.target.value } : choice) } : entry))} placeholder="Option (e.g. Extra cheese)" className="min-w-0 rounded-lg border border-[#596333]/20 bg-white px-3 py-2 text-sm" />
                      <input aria-label="Extra charge in rupees" type="number" min="0" step="0.01" value={option.price_delta} onChange={(event) => setModifierGroups((current) => current.map((entry, index) => index === groupIndex ? { ...entry, options: entry.options.map((choice, i) => i === optionIndex ? { ...choice, price_delta: Number(event.target.value) } : choice) } : entry))} className="w-full rounded-lg border border-[#596333]/20 bg-white px-2 py-2 text-sm" />
                      <button type="button" aria-label="Remove option" onClick={() => setModifierGroups((current) => current.map((entry, index) => index === groupIndex ? { ...entry, options: entry.options.filter((_, i) => i !== optionIndex) } : entry))} className="px-2 text-red-700">×</button>
                    </div>)}</div>
                    <button type="button" onClick={() => setModifierGroups((current) => current.map((entry, index) => index === groupIndex ? { ...entry, options: [...entry.options, { name: "", price_delta: 0 }] } : entry))} className="mt-2 text-xs font-bold text-[#596333]">+ Add option</button>
                  </div>)}
                </div>
              </section>

              <label htmlFor="item-category" className="mb-2 block text-sm text-[#6A695A]">Category</label>
              {customCategory ? <div className="mb-6 flex gap-2"><input aria-label="New category name" value={categoryName} maxLength={80} onChange={(event) => setCategoryName(event.target.value)} className="min-w-0 flex-1 rounded-xl border px-3 py-2" /><button type="button" onClick={() => { setCustomCategory(false); setCategoryName(""); }} className="px-2 text-sm">Cancel</button><button type="button" disabled={categorySaving} onClick={async () => { const name = categoryName.trim().replace(/\s+/g, " "); if (!name) return; const existing = itemCategories.find((entry) => entry.toLowerCase() === name.toLowerCase()); if (existing) { setNewCategory(existing); setCustomCategory(false); setCategoryName(""); return; } setCategorySaving(true); const { error: saveError } = await supabase.from("menu_categories").insert({ name }); setCategorySaving(false); if (saveError) { setError(saveError.message); return; } setSavedCategories((current) => [...current, name]); setNewCategory(name); setCustomCategory(false); setCategoryName(""); }} className="rounded-lg bg-[#596333] px-3 text-white">Save</button></div> : <div className="mb-6 flex gap-2"><select id="item-category" required value={newCategory} onChange={(e) => setNewCategory(e.target.value)} className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#F7F3E8] px-4 py-3 outline-none"><option value="">Choose category</option>{itemCategories.map((cat) => <option key={cat} value={cat}>{cat}</option>)}</select><button type="button" onClick={() => { setCategoryName(""); setCustomCategory(true); }} className="rounded-xl border px-3 text-sm font-semibold">+ New</button></div>}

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

        {showDealForm && <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-3 sm:p-5">
          <form role="dialog" aria-modal="true" aria-labelledby="menu-deal-form-title" onSubmit={saveDeal} className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto overscroll-contain rounded-2xl border border-[#9f1d48]/20 bg-[#FCFAF2] p-4 shadow-2xl sm:p-6">
            <div className="mb-5 flex items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[0.18em] text-[#9f1d48]">Menu Management</p><h2 id="menu-deal-form-title" className="mt-1 text-xl font-extrabold text-[#28291F]">{editingDealId === null ? "Add New Deal" : "Edit Deal"}</h2></div><button type="button" onClick={() => setShowDealForm(false)} disabled={saving} aria-label="Close deal form" className="rounded-lg px-3 py-1 text-xl text-[#6A695A] hover:bg-[#F5DDE6]">×</button></div>
            {error && <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
            <label htmlFor="deal-name" className="mb-2 block text-sm font-semibold text-[#514F42]">Deal name</label>
            <input id="deal-name" required maxLength={80} value={dealName} onChange={(event) => setDealName(event.target.value)} placeholder="e.g. Family Pizza Deal" className="mb-4 w-full rounded-xl border border-[#596333]/20 bg-[#F7F3E8] px-4 py-3 outline-none focus:border-[#9f1d48]" />

            <div className="mb-4 rounded-xl border border-[#9f1d48]/15 bg-[#F8EAF0] p-3">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-bold text-[#5e0d28]">Choose deal items</h3><p className="text-xs text-[#6A695A]">Select menu items, then set how many of each go in the deal.</p></div><span className="rounded-full bg-white/70 px-3 py-1 text-xs font-bold text-[#5e0d28]">{selectedDealItems.length} selected</span></div>
              {items.filter((item) => item.available || Boolean(dealQuantities[item.id])).length === 0 ? <p className="rounded-lg bg-white/70 p-4 text-sm text-[#6A695A]">Add available menu items before creating a deal.</p> : <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                {items.filter((item) => item.available || Boolean(dealQuantities[item.id])).map((item) => {
                  const selected = Boolean(dealQuantities[item.id]);
                  return <div key={item.id} className="flex items-center gap-3 rounded-xl border border-[#9f1d48]/10 bg-[#FCFAF2] p-3">
                    <input id={`deal-item-${item.id}`} type="checkbox" checked={selected} onChange={(event) => setDealQuantities((current) => {
                      const next = { ...current };
                      if (event.target.checked) next[item.id] = 1;
                      else delete next[item.id];
                      return next;
                    })} className="h-4 w-4 accent-[#9f1d48]" />
                    <label htmlFor={`deal-item-${item.id}`} className="min-w-0 flex-1 cursor-pointer"><span className="block truncate text-sm font-semibold">{item.name}{!item.available && <span className="ml-2 text-[10px] font-normal text-red-700">Unavailable</span>}</span><span className="mt-0.5 block text-xs text-[#6A695A]">Base price Rs. {item.price.toLocaleString()}</span></label>
                    <label className="sr-only" htmlFor={`deal-quantity-${item.id}`}>Quantity of {item.name}</label><input id={`deal-quantity-${item.id}`} type="number" min="1" max="99" step="1" disabled={!selected} value={selected ? dealQuantities[item.id] : 1} onChange={(event) => setDealQuantities((current) => ({ ...current, [item.id]: Math.max(1, Math.min(99, Number(event.target.value) || 1)) }))} className="w-20 rounded-lg border border-[#596333]/20 bg-white px-2 py-2 text-center text-sm font-bold disabled:opacity-40" />
                  </div>;
                })}
              </div>}
              <p className="mt-2 text-[11px] text-[#6A695A]">Deals use each selected menu item’s base price; size choices are not included.</p>
            </div>

            <label htmlFor="deal-discount" className="mb-2 block text-sm font-semibold text-[#514F42]">Deal discount (%)</label>
            <div className="relative mb-4"><input id="deal-discount" type="number" min="0" max="100" step="0.01" value={dealDiscount} onChange={(event) => setDealDiscount(event.target.value)} className="w-full rounded-xl border border-[#596333]/20 bg-[#F7F3E8] px-4 py-3 pr-10 outline-none focus:border-[#9f1d48]" /><span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm text-[#6A695A]">%</span></div>

            <div className="mb-4 rounded-xl border border-[#596333]/15 bg-[#F7F3E8] p-3"><div className="flex items-center justify-between text-sm"><span className="text-[#6A695A]">Items total</span><span className={Number(dealDiscount) > 0 ? "line-through text-[#6A695A]" : "font-bold"}>Rs. {dealBaseTotal.toLocaleString()}</span></div><div className="mt-1 flex items-center justify-between text-sm"><span className="font-semibold">Deal price</span><span className="font-extrabold text-[#5e0d28]">Rs. {dealFinalTotal.toLocaleString()}</span></div></div>

            <div className="mb-5"><label htmlFor="deal-picture" className="mb-2 block text-sm font-semibold text-[#514F42]">Deal picture (optional)</label>{dealImagePreview && <div className="mb-3 flex items-center gap-3"><img src={dealImagePreview} alt="Deal preview" className="h-20 w-28 rounded-lg object-cover" /><button type="button" onClick={() => { setDealImageUrl(""); setDealImageFile(null); setDealImagePreview(""); }} className="text-sm font-semibold text-red-800 hover:underline">Remove picture</button></div>}<input id="deal-picture" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (!file) return; if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) { setError("Choose a PNG, JPG, or WebP picture."); event.currentTarget.value = ""; return; } if (file.size > 5 * 1024 * 1024) { setError("The deal picture must be 5 MB or smaller."); event.currentTarget.value = ""; return; } setError(""); setDealImageFile(file); setDealImagePreview(URL.createObjectURL(file)); }} className="w-full rounded-xl border border-[#596333]/20 bg-[#F7F3E8] px-3 py-3 text-sm text-[#6A695A] file:mr-3 file:rounded-lg file:border-0 file:bg-[#596333] file:px-3 file:py-2 file:text-white" /><p className="mt-2 text-xs text-[#6A695A]">PNG, JPG, or WebP up to 5 MB.</p></div>

            <div className="flex gap-3"><button type="button" onClick={() => setShowDealForm(false)} disabled={saving} className="flex-1 rounded-xl bg-[#F1EBDD] py-3 text-sm font-semibold text-[#514F42]">Cancel</button><button type="submit" disabled={saving || items.length === 0} className="flex-1 rounded-xl bg-[#9f1d48] py-3 text-sm font-bold text-white disabled:opacity-50">{saving ? "Saving…" : editingDealId === null ? "Save Deal" : "Save Changes"}</button></div>
          </form>
        </div>}
      </div>
    </main>
  );
}
