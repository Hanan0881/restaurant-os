"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { createClient } from "../../lib/supabase-browser";
import PageHeading from "../../components/page-heading";

type MenuItem = {
  id: number;
  name: string;
  price: number;
  price_medium: number | null;
  price_large: number | null;
  price_xl: number | null;
};

type InventoryItem = {
  id: number;
  item_name: string;
  unit: string;
  quantity: number;
};

type RecipeRow = {
  id: number;
  menu_item_id: number;
  inventory_item_id: number;
  variant_size: string;
  quantity: number;
};

type RecipeVariant = { label: string; value: string };

const supabase = createClient();

function variantsFor(item: MenuItem | undefined): RecipeVariant[] {
  if (!item) return [{ label: "Standard portion", value: "" }];
  const hasSizePrices = [item.price_medium, item.price_large, item.price_xl]
    .some((price) => price != null && price > 0);
  if (!hasSizePrices) return [{ label: "Standard portion", value: "" }];

  return [
    ...(item.price > 0 ? [{ label: "Small", value: "Small" }] : []),
    ...(item.price_medium != null && item.price_medium > 0 ? [{ label: "Medium", value: "Medium" }] : []),
    ...(item.price_large != null && item.price_large > 0 ? [{ label: "Large", value: "Large" }] : []),
    ...(item.price_xl != null && item.price_xl > 0 ? [{ label: "XL", value: "XL" }] : []),
  ];
}

export default function RecipesClient() {
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [recipes, setRecipes] = useState<RecipeRow[]>([]);
  const [menuItemId, setMenuItemId] = useState("");
  const [ingredientId, setIngredientId] = useState("");
  const [variant, setVariant] = useState("");
  const [quantity, setQuantity] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sourceOrderNumber, setSourceOrderNumber] = useState("");

  const currentMenuItem = menuItems.find((item) => String(item.id) === menuItemId);
  const variants = useMemo(() => variantsFor(currentMenuItem), [currentMenuItem]);

  const loadRecipes = useCallback(async (selectedMenuId: string) => {
    if (!selectedMenuId) {
      setRecipes([]);
      return;
    }
    const { data, error: queryError } = await supabase
      .from("recipe_items")
      .select("id, menu_item_id, inventory_item_id, variant_size, quantity")
      .eq("menu_item_id", Number(selectedMenuId))
      .order("variant_size")
      .order("id");

    if (queryError) {
      setError(`Could not load this recipe: ${queryError.message}`);
      return;
    }
    setRecipes((data || []).map((row) => ({
      ...row,
      quantity: Number(row.quantity),
      variant_size: row.variant_size || "",
    })) as RecipeRow[]);
  }, []);

  useEffect(() => {
    async function loadLists() {
      setLoading(true);
      setError("");
      const [menuResult, inventoryResult] = await Promise.all([
        supabase
          .from("menu_items")
          .select("id, name, price, price_medium, price_large, price_xl")
          .order("name"),
        supabase
          .from("inventory")
          .select("id, item_name, unit, quantity")
          .order("item_name"),
      ]);

      if (menuResult.error) setError(`Could not load menu items: ${menuResult.error.message}`);
      if (inventoryResult.error) setError(`Could not load inventory items: ${inventoryResult.error.message}`);

      const menus = (menuResult.data || []).map((item) => ({
        ...item,
        price: Number(item.price || 0),
        price_medium: item.price_medium == null ? null : Number(item.price_medium),
        price_large: item.price_large == null ? null : Number(item.price_large),
        price_xl: item.price_xl == null ? null : Number(item.price_xl),
      })) as MenuItem[];
      const stock = (inventoryResult.data || []).map((item) => ({
        ...item,
        quantity: Number(item.quantity || 0),
      })) as InventoryItem[];

      const params = new URLSearchParams(window.location.search);
      const requestedMenuItemId = params.get("menuItemId");
      const requestedOrderNumber = params.get("orderNumber") || "";

      setMenuItems(menus);
      setInventoryItems(stock);
      setMenuItemId((current) => current || (
        requestedMenuItemId && menus.some((item) => String(item.id) === requestedMenuItemId)
          ? requestedMenuItemId
          : String(menus[0]?.id ?? "")
      ));
      setSourceOrderNumber(requestedOrderNumber);
      setIngredientId((current) => current || String(stock[0]?.id ?? ""));
      setLoading(false);
    }

    void (async () => {
      await loadLists();
    })();
  }, []);

  useEffect(() => {
    void (async () => {
      setEditingId(null);
      setQuantity("");
      setVariant(new URLSearchParams(window.location.search).get("variant") || "");
      await loadRecipes(menuItemId);
    })();
  }, [menuItemId, loadRecipes]);

  useEffect(() => {
    void (async () => {
      if (!variants.some((item) => item.value === variant)) {
        setVariant(variants[0]?.value ?? "");
      }
    })();
  }, [variant, variants]);

  function resetForm() {
    setEditingId(null);
    setQuantity("");
    setError("");
  }

  function startEditing(recipe: RecipeRow) {
    setEditingId(recipe.id);
    setIngredientId(String(recipe.inventory_item_id));
    setVariant(recipe.variant_size);
    setQuantity(String(recipe.quantity));
    setError("");
    setNotice("");
  }

  async function saveRecipe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    const parsedQuantity = Number(quantity);
    if (!menuItemId || !ingredientId || !Number.isFinite(parsedQuantity) || parsedQuantity <= 0) {
      setError("Choose a menu item and ingredient, then enter an amount greater than zero.");
      return;
    }

    setSaving(true);
    const values = {
      menu_item_id: Number(menuItemId),
      inventory_item_id: Number(ingredientId),
      variant_size: variant,
      quantity: parsedQuantity,
    };

    const result = editingId == null
      ? await supabase.from("recipe_items").insert(values)
      : await supabase.from("recipe_items").update(values).eq("id", editingId);

    if (result.error) {
      setError(result.error.code === "23505"
        ? "This ingredient is already listed for this portion size. Edit its existing amount instead."
        : `Could not save the ingredient: ${result.error.message}`);
      setSaving(false);
      return;
    }

    setNotice(editingId == null ? "Ingredient added to this recipe." : "Recipe amount updated.");
    resetForm();
    await loadRecipes(menuItemId);
    setSaving(false);
  }

  async function deleteRecipe(recipe: RecipeRow) {
    const ingredient = inventoryItems.find((item) => item.id === recipe.inventory_item_id);
    if (!window.confirm(`Remove ${ingredient?.item_name || "this ingredient"} from this recipe?`)) return;

    setError("");
    setNotice("");
    const { error: deleteError } = await supabase.from("recipe_items").delete().eq("id", recipe.id);
    if (deleteError) {
      setError(`Could not remove this ingredient: ${deleteError.message}`);
      return;
    }
    if (editingId === recipe.id) resetForm();
    setNotice("Ingredient removed from this recipe.");
    await loadRecipes(menuItemId);
  }

  const selectedIngredient = inventoryItems.find((item) => String(item.id) === ingredientId);

  return (
    <main className="min-h-screen bg-[#F7F3E8] p-4 text-[#28291F] sm:p-6 lg:p-8">
      <div className="mx-auto max-w-6xl">
        <PageHeading
          title="Recipe Ingredients"
          subtitle={sourceOrderNumber
            ? `Edit the recipe for an item in order ${sourceOrderNumber}.`
            : "Set, change, or remove the ingredients and amount used for one menu portion."}
          action={sourceOrderNumber ? <Link href="/orders" className="rounded-xl border border-[#6E6B58]/25 bg-[#F7F3E8]/60 px-4 py-3 text-sm font-semibold text-[#6C7541] hover:bg-[#596333]/40">Return to Orders</Link> : <Link href="/recipe-costing" className="rounded-xl bg-[#596333] px-4 py-3 text-sm font-semibold text-white hover:bg-[#748044]">Recipe Costing</Link>}
        />

        <section className="mb-6 rounded-2xl border border-[#596333]/30 bg-[#FCFAF2] p-5 sm:p-6">
          <label htmlFor="menu-item" className="mb-2 block text-sm font-semibold">Choose a menu item</label>
          <select
            id="menu-item"
            value={menuItemId}
            onChange={(event) => { setMenuItemId(event.target.value); setNotice(""); }}
            disabled={loading || menuItems.length === 0}
            className="w-full max-w-xl rounded-xl border border-[#596333]/40 bg-[#F7F3E8] px-4 py-3 text-sm outline-none focus:border-[#99A269]"
          >
            {loading && <option value="">Loading menu items…</option>}
            {!loading && menuItems.length === 0 && <option value="">No menu items found</option>}
            {menuItems.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </section>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6">
          <section className="min-w-0 rounded-2xl border border-[#596333]/30 bg-[#FCFAF2] p-4 sm:p-6">
            <div className="mb-5 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-bold">Ingredients in this recipe</h2>
                <p className="mt-1 text-sm text-[#6E6B58]/65">Amounts are for one portion.</p>
              </div>
              <span className="rounded-full bg-[#F7F3E8] px-3 py-1 text-xs text-[#6E6B58]">{recipes.length} ingredients</span>
            </div>

            {loading ? <p className="py-8 text-sm text-[#6E6B58]/65">Loading recipe…</p>
              : !menuItemId ? <p className="py-8 text-sm text-[#6E6B58]/65">Add a menu item first.</p>
              : recipes.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#596333]/50 px-5 py-10 text-center">
                  <p className="font-semibold">No ingredients added yet</p>
                  <p className="mt-2 text-sm text-[#6E6B58]/65">Use the form to the right to set this dish’s recipe.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {recipes.map((recipe) => {
                    const ingredient = inventoryItems.find((item) => item.id === recipe.inventory_item_id);
                    const portion = variants.find((item) => item.value === recipe.variant_size)?.label
                      || recipe.variant_size || "Standard portion";
                    return (
                      <article key={recipe.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#596333]/25 bg-[#F7F3E8]/70 p-4">
                        <div>
                          <p className="font-semibold">{ingredient?.item_name || "Unknown inventory item"}</p>
                          <p className="mt-1 text-sm text-[#6E6B58]/65">{portion} · {recipe.quantity} {ingredient?.unit || "units"} per portion</p>
                          {ingredient && <p className="mt-1 text-xs text-[#6E6B58]/45">In stock: {ingredient.quantity} {ingredient.unit}</p>}
                        </div>
                        <div className="flex gap-2">
                          <button type="button" onClick={() => startEditing(recipe)} className="rounded-lg border border-[#596333]/40 px-3 py-2 text-xs font-semibold hover:bg-[#596333]/30">Edit amount</button>
                          <button type="button" onClick={() => void deleteRecipe(recipe)} className="rounded-lg border border-red-400/25 px-3 py-2 text-xs font-semibold text-red-300 hover:bg-red-400/10">Remove</button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
          </section>

          <section className="h-fit rounded-2xl border border-[#596333]/30 bg-[#FCFAF2] p-4 sm:p-6 lg:sticky lg:top-6">
            <h2 className="text-xl font-bold">{editingId == null ? "Add an ingredient" : "Edit ingredient amount"}</h2>
            <p className="mb-5 mt-1 text-sm text-[#6E6B58]/65">Enter the amount used for one serving.</p>
            <form onSubmit={saveRecipe} className="space-y-4">
              <div>
                <label htmlFor="recipe-ingredient" className="mb-2 block text-sm font-medium">Ingredient</label>
                <select id="recipe-ingredient" value={ingredientId} onChange={(event) => setIngredientId(event.target.value)} disabled={inventoryItems.length === 0} className="w-full rounded-xl border border-[#596333]/40 bg-[#F7F3E8] px-3 py-3 text-sm outline-none focus:border-[#99A269]">
                  {inventoryItems.length === 0 && <option value="">No inventory items found</option>}
                  {inventoryItems.map((item) => <option key={item.id} value={item.id}>{item.item_name} · {item.quantity} {item.unit} in stock</option>)}
                </select>
              </div>

              <div>
                <label htmlFor="recipe-variant" className="mb-2 block text-sm font-medium">Portion size</label>
                <select id="recipe-variant" value={variant} onChange={(event) => setVariant(event.target.value)} className="w-full rounded-xl border border-[#596333]/40 bg-[#F7F3E8] px-3 py-3 text-sm outline-none focus:border-[#99A269]">
                  {variants.map((item) => <option key={item.value || "standard"} value={item.value}>{item.label}</option>)}
                </select>
              </div>

              <div>
                <label htmlFor="recipe-quantity" className="mb-2 block text-sm font-medium">Amount per portion{selectedIngredient ? ` (${selectedIngredient.unit})` : ""}</label>
                <input id="recipe-quantity" type="number" min="0.001" step="0.001" required value={quantity} onChange={(event) => setQuantity(event.target.value)} placeholder="Example: 0.20" className="w-full rounded-xl border border-[#596333]/40 bg-[#F7F3E8] px-3 py-3 text-sm outline-none placeholder:text-[#6E6B58]/35 focus:border-[#99A269]" />
                <p className="mt-2 text-xs leading-5 text-[#6E6B58]/55">Use the same unit shown in Inventory. Example: enter 0.20 if one portion uses 0.20 kg.</p>
              </div>

              {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-800">{error}</p>}
              {notice && <p role="status" className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-3 text-sm text-emerald-800">{notice}</p>}

              <div className="flex gap-2">
                <button type="submit" disabled={saving || loading || !menuItemId || inventoryItems.length === 0} className="flex-1 rounded-xl bg-[#596333] px-4 py-3 text-sm font-bold hover:bg-[#80894A] disabled:opacity-50">{saving ? "Saving…" : editingId == null ? "Add ingredient" : "Save changes"}</button>
                {editingId != null && <button type="button" onClick={resetForm} className="rounded-xl border border-[#596333]/40 px-4 py-3 text-sm font-semibold">Cancel</button>}
              </div>
            </form>
          </section>
        </div>

        <p className="mt-6 rounded-xl border border-amber-300/15 bg-amber-300/5 p-4 text-sm leading-6 text-amber-100/80">
          This screen saves recipe quantities and variants. Costing and supplier reports are available under Recipe Costing. Stock deduction timing remains controlled by the installed database functions and triggers.
        </p>
      </div>
    </main>
  );
}
