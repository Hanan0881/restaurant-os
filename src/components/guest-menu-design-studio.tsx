"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import Image from "next/image";
import PageHeading from "@/components/page-heading";
import GuestMenuFoodAssets from "@/components/guest-menu-food-assets";
import { guestMenuLayoutComponents, type GuestMenuItem } from "@/components/guest-menu-layouts";
import { createClient } from "@/lib/supabase-browser";
import { GUEST_MENU_LAYOUTS, getGuestMenuAssetPlacement, isGuestMenuLayoutId, type GuestMenuLayoutId } from "@/lib/guest-menu-layouts";
import { DEFAULT_THEME_ID, BUILT_IN_THEMES, themeVariables, type RestaurantTheme } from "@/lib/restaurant-themes";
import { DEFAULT_GUEST_MENU_DESIGN, getAutoFoodPlacement, getGuestMenuLayoutTheme, normalizeGuestMenuDesignConfig, resolveGuestMenuLayoutDesign, setGuestMenuLayoutDesign, setGuestMenuLayoutTheme, updateAutoFoodPlacements, type GuestMenuDesignConfig, type GuestMenuSectionId } from "@/lib/guest-menu-design";
import { priceAfterDiscount } from "@/lib/menu-pricing";

type Restaurant = { id: string; name: string; slug: string };
type StudioResponse = {
  restaurants: Restaurant[];
  selectedRestaurant?: Restaurant;
  assignments?: {
    guestTheme: { id: string; name: string; theme?: RestaurantTheme } | null;
    guestLayout: { id: string; name: string } | null;
    guestDesign?: GuestMenuDesignConfig;
  };
  draftGuestLayout?: { layout_id: string; design_config: GuestMenuDesignConfig; updated_at: string } | null;
  guestMenuPreview?: { restaurantName: string; restaurantLogoUrl?: string; items: unknown[] };
  error?: string;
  diagnosticCode?: string;
};

const defaultTheme = BUILT_IN_THEMES.find((theme) => theme.id === DEFAULT_THEME_ID) || BUILT_IN_THEMES[0];

function previewItems(rows: unknown[]): GuestMenuItem[] {
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, 40).flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const row = value as Record<string, unknown>;
    if (typeof row.id !== "number" || typeof row.name !== "string" || !Number.isFinite(Number(row.price))) return [];
    return [{
      id: row.id,
      name: row.name,
      description: typeof row.description === "string" ? row.description : null,
      category: typeof row.category === "string" && row.category ? row.category : "Menu",
      price: Number(row.price),
      price_medium: row.price_medium == null ? null : Number(row.price_medium),
      price_large: row.price_large == null ? null : Number(row.price_large),
      price_xl: row.price_xl == null ? null : Number(row.price_xl),
      discount_percentage: Number(row.discount_percentage || 0),
      image_url: typeof row.image_url === "string" ? row.image_url : null,
      is_available: row.is_available !== false,
      modifier_groups: Array.isArray(row.modifier_groups) ? row.modifier_groups.flatMap((candidate) => {
        if (!candidate || typeof candidate !== "object") return [];
        const group = candidate as Record<string, unknown>;
        if (typeof group.id !== "number" || typeof group.name !== "string") return [];
        const options = Array.isArray(group.options) ? group.options.flatMap((optionCandidate) => {
          if (!optionCandidate || typeof optionCandidate !== "object") return [];
          const option = optionCandidate as Record<string, unknown>;
          return typeof option.id === "number" && typeof option.name === "string" ? [{ id: option.id, name: option.name, price_delta: Number(option.price_delta || 0) }] : [];
        }) : [];
        return [{ id: group.id, name: group.name, selection_mode: group.selection_mode === "multiple" ? "multiple" as const : "single" as const, required: group.required === true, options }];
      }) : [],
    }];
  });
}

async function containsNativeTransparency(image: File): Promise<boolean> {
  const bitmap = await createImageBitmap(image);
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return false;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let transparent = false;
    let visible = false;
    for (let index = 3; index < data.length; index += 4) {
      if (data[index] < 245) transparent = true;
      if (data[index] > 245) visible = true;
      if (transparent && visible) return true;
    }
    return false;
  } finally { bitmap.close(); }
}

export default function GuestMenuDesignStudio() {
  const supabase = useMemo(() => createClient(), []);
  const requestNumber = useRef(0);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [restaurantId, setRestaurantId] = useState("");
  const [restaurantName, setRestaurantName] = useState("");
  const [loading, setLoading] = useState(true);
  const [savingDraft, setSavingDraft] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [publishedLayout, setPublishedLayout] = useState<GuestMenuLayoutId>("clean-cart");
  const [draftLayout, setDraftLayout] = useState<GuestMenuLayoutId>("clean-cart");
  const [savedDraftLayout, setSavedDraftLayout] = useState<GuestMenuLayoutId | null>(null);
  const [previewLayout, setPreviewLayout] = useState<GuestMenuLayoutId | null>(null);
  const [guestTheme, setGuestTheme] = useState<RestaurantTheme>(defaultTheme);
  const [items, setItems] = useState<GuestMenuItem[]>([]);
  const [menuRestaurantName, setMenuRestaurantName] = useState("");
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [draftDesign, setDraftDesign] = useState<GuestMenuDesignConfig>(DEFAULT_GUEST_MENU_DESIGN);
  const [publishedDesign, setPublishedDesign] = useState<GuestMenuDesignConfig>(DEFAULT_GUEST_MENU_DESIGN);
  const [savedDraftDesign, setSavedDraftDesign] = useState<GuestMenuDesignConfig | null>(null);
  const [logoUrl, setLogoUrl] = useState("");

  const getToken = useCallback(async () => {
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !data.session?.access_token) throw new Error("Your Super Admin session has expired. Sign in again.");
    return data.session.access_token;
  }, [supabase]);

  const load = useCallback(async (selectedRestaurantId?: string) => {
    const currentRequest = ++requestNumber.current;
    setLoading(true);
    setError("");
    setNotice("");
    setConfirmPublish(false);
    setPreviewLayout(null);
    try {
      const token = await getToken();
      const query = selectedRestaurantId
        ? `?restaurantId=${encodeURIComponent(selectedRestaurantId)}&includeDraft=1&includePreview=1`
        : "";
      const response = await fetch(`/api/super-admin/design-management${query}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
      });
      const data = await response.json() as StudioResponse;
      if (!response.ok) throw new Error([data.error || "Could not load Guest Menu assignments.", data.diagnosticCode ? `(${data.diagnosticCode})` : ""].filter(Boolean).join(" "));
      if (currentRequest !== requestNumber.current) return;
      setRestaurants(data.restaurants || []);
      if (!selectedRestaurantId) return;

      const selected = data.selectedRestaurant || data.restaurants.find((restaurant) => restaurant.id === selectedRestaurantId);
      const assignedId = data.assignments?.guestLayout?.id;
      const published = isGuestMenuLayoutId(assignedId) ? assignedId : "clean-cart";
      const draftId = data.draftGuestLayout?.layout_id;
      const savedDraft = isGuestMenuLayoutId(draftId) ? draftId : null;
      setRestaurantName(selected?.name || "Selected restaurant");
      setPublishedLayout(published);
      setDraftLayout(savedDraft || published);
      setSavedDraftLayout(savedDraft);
      const loadedPublishedDesign = normalizeGuestMenuDesignConfig(data.assignments?.guestDesign);
      const loadedDraftDesign = data.draftGuestLayout ? normalizeGuestMenuDesignConfig(data.draftGuestLayout.design_config) : null;
      setDraftDesign(loadedDraftDesign || loadedPublishedDesign);
      setPublishedDesign(loadedPublishedDesign);
      setSavedDraftDesign(loadedDraftDesign);
      setGuestTheme(data.assignments?.guestTheme?.theme || defaultTheme);
      setItems(previewItems(data.guestMenuPreview?.items || []));
      setMenuRestaurantName(data.guestMenuPreview?.restaurantName || selected?.name || "Restaurant");
      setLogoUrl(data.guestMenuPreview?.restaurantLogoUrl || "");
    } catch (loadError) {
      if (currentRequest === requestNumber.current) setError(loadError instanceof Error ? loadError.message : "Could not load Guest Menu design data.");
    } finally {
      if (currentRequest === requestNumber.current) setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => active ? load() : undefined);
    return () => { active = false; };
  }, [load]);

  function selectRestaurant(id: string) {
    setRestaurantId(id);
    setRestaurantName("");
    setItems([]);
    setPublishedLayout("clean-cart");
    setDraftLayout("clean-cart");
    setSavedDraftLayout(null);
    setPreviewLayout(null);
    if (id) void load(id);
    else { setLoading(false); setError(""); setNotice(""); }
  }

  async function saveDraft() {
    if (!restaurantId) return;
    setSavingDraft(true);
    setError("");
    setNotice("");
    try {
      const token = await getToken();
      const response = await fetch("/api/super-admin/design-management", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "guest-menu-draft", operation: "save", restaurantId, layoutId: draftLayout, designConfig: draftDesign }),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save this draft.");
      setSavedDraftLayout(draftLayout);
      setSavedDraftDesign(draftDesign);
      setNotice(`Draft saved for ${restaurantName}. The public Guest Menu is unchanged.`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save this draft.");
    } finally { setSavingDraft(false); }
  }

  async function publish() {
    if (!restaurantId || !restaurantName) return;
    setPublishing(true);
    setError("");
    setNotice("");
    try {
      const token = await getToken();
      const response = await fetch("/api/super-admin/design-management", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "guest-menu", restaurantId, layoutId: draftLayout, designConfig: draftDesign }),
      });
      const data = await response.json() as { error?: string; draftCleared?: boolean };
      if (!response.ok) throw new Error(data.error || "Could not publish this layout.");
      setPublishedLayout(draftLayout);
      setPublishedDesign(draftDesign);
      setPreviewLayout(null);
      if (data.draftCleared !== false) { setSavedDraftLayout(null); setSavedDraftDesign(null); }
      setConfirmPublish(false);
      setNotice(data.draftCleared === false
        ? `${draftLayout} is live for ${restaurantName}; the saved draft could not be cleared.`
        : `${GUEST_MENU_LAYOUTS.find((layout) => layout.id === draftLayout)?.name} is live for ${restaurantName}.`);
    } catch (publishError) {
      setError(publishError instanceof Error ? publishError.message : "Could not publish this layout.");
    } finally { setPublishing(false); }
  }

  const displayLayout = previewLayout || publishedLayout;
  const displayConfig = previewLayout ? draftDesign : publishedDesign;
  const displayDesign = resolveGuestMenuLayoutDesign(displayConfig, displayLayout);
  const displayTheme = getGuestMenuLayoutTheme(displayConfig, displayLayout, guestTheme);
  const selectedLayoutTheme = getGuestMenuLayoutTheme(draftDesign, draftLayout, guestTheme);
  const themeOptions = [...new Map([...BUILT_IN_THEMES, guestTheme, ...Object.values(draftDesign.layoutThemes).flatMap((assignment) => assignment?.customTheme ? [assignment.customTheme] : [])].map((theme) => [theme.id, theme])).values()];
  const presentation = GUEST_MENU_LAYOUTS.find((layout) => layout.id === displayLayout)!;
  const Layout = guestMenuLayoutComponents[displayLayout];
  const designDirty = JSON.stringify(draftDesign) !== JSON.stringify(savedDraftLayout === draftLayout && savedDraftDesign ? savedDraftDesign : publishedDesign);
  const publishChanges = draftLayout !== publishedLayout || JSON.stringify(draftDesign) !== JSON.stringify(publishedDesign);

  return (
    <main className="min-h-screen px-4 py-6 text-[var(--foreground)] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <PageHeading title="Guest Menu Design Studio" subtitle="Preview and publish one of the registered QR Guest Menu layouts for a restaurant. Layout and theme assignments remain independent." />

        <section className="ros-glass-card mt-5 rounded-2xl border border-[var(--theme-border)] p-5 sm:p-7">
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
            <label className="block text-sm font-semibold" htmlFor="guest-design-restaurant">Select restaurant
              <select id="guest-design-restaurant" value={restaurantId} onChange={(event) => selectRestaurant(event.target.value)} disabled={loading && restaurants.length === 0}
                className="mt-2 min-h-11 w-full rounded-xl border border-[var(--theme-border)] bg-[var(--theme-input-surface)] px-3 text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--theme-focus)] md:max-w-xl">
                <option value="">Choose an active restaurant…</option>
                {restaurants.map((restaurant) => <option key={restaurant.id} value={restaurant.id}>{restaurant.name}</option>)}
              </select>
            </label>
            {restaurantId && !loading && <div className="grid gap-2 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-nested-surface)] px-4 py-3 text-sm sm:grid-cols-2">
              <p><span className="text-[var(--muted)]">Published layout</span><br /><strong>{GUEST_MENU_LAYOUTS.find((layout) => layout.id === publishedLayout)?.name}</strong></p>
              <p><span className="text-[var(--muted)]">Guest Menu theme</span><br /><strong>{guestTheme.name}</strong></p>
            </div>}
          </div>
          {loading && <p role="status" className="mt-4 text-sm text-[var(--muted)]">Loading restaurant, assignment, and public menu preview…</p>}
          {error && <p role="alert" className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm">{error}</p>}
          {notice && <p role="status" className="mt-4 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-nested-surface)] p-3 text-sm">{notice}</p>}
          {!loading && restaurants.length === 0 && !error && <p className="mt-4 text-sm text-[var(--muted)]">No active restaurants are available.</p>}
        </section>

        {restaurantId && !loading && restaurantName && <>
          <section className="ros-glass-card mt-4 rounded-2xl border border-[var(--theme-border)] p-5 sm:p-7" aria-labelledby="guest-layout-library-title">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div><h2 id="guest-layout-library-title" className="text-lg font-bold">Registered layout library</h2><p className="mt-1 text-sm text-[var(--muted)]">Select an existing layout ID, then preview it with this restaurant’s menu.</p></div>
              <p className="text-sm text-[var(--muted)]">Draft: <strong className="text-[var(--foreground)]">{GUEST_MENU_LAYOUTS.find((layout) => layout.id === draftLayout)?.name}</strong>{savedDraftLayout === draftLayout ? " · saved" : " · unsaved"}</p>
            </div>
            <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {GUEST_MENU_LAYOUTS.map((layout) => <LayoutCard key={layout.id} layout={layout} selected={draftLayout === layout.id} previewing={previewLayout === layout.id} items={items.slice(0, 2)} theme={getGuestMenuLayoutTheme(draftDesign, layout.id, guestTheme)} restaurantName={menuRestaurantName || restaurantName} onSelect={() => { setDraftLayout(layout.id); setDraftDesign((current) => { const surface = resolveGuestMenuLayoutDesign(current, layout.id); return setGuestMenuLayoutDesign(current, layout.id, { ...surface, floatingFoods: updateAutoFoodPlacements(surface.floatingFoods, layout.id) }); }); setNotice(""); }} onPreview={() => setPreviewLayout(layout.id)} />)}
            </div>
          </section>

          <section className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(18rem,.75fr)]">
            <div className="ros-glass-card min-w-0 rounded-2xl border border-[var(--theme-border)] p-4 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div><h2 className="text-lg font-bold">{previewLayout ? "Layout preview" : "Published Guest Menu preview"}</h2><p className="mt-1 text-sm text-[var(--muted)]">{restaurantName} · {presentation.name} · {presentation.id}</p></div>
                {previewLayout && <button type="button" onClick={() => setPreviewLayout(null)} className="min-h-10 rounded-lg border border-[var(--theme-border)] px-3 py-2 text-sm font-semibold hover:bg-[var(--theme-nav-hover-surface)]">Cancel preview</button>}
              </div>
              <GuestMenuPreview theme={displayTheme} design={displayDesign} logoUrl={logoUrl} layoutId={displayLayout} restaurantName={menuRestaurantName || restaurantName} items={items} Layout={Layout} />
              {!items.length && <p className="mt-3 text-center text-sm text-[var(--muted)]">No available menu items were returned for preview. Layout behavior and branding are still previewable.</p>}
              <p className="mt-3 text-xs text-[var(--muted)]">Mobile-only safe preview. Search, categories, variants, and cart interactions stay local; it uses this restaurant’s public menu and branding without creating a QR session or order.</p>
            </div>

            <div className="ros-glass-card rounded-2xl border border-[var(--theme-border)] p-5 sm:p-6">
              <h2 className="text-lg font-bold">Save and publish</h2>
              <p className="mt-1 text-sm text-[var(--muted)]">Drafts are stored server-side for this restaurant. Publishing changes only its Guest Menu layout, not its theme or menu data.</p>
              {previewLayout && <p className="mt-3 rounded-lg border border-[var(--theme-border)] bg-[var(--theme-nested-surface)] p-3 text-xs">Previewing {presentation.name}. Cancel preview to return to the published layout.</p>}
              <div className="mt-5 grid gap-2">
                <button type="button" disabled={savingDraft} onClick={() => void saveDraft()} className="min-h-11 rounded-xl border border-[var(--theme-border)] px-4 py-2.5 text-sm font-semibold hover:bg-[var(--theme-nav-hover-surface)] disabled:opacity-50">{savingDraft ? "Saving draft…" : savedDraftLayout === draftLayout && !designDirty ? "Draft saved" : "Save Draft"}</button>
                <button type="button" disabled={publishing || !publishChanges} onClick={() => setConfirmPublish(true)} className="min-h-11 rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-50" style={{ background: "var(--theme-button)", color: "var(--theme-button-text)" }}>Publish design</button>
              </div>
              {confirmPublish && <div role="dialog" aria-modal="true" aria-labelledby="guest-publish-confirm-title" className="mt-4 rounded-xl border-2 border-[var(--theme-focus)] bg-[var(--theme-nested-surface)] p-4">
                <h3 id="guest-publish-confirm-title" className="font-bold">Confirm public assignment</h3>
                <p className="mt-2 text-sm">Publish <strong>{GUEST_MENU_LAYOUTS.find((layout) => layout.id === draftLayout)?.name}</strong> to <strong>{restaurantName}</strong>’s QR Guest Menu?</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button type="button" disabled={publishing} onClick={() => void publish()} className="min-h-10 rounded-lg px-3 py-2 text-sm font-bold disabled:opacity-50" style={{ background: "var(--theme-button)", color: "var(--theme-button-text)" }}>{publishing ? "Publishing…" : `Publish to ${restaurantName}`}</button>
                  <button type="button" disabled={publishing} onClick={() => setConfirmPublish(false)} className="min-h-10 rounded-lg border border-[var(--theme-border)] px-3 py-2 text-sm font-semibold">Cancel</button>
                </div>
              </div>}
            </div>
          </section>

          <section className="ros-glass-card mt-4 rounded-2xl border border-[var(--theme-border)] p-5 sm:p-7" aria-labelledby="guest-design-controls-title">
            <div><h2 id="guest-design-controls-title" className="text-lg font-bold">Design customization</h2><p className="mt-1 text-sm text-[var(--muted)]">Open a layout preview to review draft changes on mobile. Cancel preview restores the published layout and design. Save Draft stores privately; Publish applies the design to this restaurant’s public QR menu.</p></div>
            <DesignConfigurationEditor key={`${restaurantId}:${draftLayout}`} design={resolveGuestMenuLayoutDesign(draftDesign, draftLayout)} onChange={(surface) => setDraftDesign((current) => setGuestMenuLayoutDesign(current, draftLayout, surface))} theme={selectedLayoutTheme} themeOptions={themeOptions} onThemeChange={(theme) => setDraftDesign((current) => setGuestMenuLayoutTheme(current, draftLayout, theme))} logoUrl={logoUrl} onLogoUrlChange={setLogoUrl} restaurantId={restaurantId} layoutId={draftLayout} items={items} getToken={getToken} />
          </section>
        </>}
      </div>
    </main>
  );
}

function LayoutCard({ layout, selected, previewing, items, theme, restaurantName, onSelect, onPreview }: {
  layout: (typeof GUEST_MENU_LAYOUTS)[number]; selected: boolean; previewing: boolean; items: GuestMenuItem[]; theme: RestaurantTheme; restaurantName: string; onSelect: () => void; onPreview: () => void;
}) {
  const presentation = layout.presentation;
  const Layout = guestMenuLayoutComponents[layout.id];
  const previewStyle = {
    ...themeVariables(theme),
    "--guest-columns-mobile": presentation.mobileColumns,
    "--guest-columns-tablet": presentation.tabletColumns,
    "--guest-columns-desktop": presentation.desktopColumns,
    "--guest-image-aspect-ratio": presentation.imageAspectRatio,
    "--guest-card-radius": presentation.cardRadius,
    "--guest-motion-duration": presentation.motion,
  } as CSSProperties;
  return <article className={`min-w-0 overflow-hidden rounded-2xl border-2 bg-[var(--theme-card-surface)] transition ${selected ? "border-[var(--theme-focus)] shadow-lg" : "border-[var(--theme-border)]"}`}>
    <div className="relative aspect-[4/3] overflow-hidden border-b border-[var(--theme-border)] bg-[var(--theme-panel-surface)]">
      <Image src={layout.referenceImage} alt={`${layout.name} supplied visual reference`} fill sizes="(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 33vw" className="object-contain" />
      <span className="absolute bottom-2 left-2 rounded-md bg-black/65 px-2 py-1 text-[10px] font-semibold text-white">Supplied reference · {layout.id}</span>
    </div>
    <div className="guest-layout-content h-40 overflow-hidden border-b border-[var(--theme-border)] bg-[var(--theme-nested-surface)] p-2" style={previewStyle} aria-hidden="true" inert>
      {items.length ? <Layout items={items} restaurantName={restaurantName} onOpen={() => {}} onQuickAdd={() => {}} /> : <div className="grid h-full grid-cols-3 gap-1.5">
        {[0, 1, 2].map((index) => <div key={index} className="overflow-hidden rounded-md border border-[var(--theme-border)] bg-[var(--theme-panel-surface)]" style={{ aspectRatio: presentation.imageAspectRatio, borderRadius: presentation.cardRadius }}>
          <div className="h-2/3" style={{ background: index === 0 ? "var(--theme-sidebar-glass-active)" : "var(--theme-card-surface)" }} />
          <div className="space-y-1 p-1"><div className="h-1 rounded-full bg-[var(--theme-border)]" /><div className="h-1 w-2/3 rounded-full bg-[var(--theme-secondary)]" /></div>
        </div>)}
      </div>}
    </div>
    <div className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-bold">{layout.name}</h3><code className="text-xs text-[var(--muted)]">{layout.id}</code></div>{selected && <span className="rounded-full bg-[var(--theme-nav-active-surface)] px-2 py-1 text-xs font-semibold">Selected</span>}</div>
      <p className="mt-2 text-xs text-[var(--muted)]">{presentation.mobileColumns}/{presentation.tabletColumns}/{presentation.desktopColumns} columns · {presentation.categoryStyle} categories · {presentation.motion}</p>
      <div className="mt-3 flex gap-2"><button type="button" aria-pressed={selected} onClick={onSelect} className="min-h-10 flex-1 rounded-lg border border-[var(--theme-border)] px-3 py-2 text-sm font-semibold hover:bg-[var(--theme-nav-hover-surface)]">Select</button><button type="button" aria-pressed={previewing} onClick={onPreview} className="min-h-10 flex-1 rounded-lg px-3 py-2 text-sm font-bold" style={{ background: "var(--theme-button)", color: "var(--theme-button-text)" }}>Preview</button></div>
    </div>
  </article>;
}

const designColorFields = ["page", "header", "hero", "section", "card", "input", "heading", "body", "muted", "product", "price", "button", "buttonText", "border", "navigation", "accent"] as const;

function DesignConfigurationEditor({ design, onChange, theme, themeOptions, onThemeChange, logoUrl, onLogoUrlChange, restaurantId, layoutId, items, getToken }: {
  design: GuestMenuDesignConfig;
  onChange: (next: GuestMenuDesignConfig) => void;
  theme: RestaurantTheme;
  themeOptions: RestaurantTheme[];
  onThemeChange: (theme: RestaurantTheme) => void;
  logoUrl: string;
  onLogoUrlChange: (url: string) => void;
  restaurantId: string;
  layoutId: GuestMenuLayoutId;
  items: GuestMenuItem[];
  getToken: () => Promise<string>;
}) {
  const [originalImage, setOriginalImage] = useState<File | null>(null);
  const [displayImage, setDisplayImage] = useState<File | null>(null);
  const [displayMode, setDisplayMode] = useState<"cutout" | "photo">("photo");
  const [previewUrl, setPreviewUrl] = useState("");
  const previewObjectUrl = useRef("");
  const [detectingTransparency, setDetectingTransparency] = useState(false);
  const [uploadingImages, setUploadingImages] = useState(false);
  const [uploadingProductId, setUploadingProductId] = useState<number | null>(null);
  const [assetError, setAssetError] = useState("");
  const update = (patch: Partial<GuestMenuDesignConfig>) => onChange({ ...design, ...patch });
  const updateBrand = (patch: Partial<GuestMenuDesignConfig["brand"]>) => update({ brand: { ...design.brand, ...patch } });
  const updateTypography = (patch: Partial<GuestMenuDesignConfig["typography"]>) => update({ typography: { ...design.typography, ...patch } });
  const updateColors = (patch: Partial<GuestMenuDesignConfig["colors"]>) => update({ colors: { ...design.colors, ...patch } });
  const updateSection = (id: GuestMenuSectionId, patch: Partial<GuestMenuDesignConfig["sections"][GuestMenuSectionId]>) => update({ sections: { ...design.sections, [id]: { ...design.sections[id], ...patch } } });
  const updateProducts = (patch: Partial<GuestMenuDesignConfig["products"]>) => update({ products: { ...design.products, ...patch } });
  const updateAppearance = (patch: Partial<GuestMenuDesignConfig["appearance"]>) => update({ appearance: { ...design.appearance, ...patch } });
  const updateProductOverride = (item: GuestMenuItem, patch: Partial<NonNullable<GuestMenuDesignConfig["productOverrides"][string]>>) => {
    const key = String(item.id);
    const next = { ...design.productOverrides[key], ...patch };
    if (next.name === item.name) delete next.name;
    if (next.description === (item.description || "")) delete next.description;
    if (next.category === item.category) delete next.category;
    const productOverrides = { ...design.productOverrides };
    if (Object.keys(next).length) productOverrides[key] = next;
    else delete productOverrides[key];
    update({ productOverrides });
  };
  const reorderProduct = (item: GuestMenuItem, direction: -1 | 1) => {
    const order = design.productOrder.length ? [...design.productOrder] : items.map((entry) => String(entry.id));
    const index = order.indexOf(String(item.id));
    const target = index + direction;
    if (index < 0 || target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    update({ productOrder: order });
  };
  const setProductVisible = (item: GuestMenuItem, visible: boolean) => {
    const hidden = new Set(design.hiddenProductIds);
    if (visible) hidden.delete(String(item.id)); else hidden.add(String(item.id));
    update({ hiddenProductIds: [...hidden] });
  };
  const uploadProductImage = async (item: GuestMenuItem, file: File | null) => {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) {
      setAssetError("Choose a PNG, JPG, or WebP image under 8 MB.");
      return;
    }
    setUploadingProductId(item.id);
    setAssetError("");
    try {
      const form = new FormData();
      form.set("restaurantId", restaurantId);
      form.set("original", file);
      form.set("display", file);
      form.set("displayMode", file.type === "image/jpeg" ? "photo" : await containsNativeTransparency(file) ? "cutout" : "photo");
      const response = await fetch("/api/super-admin/design-assets", { method: "POST", headers: { Authorization: `Bearer ${await getToken()}` }, body: form });
      const result = await response.json() as { originalPath?: string; displayPath?: string; displayUrl?: string; error?: string };
      if (!response.ok || !result.originalPath || !result.displayPath || !result.displayUrl) throw new Error(result.error || "Could not upload this product image.");
      updateProductOverride(item, { imageUrl: result.displayUrl, originalPath: result.originalPath, displayPath: result.displayPath });
    } catch (error) {
      setAssetError(error instanceof Error ? error.message : "Could not upload this product image.");
    } finally {
      setUploadingProductId(null);
    }
  };
  const fieldClass = "mt-1 min-h-10 w-full rounded-lg border border-[var(--theme-border)] bg-[var(--theme-input-surface)] px-3 py-2 text-sm text-[var(--foreground)]";
  const labelClass = "block text-xs font-semibold text-[var(--muted)]";
  useEffect(() => () => {
    if (previewObjectUrl.current) URL.revokeObjectURL(previewObjectUrl.current);
  }, []);
  const setPreviewDisplayFile = (file: File | null) => {
    if (previewObjectUrl.current) URL.revokeObjectURL(previewObjectUrl.current);
    previewObjectUrl.current = file ? URL.createObjectURL(file) : "";
    setPreviewUrl(previewObjectUrl.current);
    setDisplayImage(file);
  };
  const sectionLabels: Record<GuestMenuSectionId, string> = { hero: "Hero", categories: "Categories", search: "Search", products: "Products" };
  const reorder = (id: GuestMenuSectionId, direction: -1 | 1) => {
    const index = design.sectionOrder.indexOf(id);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= design.sectionOrder.length) return;
    const next = [...design.sectionOrder];
    [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
    update({ sectionOrder: next });
  };
  const addFloatingImage = () => {
    const url = window.prompt("Paste the URL of a transparent PNG or WebP cutout image");
    if (!url || !/^https?:\/\//i.test(url)) return;
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}`;
    update({ floatingFoods: [...design.floatingFoods, { id, url, ...getAutoFoodPlacement(layoutId), displayMode: "cutout" as const, alt: "Floating food cutout" }].slice(0, 8) });
  };
  const selectFoodImage = async (file: File | null) => {
    setOriginalImage(file);
    setPreviewDisplayFile(null);
    setAssetError("");
    if (!file) return;
    setDetectingTransparency(true);
    try {
      const isTransparent = file.type === "image/jpeg" ? false : await containsNativeTransparency(file);
      setDisplayMode(isTransparent ? "cutout" : "photo");
      setPreviewDisplayFile(file);
    } catch (error) {
      setAssetError(error instanceof Error ? `Could not inspect this image’s transparency: ${error.message}` : "Could not inspect this image’s transparency.");
    } finally { setDetectingTransparency(false); }
  };
  const uploadFoodImages = async () => {
    if (!originalImage || !displayImage || design.floatingFoods.length >= 8) return;
    setUploadingImages(true);
    setAssetError("");
    try {
      const form = new FormData();
      form.set("restaurantId", restaurantId);
      form.set("original", originalImage);
      form.set("display", displayImage);
      form.set("displayMode", displayMode);
      const response = await fetch("/api/super-admin/design-assets", { method: "POST", headers: { Authorization: `Bearer ${await getToken()}` }, body: form });
      const result = await response.json() as { originalPath?: string; displayPath?: string; displayUrl?: string; error?: string };
      if (!response.ok || !result.originalPath || !result.displayPath || !result.displayUrl) throw new Error(result.error || "Could not upload these images.");
      const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}`;
      update({ floatingFoods: [...design.floatingFoods, { id, url: result.displayUrl, displayPath: result.displayPath, originalPath: result.originalPath, ...getAutoFoodPlacement(layoutId), displayMode: displayMode === "cutout" ? "cutout" as const : "photo" as const, alt: displayMode === "cutout" ? "Decorative food cutout" : "Featured food photograph" }].slice(0, 8) });
      setOriginalImage(null);
      setPreviewDisplayFile(null);
    } catch (uploadError) {
      setAssetError(uploadError instanceof Error ? uploadError.message : "Could not upload these images.");
    } finally { setUploadingImages(false); }
  };
  return <div className="mt-5 space-y-5">
    <section className="rounded-xl border border-[var(--theme-border)] p-4"><h3 className="font-bold">Theme for {GUEST_MENU_LAYOUTS.find((layout) => layout.id === layoutId)?.name}</h3><p className="mt-1 text-xs text-[var(--muted)]">This theme is saved with this layout only. The restaurant-wide Guest Menu theme remains unchanged.</p><label className="mt-3 block text-xs font-semibold text-[var(--muted)]">Layout theme<select className={fieldClass} value={theme.id} onChange={(event) => { const selected = themeOptions.find((candidate) => candidate.id === event.target.value); if (selected) onThemeChange(selected); }}>{themeOptions.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select></label><div className="mt-3 h-9 rounded-lg border p-1" style={{ background: theme.background, borderColor: theme.border }}><span className="inline-block rounded px-2 py-1 text-xs font-bold" style={{ background: theme.button, color: theme.buttonText }}>{theme.name} preview</span></div></section>
    <details open className="rounded-xl border border-[var(--theme-border)] p-4"><summary className="cursor-pointer font-bold">Branding</summary><div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <label className={labelClass}>Restaurant logo URL<input className={fieldClass} type="url" value={design.brand.logoUrl || logoUrl} onChange={(event) => { updateBrand({ logoUrl: event.target.value }); onLogoUrlChange(event.target.value); }} placeholder="Uses saved restaurant logo" /></label>
      <label className={labelClass}>Tagline<input className={fieldClass} value={design.brand.tagline} onChange={(event) => updateBrand({ tagline: event.target.value })} /></label>
      <label className={labelClass}>Hero heading<input className={fieldClass} value={design.brand.heroHeading} onChange={(event) => updateBrand({ heroHeading: event.target.value })} /></label>
      <label className={`${labelClass} sm:col-span-2`}>Hero description<textarea className={fieldClass} value={design.brand.heroDescription} onChange={(event) => updateBrand({ heroDescription: event.target.value })} rows={2} /></label>
      <label className={labelClass}>Logo width<input className={fieldClass} type="range" min={24} max={180} value={design.brand.logoWidth} onChange={(event) => updateBrand({ logoWidth: Number(event.target.value) })} /></label>
      <label className={labelClass}>Logo alignment<select className={fieldClass} value={design.brand.logoAlignment} onChange={(event) => updateBrand({ logoAlignment: event.target.value as GuestMenuDesignConfig["brand"]["logoAlignment"] })}><option value="left">Left</option><option value="center">Center</option></select></label>
      <label className={labelClass}>Header layout<select className={fieldClass} value={design.brand.headerLayout} onChange={(event) => updateBrand({ headerLayout: event.target.value as GuestMenuDesignConfig["brand"]["headerLayout"] })}><option value="compact">Compact</option><option value="hero">Hero</option><option value="brand">Brand first</option></select></label>
    </div></details>
    <details open className="rounded-xl border border-[var(--theme-border)] p-4"><summary className="cursor-pointer font-bold">Typography</summary><div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {(["headingFont", "bodyFont"] as const).map((key) => <label className={labelClass} key={key}>{key === "headingFont" ? "Heading font" : "Body font"}<select className={fieldClass} value={design.typography[key]} onChange={(event) => updateTypography({ [key]: event.target.value })}>{["system", "Arial", "Georgia", "Tahoma", "Trebuchet MS", "Verdana", "Times New Roman", "Courier New"].map((font) => <option key={font}>{font}</option>)}</select></label>)}
      {(["headingSize", "sectionHeadingSize", "productNameSize", "descriptionSize", "priceSize", "weight", "lineHeight", "letterSpacing"] as const).map((key) => <label className={labelClass} key={key}>{key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}<input className={fieldClass} type="number" value={design.typography[key]} onChange={(event) => updateTypography({ [key]: Number(event.target.value) })} /></label>)}
      <label className={labelClass}>Text alignment<select className={fieldClass} value={design.typography.alignment} onChange={(event) => updateTypography({ alignment: event.target.value as "left" | "center" })}><option value="left">Left</option><option value="center">Center</option></select></label>
    </div></details>
    <details open className="rounded-xl border border-[var(--theme-border)] p-4"><summary className="cursor-pointer font-bold">Colors</summary><div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {designColorFields.map((field) => <label className={labelClass} key={field}>{field.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}<input className={fieldClass} type="text" value={design.colors[field]} placeholder="Use Guest Menu theme" onChange={(event) => updateColors({ [field]: event.target.value })} /></label>)}
    </div></details>
    <details open className="rounded-xl border border-[var(--theme-border)] p-4"><summary className="cursor-pointer font-bold">Sections, categories and content</summary><div className="mt-4 space-y-3">
      {design.sectionOrder.map((id, index) => <div key={id} className="min-w-0 rounded-lg border border-[var(--theme-border)] p-3">
        <div className="grid items-center gap-2 sm:grid-cols-[auto_minmax(5rem,1fr)_auto]">
          <input aria-label={`Show ${sectionLabels[id]}`} type="checkbox" checked={design.sections[id].enabled} onChange={(event) => updateSection(id, { enabled: event.target.checked })} />
          <div className="font-semibold">{sectionLabels[id]} <span className="text-xs text-[var(--muted)]">· {design.sections[id].title}</span></div>
          <div className="flex gap-1"><button type="button" aria-label={`Move ${sectionLabels[id]} up`} disabled={index === 0} onClick={() => reorder(id, -1)} className="min-h-9 rounded border px-2">↑</button><button type="button" aria-label={`Move ${sectionLabels[id]} down`} disabled={index === design.sectionOrder.length - 1} onClick={() => reorder(id, 1)} className="min-h-9 rounded border px-2">↓</button></div>
        </div>
        <div className="mt-3 grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <label className={labelClass}>Section heading<input className={fieldClass} value={design.sections[id].title} onChange={(event) => updateSection(id, { title: event.target.value })} /></label>
          <label className={labelClass}>Description<input className={fieldClass} value={design.sections[id].description} onChange={(event) => updateSection(id, { description: event.target.value })} /></label>
          <label className={labelClass}>Background color<input className={fieldClass} value={design.sections[id].background} placeholder="Inherit design" onChange={(event) => updateSection(id, { background: event.target.value })} /></label>
          <label className={labelClass}>Section spacing<input className={fieldClass} type="range" min={0} max={80} value={design.sections[id].spacing} onChange={(event) => updateSection(id, { spacing: Number(event.target.value) })} /></label>
          <label className={labelClass}>Text alignment<select className={fieldClass} value={design.sections[id].alignment} onChange={(event) => updateSection(id, { alignment: event.target.value as "left" | "center" })}><option value="left">Left</option><option value="center">Center</option></select></label>
        </div>
      </div>)}
      <div className="grid gap-3 sm:grid-cols-2"><label className={labelClass}>Category navigation style<select className={fieldClass} value={design.categories.style} onChange={(event) => update({ categories: { ...design.categories, style: event.target.value as GuestMenuDesignConfig["categories"]["style"] } })}><option value="pills">Pills</option><option value="tabs">Tabs</option><option value="chips">Chips</option></select></label>
        <label className={labelClass}>Category order (one exact category per line)<textarea className={fieldClass} rows={3} value={design.categories.order.join("\n")} onChange={(event) => update({ categories: { ...design.categories, order: event.target.value.split("\n").map((value) => value.trim()).filter(Boolean) } })} /></label>
        <label className={labelClass}>Hidden categories<textarea className={fieldClass} rows={3} value={design.categories.hidden.join("\n")} onChange={(event) => update({ categories: { ...design.categories, hidden: event.target.value.split("\n").map((value) => value.trim()).filter(Boolean) } })} /></label>
      </div>
    </div></details>
    <details className="rounded-xl border border-[var(--theme-border)] p-4"><summary className="cursor-pointer font-bold">Editable menu content</summary><p className="mt-2 text-xs text-[var(--muted)]">Names, descriptions, categories, images, visibility and order save independently for this layout. Prices, availability, item IDs, variants and checkout remain tied to the selected restaurant’s menu records.</p><div className="mt-4 space-y-3">{items.length ? items.map((item) => { const content = design.productOverrides[String(item.id)] || {}; const order = design.productOrder.length ? design.productOrder : items.map((entry) => String(entry.id)); const position = order.indexOf(String(item.id)); return <fieldset key={item.id} className="grid min-w-0 gap-3 rounded-xl border border-[var(--theme-border)] p-3 sm:grid-cols-2"><legend className="px-1 text-xs font-bold">{item.name} · {item.category}</legend><label className="flex min-h-10 items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={!design.hiddenProductIds.includes(String(item.id))} onChange={(event) => setProductVisible(item, event.target.checked)} />Show this item in this layout</label><div className="flex items-center gap-2"><span className="text-xs text-[var(--muted)]">Position {position + 1}</span><button type="button" aria-label={`Move ${item.name} up`} disabled={position <= 0} onClick={() => reorderProduct(item, -1)} className="min-h-9 rounded border px-3 disabled:opacity-40">↑</button><button type="button" aria-label={`Move ${item.name} down`} disabled={position < 0 || position >= order.length - 1} onClick={() => reorderProduct(item, 1)} className="min-h-9 rounded border px-3 disabled:opacity-40">↓</button></div><label className={labelClass}>Displayed name<input className={fieldClass} value={content.name ?? item.name} onChange={(event) => updateProductOverride(item, { name: event.target.value })} /></label><label className={labelClass}>Displayed category<input className={fieldClass} value={content.category ?? item.category} onChange={(event) => updateProductOverride(item, { category: event.target.value })} /></label><label className={`${labelClass} sm:col-span-2`}>Displayed description<textarea className={fieldClass} rows={2} value={content.description ?? (item.description || "")} onChange={(event) => updateProductOverride(item, { description: event.target.value })} /></label><label className={labelClass}>Product image<input className={fieldClass} type="file" accept="image/png,image/jpeg,image/webp,.jpg,.jpeg" disabled={uploadingProductId === item.id} onChange={(event) => { const file = event.currentTarget.files?.[0] || null; event.currentTarget.value = ""; void uploadProductImage(item, file); }} /></label><div className="flex items-end gap-2"><span className="text-xs text-[var(--muted)]">{uploadingProductId === item.id ? "Uploading…" : content.imageUrl ? "Custom image saved for this layout" : "Using the restaurant menu image"}</span>{content.imageUrl && <button type="button" onClick={() => updateProductOverride(item, { imageUrl: "", originalPath: "", displayPath: "" })} className="min-h-9 rounded border px-2 text-xs">Restore menu image</button>}</div><p className="text-xs text-[var(--muted)]">Price Rs {Number(item.price).toLocaleString("en-PK")} · {item.is_available ? "Available" : "Unavailable"}. Native transparent PNG/WebP alpha is preserved.</p></fieldset>; }) : <p className="text-sm text-[var(--muted)]">The selected restaurant has no menu items available for editing.</p>}</div>{assetError && <p role="alert" className="mt-2 text-sm text-red-700">{assetError}</p>}</details>
    <details open className="rounded-xl border border-[var(--theme-border)] p-4"><summary className="cursor-pointer font-bold">Product presentation and motion</summary><div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <label className={labelClass}>Image ratio<select className={fieldClass} value={design.products.imageAspectRatio} onChange={(event) => updateProducts({ imageAspectRatio: event.target.value as GuestMenuDesignConfig["products"]["imageAspectRatio"] })}><option value="layout">Use layout default</option>{["4 / 3", "1 / 1", "16 / 9", "3 / 2"].map((ratio) => <option key={ratio}>{ratio}</option>)}</select></label>
      <label className={labelClass}>Image fit<select className={fieldClass} value={design.products.imageFit} onChange={(event) => updateProducts({ imageFit: event.target.value as GuestMenuDesignConfig["products"]["imageFit"] })}><option value="cover">Cover</option><option value="contain">Contain</option></select></label>
      <label className={labelClass}>Image position<select className={fieldClass} value={design.products.imagePosition} onChange={(event) => updateProducts({ imagePosition: event.target.value })}><option value="center">Center</option><option value="top">Top</option><option value="bottom">Bottom</option></select></label>
      <label className={labelClass}>Image treatment<select className={fieldClass} value={design.products.imageTreatment} onChange={(event) => updateProducts({ imageTreatment: event.target.value as GuestMenuDesignConfig["products"]["imageTreatment"] })}><option value="standard">Standard photo</option><option value="rounded">Rounded photo</option><option value="floating">Floating cutout style</option></select></label>
      <label className={labelClass}>Card radius<input className={fieldClass} type="range" min={0} max={40} value={design.products.radius} onChange={(event) => updateProducts({ radius: Number(event.target.value) })} /></label>
      <label className={labelClass}>Product spacing<input className={fieldClass} type="range" min={4} max={40} value={design.products.spacing} onChange={(event) => updateProducts({ spacing: Number(event.target.value) })} /></label>
      <label className={labelClass}>Product shadow<select className={fieldClass} value={design.products.shadow} onChange={(event) => { const shadow = event.target.value as GuestMenuDesignConfig["products"]["shadow"]; updateProducts({ shadow }); updateAppearance({ shadow }); }}><option value="none">None</option><option value="soft">Soft</option><option value="raised">Raised</option></select></label>
      <label className={labelClass}>Section/card radius<input className={fieldClass} type="range" min={0} max={48} value={design.appearance.borderRadius} onChange={(event) => updateAppearance({ borderRadius: Number(event.target.value) })} /></label>
      <label className={labelClass}>Section spacing<input className={fieldClass} type="range" min={4} max={64} value={design.appearance.sectionGap} onChange={(event) => updateAppearance({ sectionGap: Number(event.target.value) })} /></label>
      <label className={`${labelClass} flex items-center gap-2`}><input type="checkbox" checked={design.appearance.animationEnabled} onChange={(event) => updateAppearance({ animationEnabled: event.target.checked })} />Animations enabled</label>
      <label className={labelClass}>Animation<select className={fieldClass} value={design.appearance.animationStyle} onChange={(event) => updateAppearance({ animationStyle: event.target.value as GuestMenuDesignConfig["appearance"]["animationStyle"] })}><option value="fade">Fade</option><option value="lift">Lift</option><option value="none">None</option></select></label>
    </div></details>
    <details className="rounded-xl border border-[var(--theme-border)] p-4"><summary className="cursor-pointer font-bold">Food images and placement</summary>
       <p className="mt-2 text-xs text-[var(--muted)]">The exact uploaded image is stored privately and used as the Guest Menu display image. Existing transparency is detected and preserved as a cutout; opaque images remain regular photos.</p>
      <label className={`${labelClass} mt-3`}>Choose food image<input className={fieldClass} type="file" accept="image/png,image/jpeg,image/webp,.jpg,.jpeg" disabled={uploadingImages || detectingTransparency || design.floatingFoods.length >= 8} onChange={(event) => { const file = event.target.files?.[0] || null; event.currentTarget.value = ""; void selectFoodImage(file); }} /></label>
      {detectingTransparency && <p role="status" className="mt-3 text-sm text-[var(--muted)]">Checking the image’s existing transparency…</p>}
      {previewUrl && <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-[var(--theme-border)] p-3"><div className="relative h-28 w-36 overflow-hidden rounded-lg bg-[linear-gradient(45deg,#ddd_25%,transparent_25%,transparent_75%,#ddd_75%),linear-gradient(45deg,#ddd_25%,#fff_25%,#fff_75%,#ddd_75%)] bg-[length:16px_16px] bg-[position:0_0,8px_8px]"><Image src={previewUrl} alt={displayMode === "cutout" ? "Native transparent image preview" : "Original food photo preview"} fill unoptimized className="object-contain" /></div><p className="text-sm">{displayMode === "cutout" ? "Native transparency preserved" : "Original photo selected"}<br /><span className="text-xs text-[var(--muted)]">Layout: {GUEST_MENU_LAYOUTS.find((layout) => layout.id === layoutId)?.name}</span></p></div>}
      <button type="button" disabled={!originalImage || !displayImage || detectingTransparency || uploadingImages || design.floatingFoods.length >= 8} onClick={() => void uploadFoodImages()} className="mt-3 min-h-10 rounded-lg border border-[var(--theme-border)] px-3 py-2 text-sm font-semibold disabled:opacity-50">{uploadingImages ? "Saving private original and display image…" : "Add image to draft"}</button>
      {assetError && <p role="alert" className="mt-2 text-sm text-red-700">{assetError}</p>}
      <p className="mt-2 text-xs text-[var(--muted)]">A cutout is placed automatically for the selected layout and can be adjusted below. A regular image is shown as a rectangular photo, never forced into the cutout treatment.</p>
      <button type="button" onClick={addFloatingImage} disabled={design.floatingFoods.length >= 8} className="mt-3 min-h-10 rounded-lg border border-[var(--theme-border)] px-3 py-2 text-sm font-semibold disabled:opacity-50">Add existing transparent image URL</button>
      {design.floatingFoods.map((food, index) => <div key={food.id} className="mt-3 grid min-w-0 gap-2 rounded-lg border border-[var(--theme-border)] p-3 sm:grid-cols-2 lg:grid-cols-4">
        <p className="self-end text-xs font-semibold">{food.displayMode === "photo" ? "Regular photo" : "Transparent cutout"}</p>
        <label className={labelClass}>Image URL<input className={fieldClass} value={food.url} onChange={(event) => update({ floatingFoods: design.floatingFoods.map((item, i) => i === index ? { ...item, url: event.target.value } : item) })} /></label>
        {food.displayMode !== "photo" && <><label className={labelClass}>Desktop X / Y<input className={fieldClass} value={`${food.x}, ${food.y}`} onChange={(event) => { const [x, y] = event.target.value.split(",").map(Number); if (Number.isFinite(x) && Number.isFinite(y)) update({ floatingFoods: design.floatingFoods.map((item, i) => i === index ? { ...item, x, y, placementMode: "manual" } : item) }); }} /></label><label className={labelClass}>Mobile X / Y<input className={fieldClass} value={`${food.mobileX}, ${food.mobileY}`} onChange={(event) => { const [mobileX, mobileY] = event.target.value.split(",").map(Number); if (Number.isFinite(mobileX) && Number.isFinite(mobileY)) update({ floatingFoods: design.floatingFoods.map((item, i) => i === index ? { ...item, mobileX, mobileY, placementMode: "manual" } : item) }); }} /></label><label className={labelClass}>Size / rotation<input className={fieldClass} value={`${food.size}, ${food.rotation}`} onChange={(event) => { const [size, rotation] = event.target.value.split(",").map(Number); if (Number.isFinite(size) && Number.isFinite(rotation)) update({ floatingFoods: design.floatingFoods.map((item, i) => i === index ? { ...item, size, rotation, placementMode: "manual" } : item) }); }} /></label><label className={labelClass}>Opacity<input className={fieldClass} type="range" min={5} max={100} value={food.opacity * 100} onChange={(event) => update({ floatingFoods: design.floatingFoods.map((item, i) => i === index ? { ...item, opacity: Number(event.target.value) / 100, placementMode: "manual" } : item) })} /></label><button type="button" onClick={() => update({ floatingFoods: design.floatingFoods.map((item, i) => i === index ? { ...item, ...getAutoFoodPlacement(layoutId) } : item) })} className="self-end text-sm font-semibold">Reset to {GUEST_MENU_LAYOUTS.find((layout) => layout.id === layoutId)?.name} placement</button></>}
        <button type="button" onClick={() => update({ floatingFoods: design.floatingFoods.filter((item) => item.id !== food.id) })} className="self-end text-sm font-bold text-red-700">Remove image</button>
      </div>)}
    </details>
  </div>;
}

function GuestMenuPreview({ theme, design, logoUrl, layoutId, restaurantName, items, Layout }: {
  theme: RestaurantTheme; design: GuestMenuDesignConfig; logoUrl: string; layoutId: GuestMenuLayoutId; restaurantName: string; items: GuestMenuItem[]; Layout: (props: { items: GuestMenuItem[]; restaurantName?: string; onOpen: (item: GuestMenuItem) => void; onQuickAdd: (item: GuestMenuItem) => void }) => ReactNode;
}) {
  const [selectedItem, setSelectedItem] = useState<GuestMenuItem | null>(null);
  const [selectedPrice, setSelectedPrice] = useState(0);
  const [selectedModifiers, setSelectedModifiers] = useState<number[]>([]);
  const [cart, setCart] = useState<Record<string, { item: GuestMenuItem; quantity: number; price: number }>>({});
  const [cartOpen, setCartOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState("All");
  const [search, setSearch] = useState("");
  const cartCount = Object.values(cart).reduce((sum, line) => sum + line.quantity, 0);
  const cartTotal = Object.values(cart).reduce((sum, line) => sum + line.price * line.quantity, 0);
  const selectedOptionRows = selectedItem?.modifier_groups?.flatMap((group) => group.options.filter((option) => selectedModifiers.includes(option.id))) || [];
  const selectedModifierTotal = selectedOptionRows.reduce((sum, option) => sum + option.price_delta, 0);
  const assetPlacement = getGuestMenuAssetPlacement(layoutId);
  const hasFloatingCutouts = design.floatingFoods.some((food) => food.displayMode !== "photo");
  const missingRequiredModifier = selectedItem?.modifier_groups?.some((group) => group.required && !group.options.some((option) => selectedModifiers.includes(option.id))) || false;
  const addToPreviewCart = (item: GuestMenuItem, price = priceAfterDiscount(Number(item.price), item.discount_percentage), lineKey = String(item.id)) => {
    setCart((current) => ({ ...current, [lineKey]: { item, price, quantity: (current[lineKey]?.quantity || 0) + 1 } }));
  };
  const presentation = GUEST_MENU_LAYOUTS.find((layout) => layout.id === layoutId)!.presentation;
  const variables = {
    ...themeVariables(theme),
    "--guest-page-bg": design.colors.page || theme.background,
    "--muted": design.colors.muted || theme.muted,
    "--guest-card-bg": design.colors.card || theme.surfaceRaised,
    "--guest-heading-color": design.colors.heading || theme.text,
    "--guest-body-color": design.colors.body || theme.text,
    "--guest-product-color": design.colors.product || theme.text,
    "--guest-price-color": design.colors.price || theme.accent,
    "--guest-design-border": design.colors.border || theme.border,
    "--guest-design-button": design.colors.button || theme.button,
    "--guest-design-button-text": design.colors.buttonText || theme.buttonText,
    "--guest-design-header-bg": design.colors.header || theme.surface,
    "--guest-design-accent": design.colors.accent || theme.accent,
    "--guest-nav-bg": design.colors.navigation || theme.surfaceRaised,
    "--guest-input-bg": design.colors.input || theme.surface,
    "--guest-font-heading": design.typography.headingFont === "system" ? "var(--theme-font)" : design.typography.headingFont,
    "--guest-font-body": design.typography.bodyFont === "system" ? "var(--theme-font)" : design.typography.bodyFont,
    "--guest-heading-size": `${design.typography.headingSize}px`,
    "--guest-section-heading-size": `${design.typography.sectionHeadingSize}px`,
    "--guest-product-name-size": `${design.typography.productNameSize}px`,
    "--guest-description-size": `${design.typography.descriptionSize}px`,
    "--guest-price-size": `${design.typography.priceSize}px`,
    "--guest-font-weight": design.typography.weight,
    "--guest-line-height": design.typography.lineHeight,
    "--guest-letter-spacing": `${design.typography.letterSpacing}px`,
    "--guest-design-radius": `${design.appearance.borderRadius}px`,
    "--guest-design-gap": `${design.appearance.sectionGap}px`,
    "--guest-product-radius": `${design.products.radius}px`,
    "--guest-product-gap": `${design.products.spacing}px`,
    "--guest-design-shadow": design.appearance.shadow === "raised" ? "0 12px 30px color-mix(in srgb, var(--guest-design-accent) 16%, transparent)" : design.appearance.shadow === "soft" ? "0 4px 16px color-mix(in srgb, var(--guest-design-accent) 10%, transparent)" : "none",
    "--guest-product-shadow": design.products.shadow === "raised" ? "0 12px 30px color-mix(in srgb, var(--guest-design-accent) 16%, transparent)" : design.products.shadow === "soft" ? "0 4px 16px color-mix(in srgb, var(--guest-design-accent) 10%, transparent)" : "none",
    "--guest-columns-mobile": presentation.mobileColumns,
    "--guest-columns-tablet": presentation.tabletColumns,
    "--guest-columns-desktop": presentation.desktopColumns,
    "--guest-image-aspect-ratio": design.products.imageAspectRatio === "layout" ? presentation.imageAspectRatio : design.products.imageAspectRatio,
    "--guest-image-fit": design.products.imageFit,
    "--guest-image-position": design.products.imagePosition,
    "--guest-card-radius": presentation.cardRadius,
    "--guest-motion-duration": presentation.motion,
    "--guest-category-style": presentation.categoryStyle,
  } as CSSProperties;
  const displayItems = items.map((item) => {
    const override = design.productOverrides[String(item.id)];
    return { ...item, ...(override?.name !== undefined ? { name: override.name } : {}), ...(override?.description !== undefined ? { description: override.description } : {}), ...(override?.category !== undefined ? { category: override.category } : {}), ...(override?.imageUrl ? { image_url: override.imageUrl } : {}) };
  });
  const hiddenProducts = new Set(design.hiddenProductIds);
  const productOrder = new Map(design.productOrder.map((id, index) => [id, index]));
  const orderedDisplayItems = displayItems.filter((item) => !hiddenProducts.has(String(item.id)));
  if (productOrder.size) orderedDisplayItems.sort((a, b) => (productOrder.get(String(a.id)) ?? Number.MAX_SAFE_INTEGER) - (productOrder.get(String(b.id)) ?? Number.MAX_SAFE_INTEGER));
  const categories = ["All", ...new Set(orderedDisplayItems.map((item) => item.category))].filter((category) => category === "All" || !design.categories.hidden.includes(category)).sort((a, b) => {
    if (a === "All") return -1;
    if (b === "All") return 1;
    const ai = design.categories.order.indexOf(a);
    const bi = design.categories.order.indexOf(b);
    return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi);
  });
  const visibleItems = orderedDisplayItems.filter((item) => (activeCategory === "All" || item.category === activeCategory) && `${item.name} ${item.description || ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <div className="mx-auto mt-5 w-full max-w-[430px] rounded-[2.5rem] border-[7px] border-slate-900 bg-slate-900 p-1 shadow-2xl">
   <div data-guest-layout={layoutId} className="guest-menu guest-layout-content relative max-h-[70vh] min-h-[36rem] overflow-y-auto overflow-x-hidden rounded-[2rem] p-3 sm:p-4" style={{ ...variables, color: design.colors.body || theme.text, background: design.colors.page || theme.background, borderColor: design.colors.border || theme.border, fontFamily: "var(--guest-font-body)", lineHeight: "var(--guest-line-height)", letterSpacing: "var(--guest-letter-spacing)", display:"flex", flexDirection:"column", gap:`${design.appearance.sectionGap}px` }}>
    {design.sectionOrder.map((sectionId) => {
      const section = design.sections[sectionId];
      if (!section.enabled || (sectionId !== "hero" && !presentation.visibleSections[sectionId])) return null;
      const sectionStyle = { background: section.background || (sectionId === "hero" ? design.colors.hero : sectionId === "products" ? design.colors.section : "") || "transparent", padding: `${section.spacing / 2}px`, textAlign: section.alignment, borderRadius: design.appearance.borderRadius } as CSSProperties;
      if (sectionId === "hero") return <header key={sectionId} className="relative isolate overflow-hidden border p-4" style={{ ...sectionStyle, borderColor: design.colors.border || theme.border, minHeight: hasFloatingCutouts ? `${Math.min(360, Math.max(190, assetPlacement.mobile.size * 1.6))}px` : undefined }}>
        {(design.brand.logoUrl || logoUrl) && <Image src={design.brand.logoUrl || logoUrl} alt={`${restaurantName} logo`} width={180} height={64} unoptimized style={{ width: `${design.brand.logoWidth}px`, height: "auto" }} className={`relative z-[2] mb-2 max-h-12 object-contain ${design.brand.logoAlignment === "center" ? "mx-auto" : ""}`} />}
        <p className="relative z-[2] text-[10px] font-bold uppercase tracking-[.18em]" style={{ color: theme.muted }}>{design.brand.tagline}</p>
        <h3 className="relative z-[2] mt-1 font-bold" style={{ fontSize: "var(--guest-heading-size)", color: "var(--guest-heading-color)", fontFamily:"var(--guest-font-heading)" }}>{design.brand.heroHeading || restaurantName}</h3>
        <p className="relative z-[2] mt-1 text-xs" style={{ color: "var(--guest-body-color)" }}>{design.brand.heroDescription}</p>
        <GuestMenuFoodAssets foods={design.floatingFoods} layoutId={layoutId} radius={design.appearance.borderRadius} />
      </header>;
      if (sectionId === "categories") return <section key={sectionId} style={sectionStyle}><h4 className="mb-1 font-bold" style={{fontSize:"var(--guest-section-heading-size)"}}>{section.title}</h4><p className="mb-2 text-xs">{section.description}</p><nav data-category-style={design.categories.style} aria-label="Menu categories preview" className="guest-category-nav flex gap-1.5 overflow-x-auto pb-1">{categories.map((category) => <button key={category} type="button" aria-pressed={activeCategory === category} onClick={() => setActiveCategory(category)} className={`guest-category-button shrink-0 rounded-full border px-3 py-1 text-xs font-semibold ${activeCategory === category ? "is-selected" : ""}`} style={{ borderColor: design.colors.border || theme.border }}>{category}</button>)}</nav></section>;
      if (sectionId === "search") return <section key={sectionId} style={sectionStyle}><h4 className="mb-1 font-bold" style={{fontSize:"var(--guest-section-heading-size)"}}>{section.title}</h4><p className="mb-2 text-xs">{section.description}</p><input aria-label="Search menu preview" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search dishes…" className="w-full rounded-xl border px-3 py-2 text-xs" style={{ borderColor: design.colors.border || theme.border, background: theme.surface }} /></section>;
      return <section key={sectionId} data-image-treatment={design.products.imageTreatment} style={sectionStyle}><h4 className="mb-1 font-bold" style={{fontSize:"var(--guest-section-heading-size)"}}>{section.title}</h4><p className="mb-3 text-xs">{section.description}</p>{visibleItems.length ? <Layout items={visibleItems} restaurantName={restaurantName} onOpen={(item) => { setSelectedItem(item); setSelectedPrice(priceAfterDiscount(Number(item.price), item.discount_percentage)); setSelectedModifiers([]); }} onQuickAdd={addToPreviewCart} /> : <div className="rounded-xl border p-10 text-center text-sm" style={{ background: theme.surface, borderColor: theme.border, color: theme.muted }}>{items.length ? "No dishes match this filter." : "No available menu items."}</div>}</section>;
    })}
    {cartOpen && <section className="rounded-xl border p-3" style={{ background: design.colors.card || theme.surfaceRaised, borderColor: design.colors.border || theme.border }}><div className="flex items-center justify-between"><h4 className="font-bold">Preview cart</h4><button type="button" onClick={() => setCartOpen(false)} aria-label="Close preview cart">×</button></div>{Object.entries(cart).map(([lineKey, line]) => <div key={lineKey} className="mt-2 flex items-center justify-between gap-2 text-xs"><span className="min-w-0 flex-1">{line.item.name}</span><div className="flex items-center gap-1"><button type="button" aria-label={`Remove one ${line.item.name}`} onClick={() => setCart((current) => { const next = { ...current }; if (next[lineKey].quantity <= 1) delete next[lineKey]; else next[lineKey] = { ...next[lineKey], quantity: next[lineKey].quantity - 1 }; return next; })} className="h-6 w-6 rounded-full border">−</button><span className="min-w-4 text-center">{line.quantity}</span><button type="button" aria-label={`Add one ${line.item.name}`} onClick={() => setCart((current) => ({ ...current, [lineKey]: { ...current[lineKey], quantity: current[lineKey].quantity + 1 } }))} className="h-6 w-6 rounded-full border">+</button></div><span>Rs {(line.price * line.quantity).toLocaleString("en-PK")}</span></div>)}<p className="mt-3 text-right text-sm font-bold">Total · Rs {cartTotal.toLocaleString("en-PK")}</p></section>}
    {selectedItem && <div role="dialog" aria-modal="true" aria-label={`${selectedItem.name} preview details`} className="absolute inset-2 z-30 flex items-end rounded-[1.75rem] bg-black/50 p-2">
      <section className="max-h-full w-full overflow-y-auto rounded-2xl border p-4 shadow-xl" style={{ background: design.colors.card || theme.surfaceRaised, borderColor: design.colors.border || theme.border }}>
        <div className="flex items-center justify-between gap-2"><h4 className="font-bold">{selectedItem.name}</h4><button type="button" aria-label="Close product preview" onClick={() => setSelectedItem(null)}>×</button></div>
        <p className="mt-1 text-xs">{selectedItem.description || selectedItem.category}</p>
        <div className="mt-3 flex flex-wrap gap-2">{[{ label: "Regular", price: selectedItem.price }, ...(selectedItem.price_medium == null ? [] : [{ label: "Medium", price: selectedItem.price_medium }]), ...(selectedItem.price_large == null ? [] : [{ label: "Large", price: selectedItem.price_large }]), ...(selectedItem.price_xl == null ? [] : [{ label: "XL", price: selectedItem.price_xl }])].map((variant) => <button key={variant.label} type="button" aria-pressed={selectedPrice === priceAfterDiscount(Number(variant.price), selectedItem.discount_percentage)} onClick={() => setSelectedPrice(priceAfterDiscount(Number(variant.price), selectedItem.discount_percentage))} className="rounded-full border px-3 py-1 text-xs" style={{ borderColor: design.colors.border || theme.border, background: selectedPrice === priceAfterDiscount(Number(variant.price), selectedItem.discount_percentage) ? theme.button : "transparent", color: selectedPrice === priceAfterDiscount(Number(variant.price), selectedItem.discount_percentage) ? theme.buttonText : theme.text }}>{variant.label} · Rs {priceAfterDiscount(Number(variant.price), selectedItem.discount_percentage).toLocaleString("en-PK")}</button>)}</div>
        {selectedItem.modifier_groups?.map((group) => <fieldset key={group.id} className="mt-3"><legend className="text-xs font-bold">{group.name}{group.required ? " · Required" : " · Optional"}</legend><div className="mt-1 flex flex-wrap gap-2">{group.options.map((option) => {
          const checked = selectedModifiers.includes(option.id);
          return <label key={option.id} className="flex items-center gap-1 rounded-lg border px-2 py-1 text-xs" style={{ borderColor: design.colors.border || theme.border }}><input type={group.selection_mode === "multiple" ? "checkbox" : "radio"} name={`preview-modifier-${group.id}`} checked={checked} onChange={() => setSelectedModifiers((current) => group.selection_mode === "multiple" ? checked ? current.filter((id) => id !== option.id) : [...current, option.id] : [...current.filter((id) => !group.options.some((entry) => entry.id === id)), option.id])} />{option.name}{option.price_delta ? ` (+Rs ${option.price_delta.toLocaleString("en-PK")})` : ""}</label>;
        })}</div></fieldset>)}
        <button type="button" disabled={missingRequiredModifier} onClick={() => { const modifierKey = selectedModifiers.slice().sort((a, b) => a - b).join("."); addToPreviewCart(selectedItem, selectedPrice + selectedModifierTotal, `${selectedItem.id}:${selectedPrice}:${modifierKey}`); setSelectedItem(null); }} className="mt-4 min-h-10 w-full rounded-xl px-3 py-2 text-sm font-bold disabled:opacity-50" style={{ background: design.colors.button || theme.button, color: design.colors.buttonText || theme.buttonText }}>Add to preview cart · Rs {(selectedPrice + selectedModifierTotal).toLocaleString("en-PK")}</button>
      </section>
    </div>}
    <button type="button" onClick={() => setCartOpen((open) => !open)} className="sticky bottom-0 z-20 mt-auto flex min-h-11 w-full items-center justify-between rounded-xl px-4 py-2 text-sm font-bold shadow-lg" style={{ background: design.colors.button || theme.button, color: design.colors.buttonText || theme.buttonText }}><span>Preview cart · {cartCount} item{cartCount === 1 ? "" : "s"}</span><span>Rs {cartTotal.toLocaleString("en-PK")}</span></button>
   </div>
  </div>;
}
