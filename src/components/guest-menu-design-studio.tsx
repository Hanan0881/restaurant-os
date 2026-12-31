"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PageHeading from "@/components/page-heading";
import NextAgeAgencyGuestMenu from "@/components/next-age-agency-guest-menu";
import TortillaGuestMenu, { type TortillaMenuItem } from "@/components/tortilla-guest-menu";
import { createClient } from "@/lib/supabase-browser";
import { BUILT_IN_THEMES, DEFAULT_THEME_ID, type RestaurantTheme } from "@/lib/restaurant-themes";
import { DEFAULT_GUEST_MENU_DESIGN, getGuestMenuLayoutTheme, normalizeGuestMenuDesignConfig, resolveGuestMenuLayoutDesign, setGuestMenuLayoutDesign, type GuestMenuDesignConfig } from "@/lib/guest-menu-design";
import { ANTIGRAVITY_GUEST_MENU_LAYOUT_ID, GUEST_MENU_LAYOUTS, normalizeGuestMenuLayoutId, TORTILLA_GUEST_MENU_LAYOUT_ID, type GuestMenuLayoutId } from "@/lib/guest-menu-layouts";
import { priceAfterDiscount } from "@/lib/menu-pricing";
import { RESTAURANT_OS_BACKGROUND_IMAGE } from "@/lib/restaurant-background";

type Restaurant = { id: string; name: string; slug: string };
type PreviewItem = TortillaMenuItem & { price_medium: number | null; price_large: number | null; price_xl: number | null };
type StudioResponse = {
  restaurants?: Restaurant[];
  selectedRestaurant?: Restaurant;
  assignments?: { guestTheme?: { id: string; name: string; theme?: RestaurantTheme } | null; guestLayout?: { id: string; name: string } | null; guestDesign?: GuestMenuDesignConfig };
  draftGuestLayout?: { layout_id: string; design_config: GuestMenuDesignConfig; updated_at: string } | null;
  guestMenuPreview?: { restaurantName: string; restaurantLogoUrl?: string; items: unknown[]; categories?: string[] };
  error?: string;
};

const defaultTheme = BUILT_IN_THEMES.find((theme) => theme.id === DEFAULT_THEME_ID) || BUILT_IN_THEMES[0];
const fieldClass = "mt-1 min-h-10 w-full min-w-0 rounded-lg border border-[var(--theme-border)] bg-[var(--theme-input-surface)] px-3 py-2 text-sm text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--theme-focus)]";
const labelClass = "block min-w-0 text-xs font-semibold text-[var(--muted)]";

function parsePreviewItems(rows: unknown[]): PreviewItem[] {
  return rows.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const row = value as Record<string, unknown>;
    if (typeof row.id !== "number" || typeof row.name !== "string" || !Number.isFinite(Number(row.price))) return [];
    return [{
      id: row.id, name: row.name, description: typeof row.description === "string" ? row.description : null,
      category: typeof row.category === "string" && row.category ? row.category : "Menu", price: Number(row.price),
      price_medium: row.price_medium == null ? null : Number(row.price_medium), price_large: row.price_large == null ? null : Number(row.price_large), price_xl: row.price_xl == null ? null : Number(row.price_xl),
      discount_percentage: Number(row.discount_percentage || 0), image_url: typeof row.image_url === "string" ? row.image_url : null, is_available: row.is_available !== false,
      deal_id: typeof row.deal_id === "number" ? row.deal_id : undefined, deal_price: typeof row.deal_price === "number" ? row.deal_price : undefined,
      modifier_groups: Array.isArray(row.modifier_groups) ? row.modifier_groups.flatMap((groupValue) => {
        if (!groupValue || typeof groupValue !== "object") return [];
        const group = groupValue as Record<string, unknown>;
        if (typeof group.id !== "number" || typeof group.name !== "string") return [];
        const options = Array.isArray(group.options) ? group.options.flatMap((optionValue) => {
          if (!optionValue || typeof optionValue !== "object") return [];
          const option = optionValue as Record<string, unknown>;
          return typeof option.id === "number" && typeof option.name === "string" ? [{ id: option.id, name: option.name, price_delta: Number(option.price_delta || 0) }] : [];
        }) : [];
        return [{ id: group.id, name: group.name, selection_mode: group.selection_mode === "multiple" ? "multiple" as const : "single" as const, required: group.required === true, options }];
      }) : [],
    }];
  });
}

async function containsTransparency(file: File): Promise<boolean> {
  if (file.type === "image/jpeg") return false;
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 768 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return false;
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let index = 3; index < pixels.length; index += 4) if (pixels[index] < 245) return true;
      return false;
    } finally { bitmap.close(); }
  } catch { return false; }
}

export default function GuestMenuDesignStudio() {
  const supabase = useMemo(() => createClient(), []);
  const requestId = useRef(0);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [restaurantId, setRestaurantId] = useState("");
  const [layoutId, setLayoutId] = useState<GuestMenuLayoutId>(TORTILLA_GUEST_MENU_LAYOUT_ID);
  const [publishedLayoutId, setPublishedLayoutId] = useState<GuestMenuLayoutId>(TORTILLA_GUEST_MENU_LAYOUT_ID);
  const [restaurantName, setRestaurantName] = useState("");
  const [menuName, setMenuName] = useState("");
  const [menuLogoUrl, setMenuLogoUrl] = useState("");
  const [items, setItems] = useState<PreviewItem[]>([]);
  const [menuCategories, setMenuCategories] = useState<string[]>([]);
  const [theme, setTheme] = useState<RestaurantTheme>(defaultTheme);
  const [hasAssignedTheme, setHasAssignedTheme] = useState(false);
  const [draft, setDraft] = useState<GuestMenuDesignConfig>(DEFAULT_GUEST_MENU_DESIGN);
  const [published, setPublished] = useState<GuestMenuDesignConfig>(DEFAULT_GUEST_MENU_DESIGN);
  const [savedDraft, setSavedDraft] = useState<GuestMenuDesignConfig | null>(null);
  const [savedDraftLayoutId, setSavedDraftLayoutId] = useState<GuestMenuLayoutId | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [previewDraft, setPreviewDraft] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [uploading, setUploading] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [search, setSearch] = useState("");
  const [previewAdds, setPreviewAdds] = useState(0);
  const [previewQuantities, setPreviewQuantities] = useState<Record<number, number>>({});
  const [previewItem, setPreviewItem] = useState<PreviewItem | null>(null);

  const getToken = useCallback(async () => {
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !data.session?.access_token) throw new Error("Your Super Admin session has expired. Sign in again.");
    return data.session.access_token;
  }, [supabase]);

  const load = useCallback(async (selectedId?: string) => {
    const current = ++requestId.current;
    setLoading(true); setError(""); setNotice(""); setConfirmPublish(false); setPreviewDraft(true);
    try {
      const token = await getToken();
      const query = selectedId ? `?restaurantId=${encodeURIComponent(selectedId)}&includeDraft=1&includePreview=1` : "";
      const response = await fetch(`/api/super-admin/design-management${query}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      const data = await response.json() as StudioResponse;
      if (!response.ok) throw new Error(data.error || "Could not load the Guest Menu design.");
      if (current !== requestId.current) return;
      setRestaurants(data.restaurants || []);
      if (!selectedId) return;
      const selected = data.selectedRestaurant || data.restaurants?.find((entry) => entry.id === selectedId);
      const live = normalizeGuestMenuDesignConfig(data.assignments?.guestDesign);
      const saved = data.draftGuestLayout ? normalizeGuestMenuDesignConfig(data.draftGuestLayout.design_config) : null;
      const assignedLayout = normalizeGuestMenuLayoutId(data.assignments?.guestLayout?.id);
      const initialLayout = normalizeGuestMenuLayoutId(data.draftGuestLayout?.layout_id || assignedLayout);
      setRestaurantName(selected?.name || "Selected restaurant");
      setMenuName(data.guestMenuPreview?.restaurantName || selected?.name || "Restaurant");
      setMenuLogoUrl(data.guestMenuPreview?.restaurantLogoUrl || "");
      setItems(parsePreviewItems(data.guestMenuPreview?.items || []));
      setMenuCategories(data.guestMenuPreview?.categories || []);
      setTheme(data.assignments?.guestTheme?.theme || defaultTheme);
      setHasAssignedTheme(Boolean(data.assignments?.guestTheme?.theme));
      setPublishedLayoutId(assignedLayout);
      setLayoutId(initialLayout);
      setPublished(live); setDraft(saved || live); setSavedDraft(saved); setSavedDraftLayoutId(data.draftGuestLayout ? normalizeGuestMenuLayoutId(data.draftGuestLayout.layout_id) : null);
    } catch (cause) {
      if (current === requestId.current) setError(cause instanceof Error ? cause.message : "Could not load the studio data.");
    } finally { if (current === requestId.current) setLoading(false); }
  }, [getToken]);

  useEffect(() => { const timer = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(timer); }, [load]);

  const selectRestaurant = (id: string) => {
    setRestaurantId(id); setRestaurantName(""); setItems([]); setMenuLogoUrl(""); setSavedDraft(null); setSavedDraftLayoutId(null); setPreviewItem(null); setPreviewAdds(0); setPreviewQuantities({});
    if (id) void load(id); else { setLoading(false); setError(""); setNotice(""); }
  };
  const editableDesign = resolveGuestMenuLayoutDesign(draft, layoutId);
  const selectedLayoutName = GUEST_MENU_LAYOUTS.find((layout) => layout.id === layoutId)?.name || "Guest Menu";
  const update = (patch: Partial<GuestMenuDesignConfig>) => {
    setDraft((current) => {
      const surface = resolveGuestMenuLayoutDesign(current, layoutId);
      const { layoutOverrides: ignoredOverrides, layoutThemes, ...surfacePatch } = patch;
      void ignoredOverrides;
      const next = setGuestMenuLayoutDesign(current, layoutId, { ...surface, ...surfacePatch });
      return layoutThemes ? { ...next, layoutThemes: { ...next.layoutThemes, ...layoutThemes } } : next;
    });
    setPreviewDraft(true);
  };
  const updateBrand = (patch: Partial<GuestMenuDesignConfig["brand"]>) => update({ brand: { ...editableDesign.brand, ...patch } });
  const updateAppearance = (patch: Partial<GuestMenuDesignConfig["appearance"]>) => update({ appearance: { ...editableDesign.appearance, ...patch } });
  const updateColors = (patch: Partial<GuestMenuDesignConfig["colors"]>) => update({ colors: { ...editableDesign.colors, ...patch } });
  const updateProductOverride = (item: PreviewItem, patch: Partial<NonNullable<GuestMenuDesignConfig["productOverrides"][string]>>) => {
    const id = String(item.id); const next = { ...editableDesign.productOverrides[id], ...patch };
    if (next.name === item.name) delete next.name;
    if (next.description === (item.description || "")) delete next.description;
    const productOverrides = { ...editableDesign.productOverrides };
    if (Object.keys(next).length) productOverrides[id] = next; else delete productOverrides[id];
    update({ productOverrides });
  };
  const uploadImage = async (file: File, label: string) => {
    if (!restaurantId) throw new Error("Select a restaurant first.");
    if (file.size < 1 || file.size > 4 * 1024 * 1024) throw new Error("Choose an image under 4 MB.");
    setUploading(label); setUploadError("");
    try {
      const form = new FormData(); form.set("restaurantId", restaurantId); form.set("original", file);
      form.set("displayMode", await containsTransparency(file) ? "cutout" : "photo");
      const response = await fetch("/api/super-admin/design-assets", { method: "POST", headers: { Authorization: `Bearer ${await getToken()}` }, body: form });
      const responseText = await response.text();
      let result: { originalPath?: string; displayPath?: string; displayUrl?: string; error?: string };
      try { result = JSON.parse(responseText) as typeof result; }
      catch {
        if (response.status === 413) throw new Error("The image upload exceeds the server request limit. Choose an image under 4 MB.");
        throw new Error(`The upload endpoint returned an unreadable response (HTTP ${response.status}). Try again with a PNG, JPG, or WebP image.`);
      }
      if (!response.ok || !result.originalPath || !result.displayPath || !result.displayUrl) throw new Error(result.error || "Could not upload the image.");
      return { originalPath: result.originalPath, displayPath: result.displayPath, imageUrl: result.displayUrl };
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not upload the image.";
      setUploadError(message); throw cause;
    } finally { setUploading(""); }
  };

  const dirty = JSON.stringify(draft) !== JSON.stringify(savedDraft || published) || layoutId !== (savedDraftLayoutId || publishedLayoutId);
  const liveDiffers = JSON.stringify(draft) !== JSON.stringify(published) || layoutId !== publishedLayoutId;
  async function saveDraft() {
    if (!restaurantId) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const token = await getToken();
      const response = await fetch("/api/super-admin/design-management", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ kind: "guest-menu-draft", operation: "save", restaurantId, layoutId, designConfig: draft }) });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save this draft.");
      setSavedDraft(draft); setSavedDraftLayoutId(layoutId); setNotice(`Draft saved for ${restaurantName}. The published menu is unchanged.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save the draft."); }
    finally { setSaving(false); }
  }
  async function publish() {
    if (!restaurantId || !restaurantName) return;
    setPublishing(true); setError(""); setNotice("");
    try {
      const token = await getToken();
      const response = await fetch("/api/super-admin/design-management", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ kind: "guest-menu", restaurantId, layoutId, designConfig: draft }) });
      const data = await response.json() as { error?: string; draftCleared?: boolean };
      if (!response.ok) throw new Error(data.error || "Could not publish the menu.");
      const keepsLegacyTheme = layoutId === publishedLayoutId && hasAssignedTheme;
      const nextTheme = draft.layoutThemes[layoutId]
        ? getGuestMenuLayoutTheme(draft, layoutId, defaultTheme)
        : keepsLegacyTheme ? theme : defaultTheme;
      setTheme(nextTheme); setHasAssignedTheme(Boolean(draft.layoutThemes[layoutId]) || keepsLegacyTheme);
      setPublished(draft); setPublishedLayoutId(layoutId); setSavedDraft(null); setSavedDraftLayoutId(null); setConfirmPublish(false); setPreviewDraft(false); setNotice(`${GUEST_MENU_LAYOUTS.find((layout) => layout.id === layoutId)?.name || "Guest Menu"} is now live for ${restaurantName}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not publish the menu."); }
    finally { setPublishing(false); }
  }

  const previewConfig = previewDraft ? draft : published;
  const previewLayoutId = previewDraft ? layoutId : publishedLayoutId;
  const previewDesign = resolveGuestMenuLayoutDesign(previewConfig, previewLayoutId);
  const previewItems = useMemo(() => items.map((item) => {
    const override = previewDesign.productOverrides[String(item.id)];
    return { ...item, guest_menu_source_category: item.guest_menu_source_category || item.category, ...(override?.name !== undefined ? { name: override.name } : {}), ...(override?.description !== undefined ? { description: override.description } : {}), ...(override?.category !== undefined ? { category: override.category } : {}), ...(override?.imageUrl ? { image_url: override.imageUrl } : {}) };
  }).filter((item) => !previewDesign.hiddenProductIds.includes(String(item.id))).sort((a, b) => {
    const order = previewDesign.productOrder;
    const ai = order.indexOf(String(a.id)); const bi = order.indexOf(String(b.id));
    return (ai < 0 ? Number.MAX_SAFE_INTEGER : ai) - (bi < 0 ? Number.MAX_SAFE_INTEGER : bi);
  }), [items, previewDesign]);
  const selectedLayoutTheme = editableDesign.layoutThemes[layoutId]
    ? getGuestMenuLayoutTheme(editableDesign, layoutId, defaultTheme)
    : layoutId === publishedLayoutId && hasAssignedTheme ? theme : defaultTheme;
  const previewTheme = previewDesign.layoutThemes[previewLayoutId]
    ? getGuestMenuLayoutTheme(previewDesign, previewLayoutId, defaultTheme)
    : previewLayoutId === publishedLayoutId && hasAssignedTheme ? theme : defaultTheme;
  const themeOptions = [...new Map([...BUILT_IN_THEMES, theme, selectedLayoutTheme].map((candidate) => [candidate.id, candidate])).values()];

  return <main className="guest-menu-studio min-h-screen px-4 py-4 text-[var(--foreground)] sm:px-6 lg:px-8">
    <div className="guest-menu-studio-shell mx-auto max-w-[1500px]">
      <PageHeading title="Guest Menu Design Studio" subtitle="Manage the Tortilla and Antigravity QR Menu layouts independently for each restaurant." />
      <section className="ros-glass-card mt-5 rounded-2xl border border-[var(--theme-border)] p-4 sm:p-6">
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
          <label className="block text-sm font-semibold" htmlFor="tortilla-restaurant">Select restaurant
            <select id="tortilla-restaurant" value={restaurantId} onChange={(event) => selectRestaurant(event.target.value)} disabled={loading && restaurants.length === 0} className={`${fieldClass} md:max-w-xl`}><option value="">Choose an active restaurant…</option>{restaurants.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select>
          </label>
          {restaurantId && !loading && <div className="grid min-w-0 gap-2 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-nested-surface)] p-3 text-sm sm:grid-cols-2">
            <label className="block min-w-0 text-xs font-semibold text-[var(--muted)]" htmlFor="guest-menu-layout">Edit layout
              <select id="guest-menu-layout" value={layoutId} onChange={(event) => { if (GUEST_MENU_LAYOUTS.some((layout) => layout.id === event.target.value)) { setLayoutId(event.target.value as GuestMenuLayoutId); setPreviewDraft(true); setConfirmPublish(false); } }} className={fieldClass}>{GUEST_MENU_LAYOUTS.map((layout) => <option key={layout.id} value={layout.id}>{layout.name}</option>)}</select>
            </label>
            <div className="min-w-0 text-xs"><p><span className="text-[var(--muted)]">Published layout</span><br/><strong>{GUEST_MENU_LAYOUTS.find((layout) => layout.id === publishedLayoutId)?.name}</strong></p><p className="mt-2"><span className="text-[var(--muted)]">Selected layout theme</span><br/><strong>{selectedLayoutTheme.name}</strong></p></div>
          </div>}
        </div>
        {loading && <p role="status" className="mt-4 text-sm text-[var(--muted)]">Loading restaurant, menu records, and current design…</p>}
        {error && <p role="alert" className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm">{error}</p>}
        {notice && <p role="status" className="mt-4 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-nested-surface)] p-3 text-sm">{notice}</p>}
        {!loading && restaurants.length === 0 && !error && <p className="mt-4 text-sm text-[var(--muted)]">No active restaurants are available.</p>}
      </section>

      {restaurantId && !loading && restaurantName && <div className="guest-menu-studio-panels mt-4 grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="guest-menu-studio-preview ros-glass-card min-w-0 rounded-2xl border border-[var(--theme-border)] p-4 sm:p-5" aria-labelledby="tortilla-preview-title">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 id="tortilla-preview-title" className="text-lg font-bold">Interactive menu preview</h2><p className="mt-1 text-sm text-[var(--muted)]">{restaurantName} · {GUEST_MENU_LAYOUTS.find((layout) => layout.id === previewLayoutId)?.name}</p></div><div className="flex gap-2"><button type="button" aria-pressed={previewDraft} onClick={() => setPreviewDraft(true)} className={`min-h-10 rounded-lg border px-3 text-xs font-bold ${previewDraft ? "border-[var(--theme-focus)] bg-[var(--theme-nav-active-surface)]" : "border-[var(--theme-border)]"}`}>Draft</button><button type="button" aria-pressed={!previewDraft} onClick={() => setPreviewDraft(false)} className={`min-h-10 rounded-lg border px-3 text-xs font-bold ${!previewDraft ? "border-[var(--theme-focus)] bg-[var(--theme-nav-active-surface)]" : "border-[var(--theme-border)]"}`}>Published</button></div></div>
          <p className="mt-3 text-xs text-[var(--muted)]">Preview uses this restaurant’s menu, prices, modifiers, branding, and public images. Adding items here is local only; no table session, order, or staff request is created.</p>
          <div className="guest-menu-studio-preview-frame relative mx-auto mt-4 max-w-[540px] overflow-hidden rounded-[2rem] border-[6px] border-[var(--theme-border)] bg-[var(--theme-panel-surface)] shadow-xl">
            <div className="guest-menu-studio-preview-scroll max-h-[72vh] min-h-[38rem] overflow-y-auto overscroll-contain">
              {previewLayoutId === ANTIGRAVITY_GUEST_MENU_LAYOUT_ID ? (
                <NextAgeAgencyGuestMenu previewMode items={previewItems} design={previewDesign} theme={previewTheme} restaurantName={previewDesign.brand.displayName || menuName || restaurantName} restaurantLogoUrl={menuLogoUrl} tagline={previewDesign.brand.tagline} tableName="Table 01" search={search} onSearchChange={setSearch} onOpenItem={(item) => setPreviewItem(item as PreviewItem)} onQuickAdd={(item) => { setPreviewAdds((count) => count + 1); setPreviewQuantities((current) => ({ ...current, [item.id]: (current[item.id] || 0) + 1 })); }} onQuickRemove={(item) => { setPreviewAdds((count) => Math.max(0, count - 1)); setPreviewQuantities((current) => ({ ...current, [item.id]: Math.max(0, (current[item.id] || 0) - 1) })); }} getCartQuantity={(item) => previewQuantities[item.id] || 0} headerActions={null} helpButton={<button type="button" className="guest-help-button" aria-label="Preview help" onClick={() => setNotice("Help requests are disabled in preview; use a QR table menu to call staff.")}><span>Help</span></button>} />
              ) : (
                <TortillaGuestMenu previewMode items={previewItems} design={previewDesign} theme={previewTheme} restaurantName={previewDesign.brand.displayName || menuName || restaurantName} restaurantLogoUrl={menuLogoUrl} tableName="Table 01" search={search} onSearchChange={setSearch} onSelectCategory={() => undefined} onOpenItem={(item) => setPreviewItem(item as PreviewItem)} onQuickAdd={(item) => { setPreviewAdds((count) => count + 1); setPreviewQuantities((current) => ({ ...current, [item.id]: (current[item.id] || 0) + 1 })); }} headerActions={null} helpButton={<button type="button" className="guest-help-button" aria-label="Preview help" onClick={() => setNotice("Help requests are disabled in preview; use a QR table menu to call staff.")}><span>Help</span></button>} />
              )}
            </div>
            <button type="button" className={`guest-menu-studio-preview-cart floating-guest-cart${previewAdds > 0 ? " has-items" : ""}`} aria-label={`Preview cart, ${previewAdds} items`} onClick={() => setNotice("Preview cart only — no order or table session is created.")}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 4h2l2.1 10.2a2 2 0 0 0 2 1.6h7.8a2 2 0 0 0 1.9-1.5L20 8H6"/><circle cx="9.5" cy="19" r="1.2"/><circle cx="17" cy="19" r="1.2"/></svg><span className="floating-guest-cart-count">{previewAdds}</span>
            </button>
            {previewItem && <div role="dialog" aria-modal="true" aria-label={`${previewItem.name} preview`} className="absolute inset-0 z-[120] grid place-items-center overflow-y-auto bg-black/50 p-3"><section className="my-auto max-h-full w-full max-w-sm overflow-y-auto rounded-3xl bg-[var(--theme-card-surface)] p-5 text-[var(--foreground)] shadow-2xl"><div className="flex items-center justify-between gap-3"><h3 className="break-words text-lg font-bold">{previewItem.name}</h3><button type="button" className="min-h-10 min-w-10 shrink-0 rounded-full border" onClick={() => setPreviewItem(null)} aria-label="Close item preview">×</button></div><p className="mt-2 text-sm text-[var(--muted)]">{previewItem.description}</p><p className="mt-3 font-bold">{money(priceAfterDiscount(Number(previewItem.price), previewItem.discount_percentage))}</p>{previewItem.modifier_groups?.map((group) => <p key={group.id} className="mt-2 text-xs text-[var(--muted)]">{group.name}: {group.options.map((option) => option.name).join(", ")}</p>)}</section></div>}
          </div>
        </section>

        <section className="guest-menu-studio-customize ros-glass-card min-w-0 rounded-2xl border border-[var(--theme-border)] p-4 sm:p-5" aria-labelledby="tortilla-customize-title">
          <div className="min-w-0">
            <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 id="tortilla-customize-title" className="text-lg font-bold">Design customization · {selectedLayoutName}</h2><p className="mt-1 text-sm text-[var(--muted)]">Editing only this layout’s settings for {restaurantName}. Changes stay in this restaurant’s draft until you publish.</p></div><div className="flex flex-wrap gap-2"><button type="button" disabled={saving || !dirty} onClick={() => void saveDraft()} className="min-h-10 rounded-lg border border-[var(--theme-border)] px-3 text-sm font-semibold disabled:opacity-50">{saving ? "Saving…" : savedDraft && !dirty ? "Draft saved" : "Save Draft"}</button><button type="button" disabled={publishing || !liveDiffers} onClick={() => setConfirmPublish(true)} className="min-h-10 rounded-lg px-3 text-sm font-bold disabled:opacity-50" style={{ background: "var(--theme-button)", color: "var(--theme-button-text)" }}>Publish design</button></div></div>
            {confirmPublish && <div role="region" aria-labelledby="tortilla-publish-title" className="mt-4 w-full min-w-0 max-w-full overflow-hidden rounded-xl border-2 border-[var(--theme-focus)] bg-[var(--theme-nested-surface)] p-4"><h3 id="tortilla-publish-title" className="break-words font-bold">Confirm published menu</h3><p className="mt-2 break-words text-sm">Publish the {GUEST_MENU_LAYOUTS.find((layout) => layout.id === layoutId)?.name} layout to <strong>{restaurantName}</strong>?</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={publishing} onClick={() => void publish()} className="min-h-10 min-w-0 max-w-full whitespace-normal break-words rounded-lg px-3 text-sm font-bold" style={{ background: "var(--theme-button)", color: "var(--theme-button-text)" }}>{publishing ? "Publishing…" : `Publish to ${restaurantName}`}</button><button type="button" disabled={publishing} onClick={() => setConfirmPublish(false)} className="min-h-10 rounded-lg border border-[var(--theme-border)] px-3 text-sm">Cancel</button></div></div>}
          </div>
          <div className="guest-menu-studio-settings mt-4">
          <div className="space-y-3">
            <BrandingEditor design={editableDesign} theme={selectedLayoutTheme} updateBrand={updateBrand} updateColors={updateColors} updateDesign={update} uploadImage={uploadImage} uploading={uploading} items={items} />
            <BannerEditor design={editableDesign} layoutName={selectedLayoutName} update={update} uploadImage={uploadImage} uploading={uploading} categories={items.filter((item) => !item.deal_id).map((item) => item.category).filter((value, index, all) => Boolean(value) && all.indexOf(value) === index)} />
            <CategoryEditor design={editableDesign} update={update} hasDeals={items.some((item) => item.deal_id)} categories={[...menuCategories, ...items.filter((item) => !item.deal_id).map((item) => item.category)].filter((value, index, all) => Boolean(value) && all.indexOf(value) === index)} uploadImage={uploadImage} uploading={uploading} />
            <ProductEditor design={editableDesign} items={items.filter((item) => !item.deal_id)} updateProductOverride={updateProductOverride} update={update} uploadImage={uploadImage} uploading={uploading} />
            <VisualEditor design={editableDesign} layoutId={layoutId} updateColors={updateColors} updateAppearance={updateAppearance} theme={selectedLayoutTheme} themeOptions={themeOptions} update={update} />
          </div>
          {uploadError && <p role="alert" className="mt-3 text-sm text-red-700">{uploadError}</p>}
          <p className="mt-4 text-xs text-[var(--muted)]">Displayed product prices, sizes, availability, modifiers and checkout calculations remain tied to Restaurant OS menu records. This studio never creates menu records.</p>
          </div>
        </section>
      </div>}
    </div>
  </main>;
}

function BrandingEditor({ design, theme, updateBrand, updateColors, updateDesign, uploadImage, uploading, items }: {
  design: GuestMenuDesignConfig; theme: RestaurantTheme;
  updateBrand: (patch: Partial<GuestMenuDesignConfig["brand"]>) => void; updateColors: (patch: Partial<GuestMenuDesignConfig["colors"]>) => void;
  updateDesign: (patch: Partial<GuestMenuDesignConfig>) => void; uploadImage: (file: File, label: string) => Promise<{ originalPath: string; displayPath: string; imageUrl: string }>;
  uploading: string; items: PreviewItem[];
}) {
  const chooseLogo = async (file: File | null) => { if (!file) return; const asset = await uploadImage(file, "logo"); updateBrand({ logoUrl: asset.imageUrl, originalPath: asset.originalPath, displayPath: asset.displayPath }); };
  const updateHeaderBackground = (patch: Partial<GuestMenuDesignConfig["brand"]["headerBackground"]>) => updateBrand({ headerBackground: { ...design.brand.headerBackground, ...patch } });
  const chooseHeaderBackground = async (file: File | null) => {
    if (!file) return;
    const asset = await uploadImage(file, "header-background");
    updateHeaderBackground({ imageUrl: asset.imageUrl, originalPath: asset.originalPath, displayPath: asset.displayPath });
  };
  const chooseMenuBackground = async (file: File | null) => {
    if (!file) return;
    const asset = await uploadImage(file, "menu-page-background");
    updateDesign({ pageBackground: { imageUrl: asset.imageUrl, originalPath: asset.originalPath, displayPath: asset.displayPath } });
  };
  return <details open className="rounded-xl border border-[var(--theme-border)] p-4"><summary className="cursor-pointer font-bold">Restaurant branding &amp; header</summary><div className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2">
    <fieldset className="grid min-w-0 gap-3 rounded-lg border border-[var(--theme-border)] p-3 sm:col-span-2 sm:grid-cols-2"><legend className="px-1 text-xs font-bold">Menu Page Background</legend>
      <p className="text-xs text-[var(--muted)] sm:col-span-2">This background sits behind the full public menu. With no custom image, it uses the Restaurant OS shared background.</p>
      <label className={labelClass}>{design.pageBackground.imageUrl ? "Replace background image" : "Upload background image"}<input className={fieldClass} type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading === "menu-page-background"} onChange={(event) => { const file = event.currentTarget.files?.[0] || null; event.currentTarget.value = ""; if (file) void chooseMenuBackground(file).catch(() => undefined); }} /></label>
      <div className="flex min-w-0 items-center gap-3"><span className="relative h-20 min-w-0 flex-1 overflow-hidden rounded-lg border border-[var(--theme-border)]"><Image src={design.pageBackground.imageUrl || RESTAURANT_OS_BACKGROUND_IMAGE} alt={design.pageBackground.imageUrl ? "Custom menu page background preview" : "Restaurant OS default menu page background preview"} fill unoptimized sizes="(max-width: 640px) 70vw, 360px" className="object-cover" /></span>{design.pageBackground.imageUrl ? <button type="button" className="min-h-10 shrink-0 rounded-lg border border-[var(--theme-border)] px-3 text-xs font-semibold" onClick={() => updateDesign({ pageBackground: { imageUrl: "" } })}>Restore default</button> : <span className="text-xs font-semibold">Restaurant OS default</span>}</div>
    </fieldset>
    <label className={labelClass}>Logo upload<input className={fieldClass} type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading === "logo"} onChange={(event) => { const file = event.currentTarget.files?.[0] || null; event.currentTarget.value = ""; if (file) void chooseLogo(file).catch(() => undefined); }} /></label>
    <label className={labelClass}>Logo width · {design.brand.logoWidth}px<input className={fieldClass} type="range" min={48} max={180} value={design.brand.logoWidth} onChange={(event) => updateBrand({ logoWidth: Number(event.target.value) })} /></label>
    <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={design.brand.logoVisible} onChange={(event) => updateBrand({ logoVisible: event.target.checked })} />Show restaurant logo</label>
    <label className={labelClass}>Restaurant display name<input className={fieldClass} value={design.brand.displayName} placeholder="Use restaurant’s saved name" onChange={(event) => updateBrand({ displayName: event.target.value })} /></label>
    <label className={labelClass}>Tagline<input className={fieldClass} value={design.brand.tagline} onChange={(event) => updateBrand({ tagline: event.target.value })} /></label>
    <label className={`${labelClass} sm:col-span-2`}>Main heading<textarea className={fieldClass} rows={2} value={design.brand.heroHeading} onChange={(event) => updateBrand({ heroHeading: event.target.value })} /></label>
    <label className={`${labelClass} sm:col-span-2`}>Heading subtitle<textarea className={fieldClass} rows={2} value={design.brand.heroDescription} onChange={(event) => updateBrand({ heroDescription: event.target.value })} /></label>
    <label className={labelClass}>Logo alignment<select className={fieldClass} value={design.brand.logoAlignment} onChange={(event) => updateBrand({ logoAlignment: event.target.value as GuestMenuDesignConfig["brand"]["logoAlignment"] })}><option value="left">Left</option><option value="center">Center</option></select></label>
    {design.brand.logoUrl && <div className="flex items-center gap-3 sm:col-span-2"><span className="relative h-12 w-24 shrink-0 overflow-hidden rounded-lg border border-[var(--theme-border)] bg-white"><Image src={design.brand.logoUrl} alt="Restaurant logo preview" fill unoptimized sizes="96px" className="object-contain" /></span><button type="button" className="min-h-10 rounded-lg border border-[var(--theme-border)] px-3 text-xs" onClick={() => updateBrand({ logoVisible: !design.brand.logoVisible })}>{design.brand.logoVisible ? "Hide logo" : "Show logo"}</button></div>}
    <fieldset className="grid min-w-0 gap-3 rounded-xl border border-[var(--theme-border)] p-3 sm:col-span-2 sm:grid-cols-2">
      <legend className="px-1 text-xs font-bold">Header Background Image</legend>
      <label className={`${labelClass} sm:col-span-2`}>Upload header background image<input className={fieldClass} type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading === "header-background"} onChange={(event) => { const file = event.currentTarget.files?.[0] || null; event.currentTarget.value = ""; if (file) void chooseHeaderBackground(file).catch(() => undefined); }} /></label>
      {design.brand.headerBackground.imageUrl && <div className="flex min-w-0 items-center gap-3 sm:col-span-2"><span className="relative h-24 min-w-0 flex-1 overflow-hidden rounded-lg border border-[var(--theme-border)]"><Image src={design.brand.headerBackground.imageUrl} alt="Header background image preview" fill unoptimized sizes="(max-width: 640px) 80vw, 480px" className="object-cover" style={{ objectPosition: `${design.brand.headerBackground.alignment} ${design.brand.headerBackground.position}` }} /></span><button type="button" className="min-h-10 shrink-0 rounded-lg border border-[var(--theme-border)] px-3 text-xs font-semibold" onClick={() => updateHeaderBackground({ imageUrl: "", originalPath: undefined, displayPath: undefined })}>Remove image</button></div>}
      <label className={labelClass}>Image sizing<select className={fieldClass} value={design.brand.headerBackground.size} onChange={(event) => updateHeaderBackground({ size: event.target.value as GuestMenuDesignConfig["brand"]["headerBackground"]["size"] })}><option value="cover">Cover header</option><option value="contain">Contain image</option></select></label>
      <label className={labelClass}>Image position<select className={fieldClass} value={design.brand.headerBackground.position} onChange={(event) => updateHeaderBackground({ position: event.target.value as GuestMenuDesignConfig["brand"]["headerBackground"]["position"] })}><option value="center">Center</option><option value="top">Top</option><option value="bottom">Bottom</option></select></label>
      <label className={labelClass}>Image alignment<select className={fieldClass} value={design.brand.headerBackground.alignment} onChange={(event) => updateHeaderBackground({ alignment: event.target.value as GuestMenuDesignConfig["brand"]["headerBackground"]["alignment"] })}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>
      <label className={labelClass}>Overlay style<select className={fieldClass} value={design.brand.headerBackground.overlayMode} onChange={(event) => { const overlayMode = event.target.value as GuestMenuDesignConfig["brand"]["headerBackground"]["overlayMode"]; updateHeaderBackground({ overlayMode, ...(overlayMode === "dark" ? { overlayColor: "#000000", overlayOpacity: 0.35 } : overlayMode === "light" ? { overlayColor: "#ffffff", overlayOpacity: 0.35 } : overlayMode === "none" ? { overlayOpacity: 0 } : {}) }); }}><option value="none">No overlay</option><option value="dark">Dark overlay</option><option value="light">Light overlay</option><option value="custom">Custom overlay</option></select></label>
      {design.brand.headerBackground.overlayMode === "custom" && <label className={labelClass}>Custom overlay colour<input className={fieldClass} type="color" value={design.brand.headerBackground.overlayColor} onChange={(event) => updateHeaderBackground({ overlayColor: event.target.value })} /></label>}
      <label className={`${labelClass} sm:col-span-2`}>Overlay opacity · {Math.round(design.brand.headerBackground.overlayOpacity * 100)}%<input className={fieldClass} type="range" min={0} max={100} value={Math.round(design.brand.headerBackground.overlayOpacity * 100)} disabled={design.brand.headerBackground.overlayMode === "none"} onChange={(event) => updateHeaderBackground({ overlayOpacity: Number(event.target.value) / 100 })} /></label>
    </fieldset>
    <p className="text-xs text-[var(--muted)] sm:col-span-2">Logo artwork remains unchanged. The selected Guest Menu theme applies independently of the internal dashboard theme. {items.length} live menu items are available for mapping.</p>
    <label className={labelClass}>Header background<input className={fieldClass} type="color" value={colorValue(design.colors.header, theme.surface)} onChange={(event) => updateColors({ header: event.target.value })} /></label>
    <label className={labelClass}>Page background<input className={fieldClass} type="color" value={colorValue(design.colors.page, theme.background)} onChange={(event) => updateColors({ page: event.target.value })} /></label>
  </div></details>;
}

function BannerEditor({ design, layoutName, update, uploadImage, uploading, categories }: {
  layoutName: string;
  design: GuestMenuDesignConfig; update: (patch: Partial<GuestMenuDesignConfig>) => void;
  uploadImage: BrandingEditorProps["uploadImage"]; uploading: string; categories: string[];
}) {
  const banners = design.banners;
  const change = (index: number, patch: Partial<(typeof banners)[number]>) => update({ banners: banners.map((banner, position) => position === index ? { ...banner, ...patch } : banner) });
  return <details open className="rounded-xl border border-[var(--theme-border)] p-4"><summary className="cursor-pointer font-bold">Optional promotional banners</summary><p className="mt-2 text-xs text-[var(--muted)]">{layoutName === "Antigravity · Next Age Agency" ? "The approved Antigravity menu has no promo carousel by default. Customized, enabled banners appear as optional menu promos." : "These banners control the existing Tortilla QR Menu promotions and remain separate from Antigravity banner settings."}</p><div className="mt-3 space-y-3">
    {banners.map((banner, index) => <fieldset key={banner.id} className="grid min-w-0 gap-3 rounded-lg border border-[var(--theme-border)] p-3 sm:grid-cols-2"><legend className="px-1 text-xs font-bold">Banner {index + 1}</legend>
      <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={banner.enabled} onChange={(event) => change(index, { enabled: event.target.checked })} />Visible when customized</label>
      <div className="flex gap-2"><button type="button" aria-label="Move banner earlier" disabled={index === 0} className="min-h-9 rounded border px-3 disabled:opacity-40" onClick={() => { const reordered = [...banners]; [reordered[index - 1], reordered[index]] = [reordered[index], reordered[index - 1]]; update({ banners: reordered }); }}>↑</button><button type="button" aria-label="Move banner later" disabled={index === banners.length - 1} className="min-h-9 rounded border px-3 disabled:opacity-40" onClick={() => { const reordered = [...banners]; [reordered[index + 1], reordered[index]] = [reordered[index], reordered[index + 1]]; update({ banners: reordered }); }}>↓</button><button type="button" className="min-h-9 rounded border px-3 text-xs text-red-700" onClick={() => { if (window.confirm(`Remove banner “${banner.heading}” from this draft?`)) update({ banners: banners.filter((entry) => entry.id !== banner.id) }); }}>Remove</button></div>
      <label className={labelClass}>Poster image<input className={fieldClass} type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading === banner.id} onChange={(event) => { const file = event.currentTarget.files?.[0] || null; event.currentTarget.value = ""; if (file) void uploadImage(file, banner.id).then((asset) => change(index, { imageUrl: asset.imageUrl, originalPath: asset.originalPath, displayPath: asset.displayPath })).catch(() => undefined); }} /></label>
      <label className={labelClass}>Poster crop<select className={fieldClass} value={banner.imagePosition} onChange={(event) => change(index, { imagePosition: event.target.value })}>{["center", "top", "bottom", "left", "right"].map((position) => <option key={position}>{position}</option>)}</select></label>
      <label className={`${labelClass} sm:col-span-2`}>Heading<textarea className={fieldClass} rows={2} value={banner.heading} onChange={(event) => change(index, { heading: event.target.value })} /></label>
      <label className={`${labelClass} sm:col-span-2`}>Description<textarea className={fieldClass} rows={2} value={banner.description} onChange={(event) => change(index, { description: event.target.value })} /></label>
      <label className={labelClass}>Button text<input className={fieldClass} value={banner.buttonText} onChange={(event) => change(index, { buttonText: event.target.value })} /></label>
      <label className={labelClass}>Button action<select className={fieldClass} value={banner.action} onChange={(event) => change(index, { action: event.target.value as typeof banner.action })}><option value="category">Open category</option><option value="menu">Scroll to menu</option><option value="none">No button</option></select></label>
      {banner.action === "category" && <label className={labelClass}>Target category<select className={fieldClass} value={banner.category} onChange={(event) => change(index, { category: event.target.value })}><option value="">Choose a category…</option>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>}
      <label className={labelClass}>Banner background<input className={fieldClass} value={banner.background} onChange={(event) => change(index, { background: event.target.value })} placeholder="#bd4b22 or linear-gradient(...)" /></label>
      <label className={labelClass}>Text colour<input className={fieldClass} type="color" value={colorValue(banner.textColor, "#ffffff")} onChange={(event) => change(index, { textColor: event.target.value })} /></label>
      <label className={`${labelClass} sm:col-span-2`}>Banner height · {banner.height}px<input className={fieldClass} type="range" min={100} max={360} value={banner.height} onChange={(event) => change(index, { height: Number(event.target.value) })} /></label>
    </fieldset>)}
    <button type="button" disabled={banners.length >= 8} className="min-h-10 rounded-lg border border-[var(--theme-border)] px-3 text-sm font-semibold disabled:opacity-50" onClick={() => update({ banners: [...banners, { id: crypto.randomUUID(), enabled: true, heading: "New promotion", description: "Add a short message for your guests.", buttonText: "See Menu", action: "menu", category: "", imageUrl: "/guest-menu/tortilla/assets/hero-burrito.jpg", imagePosition: "center", background: "#bd4b22", textColor: "#ffffff", height: 180 }] })}>Add banner</button>
  </div></details>;
}

function CategoryEditor({ design, update, categories, uploadImage, uploading, hasDeals }: { hasDeals?: boolean;
  design: GuestMenuDesignConfig; update: (patch: Partial<GuestMenuDesignConfig>) => void; categories: string[];
  uploadImage: BrandingEditorProps["uploadImage"]; uploading: string;
}) {
  const savedMappings = design.categories.mappings;
  const mappedSources = new Set(savedMappings.flatMap((mapping) => mapping.sourceCategories.map((name) => name.toLocaleLowerCase())));
  const dealsDefault = hasDeals && !savedMappings.some((mapping) => mapping.id === "deals") ? [{ id: "deals", name: "Deals", icon: "★", imageUrl: "", sourceCategories: [] as string[], enabled: true }] : []; const mappings: typeof savedMappings = [...savedMappings, ...dealsDefault, ...categories.filter((name) => !mappedSources.has(name.toLocaleLowerCase())).map((name) => ({
    id: `source-${encodeURIComponent(name).replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 54)}`,
    name, icon: "🌮", imageUrl: "", sourceCategories: [name], enabled: !design.categories.hidden.some((hidden) => hidden.toLocaleLowerCase() === name.toLocaleLowerCase()),
  }))];
  const latest = useRef({ design, mappings, update });
  useEffect(() => { latest.current = { design, mappings, update }; }, [design, mappings, update]);
  const change = (index: number, patch: Partial<(typeof mappings)[number]>) => update({ categories: { ...design.categories, mappings: mappings.map((mapping, position) => position === index ? { ...mapping, ...patch } : mapping) } });
  const uploadCategoryImage = async (id: string, file: File) => {
    try {
      const asset = await uploadImage(file, id);
      const current = latest.current;
      if (!current.mappings.some((mapping) => mapping.id === id)) return;
      current.update({ categories: { ...current.design.categories, mappings: current.mappings.map((mapping) => mapping.id === id ? { ...mapping, ...asset } : mapping) } });
    } catch { /* The upload handler reports the error in the Studio. */ }
  };
  const allCategory = design.categories.all;
  const updateAll = (patch: Partial<typeof allCategory>) => update({ categories: { ...design.categories, all: { ...allCategory, ...patch } } });
  const uploadAll = async (file: File) => {
    try {
      const asset = await uploadImage(file, "all-category");
      const current = latest.current;
      current.update({ categories: { ...current.design.categories, all: { ...current.design.categories.all, ...asset } } });
    } catch { /* The upload handler reports the error. */ }
  };
  return <details className="rounded-xl border border-[var(--theme-border)] p-4"><summary className="cursor-pointer font-bold">Categories &amp; product mapping</summary><p className="mt-2 text-xs text-[var(--muted)]">Categories map to actual Restaurant OS menu categories. Products and their prices remain the saved restaurant records.</p><label className={`${labelClass} mt-3 block max-w-sm`}>Category appearance<select className={fieldClass} value={design.categories.style} onChange={(event) => update({ categories: { ...design.categories, style: event.target.value as GuestMenuDesignConfig["categories"]["style"] } })}><option value="pills">Original category cards</option><option value="tabs">Soft tabs</option><option value="chips">Compact chips</option></select></label><div className="mt-3 space-y-3">
    <fieldset className="grid min-w-0 gap-3 rounded-lg border border-[var(--theme-border)] p-3 sm:grid-cols-2">
      <legend className="px-1 text-xs font-bold">All categories tab</legend>
      <label className={labelClass}>Display name<input className={fieldClass} maxLength={60} value={allCategory.name} onChange={(event) => updateAll({ name: event.target.value })} /></label>
      <label className={labelClass}>Icon or emoji<input className={fieldClass} maxLength={8} value={allCategory.icon} onChange={(event) => updateAll({ icon: event.target.value })} /></label>
      <label className={labelClass}>All category image<input className={fieldClass} type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading === "all-category"} onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void uploadAll(file); }} /></label>
      {allCategory.imageUrl && <div className="flex items-center gap-3"><span className="relative h-16 w-16 overflow-hidden rounded-full"><Image src={allCategory.imageUrl} alt="All category image" fill unoptimized sizes="64px" className="object-cover" /></span><button type="button" className="rounded-lg border px-3 py-2 text-xs" onClick={() => updateAll({ imageUrl: "", originalPath: "", displayPath: "" })}>Remove image</button></div>}
    </fieldset>
    {mappings.map((mapping, index) => <fieldset key={mapping.id} className="grid min-w-0 gap-3 rounded-lg border border-[var(--theme-border)] p-3 sm:grid-cols-2"><legend className="px-1 text-xs font-bold">Category {index + 1}</legend>
      <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={mapping.enabled} onChange={(event) => change(index, { enabled: event.target.checked })} />Visible</label>
      <div className="flex gap-2"><button type="button" aria-label="Move category earlier" disabled={index === 0} className="min-h-9 rounded border px-3 disabled:opacity-40" onClick={() => { const next = [...mappings]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; update({ categories: { ...design.categories, mappings: next, order: next.map((entry) => entry.id) } }); }}>↑</button><button type="button" aria-label="Move category later" disabled={index >= mappings.length - 1} className="min-h-9 rounded border px-3 disabled:opacity-40" onClick={() => { const next = [...mappings]; [next[index + 1], next[index]] = [next[index], next[index + 1]]; update({ categories: { ...design.categories, mappings: next, order: next.map((entry) => entry.id) } }); }}>↓</button><button type="button" className="min-h-9 rounded border px-3 text-xs text-red-700" onClick={() => { if (window.confirm(`Delete the “${mapping.name}” category mapping from this draft?`)) update({ categories: { ...design.categories, mappings: mappings.filter((entry) => entry.id !== mapping.id) } }); }}>Delete</button></div>
      <label className={labelClass}>Display name<input className={fieldClass} value={mapping.name} onChange={(event) => change(index, { name: event.target.value })} /></label>
      <label className={labelClass}>Icon or emoji<input className={fieldClass} maxLength={8} value={mapping.icon} onChange={(event) => change(index, { icon: event.target.value })} /></label>
      <label className={labelClass}>Map to restaurant categories<select multiple className={`${fieldClass} min-h-24`} value={mapping.sourceCategories} onChange={(event) => change(index, { sourceCategories: Array.from(event.currentTarget.selectedOptions, (option) => option.value) })}>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
      <label className={labelClass}>Category image<input className={fieldClass} type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading === mapping.id} onChange={(event) => { const file = event.currentTarget.files?.[0] || null; event.currentTarget.value = ""; if (file) void uploadCategoryImage(mapping.id, file); }} /></label>
      {mapping.imageUrl && <div className="flex items-center gap-3 sm:col-span-2">
        <span className="relative h-16 w-16 overflow-hidden rounded-full border border-[var(--theme-border)]">
          <Image src={mapping.imageUrl} alt={`${mapping.name} category image`} fill unoptimized sizes="64px" className="object-cover" />
        </span>
        <button type="button" className="rounded-lg border border-[var(--theme-border)] px-3 py-2 text-xs" onClick={() => change(index, { imageUrl: "", originalPath: "", displayPath: "" })}>Remove image</button>
      </div>}
      <p className="text-xs text-[var(--muted)] sm:col-span-2">Maps {mapping.sourceCategories.length} actual category{mapping.sourceCategories.length === 1 ? "" : "ies"}. No products are created.</p>
    </fieldset>)}
    <button type="button" className="min-h-10 rounded-lg border border-[var(--theme-border)] px-3 text-sm font-semibold" onClick={() => update({ categories: { ...design.categories, mappings: [...mappings, { id: crypto.randomUUID(), name: "New category", icon: "🌮", imageUrl: "", sourceCategories: [], enabled: true }] } })}>Add mapped category</button>
    {!mappings.length && <p className="text-xs text-[var(--muted)]">No restaurant categories are available yet.</p>}
  </div></details>;
}

function ProductEditor({ design, items, updateProductOverride, update, uploadImage, uploading }: {
  design: GuestMenuDesignConfig; items: PreviewItem[]; updateProductOverride: (item: PreviewItem, patch: Partial<NonNullable<GuestMenuDesignConfig["productOverrides"][string]>>) => void;
  update: (patch: Partial<GuestMenuDesignConfig>) => void; uploadImage: BrandingEditorProps["uploadImage"]; uploading: string;
}) {
  const order = design.productOrder.length ? design.productOrder : items.map((item) => String(item.id));
  const ordered = [...items].sort((a, b) => { const left = order.indexOf(String(a.id)), right = order.indexOf(String(b.id)); return (left < 0 ? 999 : left) - (right < 0 ? 999 : right); });
  const move = (item: PreviewItem, direction: -1 | 1) => { const next = [...order]; const index = next.indexOf(String(item.id)); const target = index + direction; if (index < 0 || target < 0 || target >= next.length) return; [next[index], next[target]] = [next[target], next[index]]; update({ productOrder: next }); };
  return <details className="rounded-xl border border-[var(--theme-border)] p-4"><summary className="cursor-pointer font-bold">Live restaurant products</summary><p className="mt-2 text-xs text-[var(--muted)]">Names and descriptions can be presented differently. Price, size, stock availability, variants, modifiers and ordering still use live menu records.</p><div className="mt-3 space-y-3">
    {ordered.map((item) => { const value = design.productOverrides[String(item.id)] || {}; return <fieldset key={item.id} className="grid min-w-0 gap-3 rounded-lg border border-[var(--theme-border)] p-3 sm:grid-cols-2"><legend className="px-1 text-xs font-bold">{item.name} · {item.category}</legend>
      <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={!design.hiddenProductIds.includes(String(item.id))} onChange={(event) => { const hidden = new Set(design.hiddenProductIds); if (event.target.checked) hidden.delete(String(item.id)); else hidden.add(String(item.id)); update({ hiddenProductIds: [...hidden] }); }} />Show on Guest Menu</label>
      <div className="flex gap-2"><button type="button" disabled={order.indexOf(String(item.id)) <= 0} className="min-h-9 rounded border px-3 disabled:opacity-40" aria-label={`Move ${item.name} up`} onClick={() => move(item, -1)}>↑</button><button type="button" disabled={order.indexOf(String(item.id)) >= order.length - 1} className="min-h-9 rounded border px-3 disabled:opacity-40" aria-label={`Move ${item.name} down`} onClick={() => move(item, 1)}>↓</button></div>
      <label className={labelClass}>Displayed name<input className={fieldClass} value={value.name ?? item.name} onChange={(event) => updateProductOverride(item, { name: event.target.value })} /></label>
      <label className={`${labelClass} sm:col-span-2`}>Description<textarea className={fieldClass} rows={2} value={value.description ?? item.description ?? ""} onChange={(event) => updateProductOverride(item, { description: event.target.value })} /></label>
      <label className={labelClass}>Display category<select className={fieldClass} value={value.category ?? item.category} onChange={(event) => updateProductOverride(item, { category: event.target.value })}><option value={item.category}>Use saved category · {item.category}</option>{design.categories.mappings.map((mapping) => <option key={mapping.id} value={mapping.name}>{mapping.name}</option>)}</select></label>
      <label className={labelClass}>Replace menu image<input className={fieldClass} type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading === `product-${item.id}`} onChange={(event) => { const file = event.currentTarget.files?.[0] || null; event.currentTarget.value = ""; if (!file) return; void uploadImage(file, `product-${item.id}`).then((asset) => updateProductOverride(item, { imageUrl: asset.imageUrl, originalPath: asset.originalPath, displayPath: asset.displayPath })).catch(() => undefined); }} /></label>
      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]"><span>Saved price: Rs {Number(item.price).toLocaleString("en-PK")}</span><span>·</span><span>{item.is_available ? "Available" : "Unavailable"}</span>{value.imageUrl && <button type="button" className="min-h-8 rounded border px-2" onClick={() => updateProductOverride(item, { imageUrl: "", originalPath: "", displayPath: "" })}>Restore menu image</button>}</div>
    </fieldset>; })}
    {!items.length && <p className="text-sm text-[var(--muted)]">This restaurant has no menu products available to map.</p>}
  </div></details>;
}

function VisualEditor({ design, layoutId, updateColors, updateAppearance, theme, themeOptions, update }: {
  layoutId: GuestMenuLayoutId;
  design: GuestMenuDesignConfig; updateColors: (patch: Partial<GuestMenuDesignConfig["colors"]>) => void;
  updateAppearance: (patch: Partial<GuestMenuDesignConfig["appearance"]>) => void; theme: RestaurantTheme; themeOptions: RestaurantTheme[]; update: (patch: Partial<GuestMenuDesignConfig>) => void;
}) {
  const colorFields: { key: keyof GuestMenuDesignConfig["colors"]; label: string; fallback: string }[] = [
    { key: "heading", label: "Headings and brand", fallback: theme.primary }, { key: "body", label: "Body text", fallback: theme.text },
    { key: "muted", label: "Secondary text", fallback: theme.muted }, { key: "accent", label: "Accent / price", fallback: theme.accent },
    { key: "hero", label: "Banner highlight", fallback: theme.accent }, { key: "section", label: "Section background", fallback: theme.surface },
    { key: "card", label: "Product cards", fallback: theme.surfaceRaised }, { key: "input", label: "Search and input surfaces", fallback: theme.surface },
    { key: "product", label: "Product names", fallback: theme.text }, { key: "price", label: "Product prices", fallback: theme.accent },
    { key: "navigation", label: "Category navigation", fallback: theme.surfaceRaised }, { key: "button", label: "Buttons", fallback: theme.button },
    { key: "buttonText", label: "Button text", fallback: theme.buttonText }, { key: "border", label: "Borders", fallback: theme.border },
  ];
  const assignment = design.layoutThemes[layoutId];
  const selectedTheme = themeOptions.find((candidate) => candidate.id === assignment?.themeId) || theme;
  return <details className="rounded-xl border border-[var(--theme-border)] p-4"><summary className="cursor-pointer font-bold">Colours, typography &amp; motion</summary><div className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2">
    <label className={labelClass}>Guest Menu theme<select className={fieldClass} value={selectedTheme.id} onChange={(event) => { const next = themeOptions.find((candidate) => candidate.id === event.target.value); if (next) update({ layoutThemes: { [layoutId]: { themeId: next.id, ...(next.custom ? { customTheme: next } : {}) } } }); }}>{themeOptions.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select></label>
    {colorFields.map((field) => <label className={labelClass} key={field.key}>{field.label}<input className={fieldClass} type="color" value={colorValue(design.colors[field.key], field.fallback)} onChange={(event) => updateColors({ [field.key]: event.target.value })} /></label>)}
    <label className={labelClass}>Heading font<select className={fieldClass} value={design.typography.headingFont} onChange={(event) => update({ typography: { ...design.typography, headingFont: event.target.value } })}><option value="system">Antigravity heading font · Oswald</option><option value="Georgia,serif">Georgia</option><option value="Arial,sans-serif">Arial</option></select></label>
    <label className={labelClass}>Body font<select className={fieldClass} value={design.typography.bodyFont} onChange={(event) => update({ typography: { ...design.typography, bodyFont: event.target.value } })}><option value="system">Antigravity body font · Plus Jakarta Sans</option><option value="Georgia,serif">Georgia</option><option value="Arial,sans-serif">Arial</option></select></label>
    <label className={labelClass}>Heading size · {design.typography.headingSize}px<input className={fieldClass} type="range" min={20} max={44} value={design.typography.headingSize} onChange={(event) => update({ typography: { ...design.typography, headingSize: Number(event.target.value) } })} /></label>
    <label className={labelClass}>Section heading size · {design.typography.sectionHeadingSize}px<input className={fieldClass} type="range" min={14} max={40} value={design.typography.sectionHeadingSize} onChange={(event) => update({ typography: { ...design.typography, sectionHeadingSize: Number(event.target.value) } })} /></label>
    <label className={labelClass}>Product title size · {design.typography.productNameSize}px<input className={fieldClass} type="range" min={12} max={24} value={design.typography.productNameSize} onChange={(event) => update({ typography: { ...design.typography, productNameSize: Number(event.target.value) } })} /></label>
    <label className={labelClass}>Description size · {design.typography.descriptionSize}px<input className={fieldClass} type="range" min={10} max={20} value={design.typography.descriptionSize} onChange={(event) => update({ typography: { ...design.typography, descriptionSize: Number(event.target.value) } })} /></label>
    <label className={labelClass}>Price size · {design.typography.priceSize}px<input className={fieldClass} type="range" min={12} max={26} value={design.typography.priceSize} onChange={(event) => update({ typography: { ...design.typography, priceSize: Number(event.target.value) } })} /></label>
    <label className={labelClass}>Font weight · {design.typography.weight}<input className={fieldClass} type="range" min={300} max={900} step={100} value={design.typography.weight} onChange={(event) => update({ typography: { ...design.typography, weight: Number(event.target.value) } })} /></label>
    <label className={labelClass}>Text alignment<select className={fieldClass} value={design.typography.alignment} onChange={(event) => update({ typography: { ...design.typography, alignment: event.target.value as GuestMenuDesignConfig["typography"]["alignment"] } })}><option value="left">Left</option><option value="center">Center</option></select></label>
    <label className={labelClass}>Product grid columns<select className={fieldClass} value={design.products.columns} onChange={(event) => update({ products: { ...design.products, columns: Number(event.target.value) as 2 | 3 | 4 } })}><option value={2}>2 columns</option><option value={3}>3 columns</option><option value={4}>4 columns</option></select></label>
    <label className={labelClass}>Product image ratio<select className={fieldClass} value={design.products.imageAspectRatio} onChange={(event) => update({ products: { ...design.products, imageAspectRatio: event.target.value as GuestMenuDesignConfig["products"]["imageAspectRatio"] } })}>{["layout", "4 / 3", "1 / 1", "16 / 9", "3 / 2"].map((ratio) => <option key={ratio}>{ratio}</option>)}</select></label>
    <label className={labelClass}>Product image fit<select className={fieldClass} value={design.products.imageFit} onChange={(event) => update({ products: { ...design.products, imageFit: event.target.value as GuestMenuDesignConfig["products"]["imageFit"] } })}><option value="cover">Crop to fill</option><option value="contain">Show complete image</option></select></label>
    <label className={labelClass}>Image position<select className={fieldClass} value={design.products.imagePosition} onChange={(event) => update({ products: { ...design.products, imagePosition: event.target.value } })}>{["center", "top", "bottom", "left", "right"].map((position) => <option key={position}>{position}</option>)}</select></label>
    <label className={labelClass}>Product card corners · {design.products.radius}px<input className={fieldClass} type="range" min={0} max={40} value={design.products.radius} onChange={(event) => update({ products: { ...design.products, radius: Number(event.target.value) } })} /></label>
    <label className={labelClass}>Product card spacing · {design.products.spacing}px<input className={fieldClass} type="range" min={6} max={28} value={design.products.spacing} onChange={(event) => update({ products: { ...design.products, spacing: Number(event.target.value) } })} /></label>
    <label className={labelClass}>Corner radius · {design.appearance.borderRadius}px<input className={fieldClass} type="range" min={8} max={36} value={design.appearance.borderRadius} onChange={(event) => updateAppearance({ borderRadius: Number(event.target.value) })} /></label>
    <label className={`${labelClass} flex min-h-10 items-center gap-2`}><input type="checkbox" checked={design.appearance.animationEnabled} onChange={(event) => updateAppearance({ animationEnabled: event.target.checked })} />Enable subtle motion</label>
    <label className={labelClass}>Motion style<select className={fieldClass} value={design.appearance.animationStyle} onChange={(event) => updateAppearance({ animationStyle: event.target.value as GuestMenuDesignConfig["appearance"]["animationStyle"] })}><option value="lift">Lift</option><option value="fade">Fade</option><option value="none">None</option></select></label>
    <div className="space-y-2 sm:col-span-2"><p className="text-xs font-bold">Section visibility and spacing</p>{(["hero", "categories", "search", "products"] as const).map((sectionId) => { const section = design.sections[sectionId]; const label = sectionId === "hero" ? "hero heading" : sectionId; return <div key={sectionId} className="grid grid-cols-[minmax(0,1fr)_minmax(8rem,1fr)] items-center gap-3 rounded-lg border border-[var(--theme-border)] p-2"><label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={section.enabled} onChange={(event) => update({ sections: { ...design.sections, [sectionId]: { ...section, enabled: event.target.checked } } })} />Show {label}</label><label className="text-[10px] text-[var(--muted)]">Spacing · {section.spacing}px<input className="w-full" type="range" min={0} max={48} value={section.spacing} onChange={(event) => update({ sections: { ...design.sections, [sectionId]: { ...section, spacing: Number(event.target.value) } } })} /></label></div>; })}</div>
  </div></details>;
}

type BrandingEditorProps = Parameters<typeof BrandingEditor>[0];
function colorValue(value: string, fallback: string) { return /^#[0-9a-f]{6}$/i.test(value) ? value : /^#[0-9a-f]{6}$/i.test(fallback) ? fallback : "#bd4b22"; }
function money(value: number) { return `Rs ${Number(value || 0).toLocaleString("en-PK")}`; }
