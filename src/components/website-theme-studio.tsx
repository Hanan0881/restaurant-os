"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import PageHeading from "@/components/page-heading";
import { createClient } from "@/lib/supabase-browser";
import { BUILT_IN_THEMES, COLOR_FIELDS, CSS_FONT_NAMES, DEFAULT_THEME_ID, isCustomRestaurantTheme, normalizeCustomTheme, resolveRestaurantTheme, themeVariables, type RestaurantTheme } from "@/lib/restaurant-themes";

type Restaurant = { id: string; name: string; slug: string };
type AssignmentResponse = {
  restaurants: Restaurant[];
  selectedRestaurant?: Restaurant;
  assignments?: { dashboardTheme: { id: string; name: string; theme?: RestaurantTheme } | null };
  error?: string;
};

const draftKey = (restaurantId: string) => `restaurant-dashboard-theme-draft:${restaurantId}`;
const defaultTheme = BUILT_IN_THEMES.find((theme) => theme.id === DEFAULT_THEME_ID) || BUILT_IN_THEMES[0];
const customThemeKey = (restaurantId: string) => `restaurant-themes:${restaurantId}`;
type CustomThemeColors = Pick<RestaurantTheme, (typeof COLOR_FIELDS)[number]>;

function makeCustomThemeId() {
  return `custom-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function editableCustomColors(theme: RestaurantTheme): CustomThemeColors {
  return Object.fromEntries(COLOR_FIELDS.map((field) => [field, field === "surface" && theme.surface.startsWith("rgba(") ? "#FFFFFF" : theme[field]])) as CustomThemeColors;
}

function parseTheme(value: unknown): RestaurantTheme | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as RestaurantTheme;
  if (candidate.custom === true) return isCustomRestaurantTheme(candidate) ? candidate : null;
  return resolveRestaurantTheme(candidate.id, null);
}

export default function WebsiteThemeStudio() {
  const supabase = useMemo(() => createClient(), []);
  const requestId = useRef(0);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [restaurantId, setRestaurantId] = useState("");
  const [selectedRestaurant, setSelectedRestaurant] = useState<Restaurant | null>(null);
  const [liveTheme, setLiveTheme] = useState<RestaurantTheme | null>(null);
  const [draftTheme, setDraftTheme] = useState<RestaurantTheme | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [savingDraft, setSavingDraft] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [draftSaved, setDraftSaved] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [customThemeLibrary, setCustomThemeLibrary] = useState<RestaurantTheme[]>([]);
  const [editingCustomThemeId, setEditingCustomThemeId] = useState<string | null>(null);
  const [customThemeName, setCustomThemeName] = useState("");
  const [customThemeFont, setCustomThemeFont] = useState<RestaurantTheme["font"]>(defaultTheme.font);
  const [customThemeColors, setCustomThemeColors] = useState<CustomThemeColors>(() => editableCustomColors(defaultTheme));

  const accessToken = useCallback(async () => {
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !data.session?.access_token) throw new Error("Your Super Admin session has expired. Sign in again.");
    return data.session.access_token;
  }, [supabase]);

  const load = useCallback(async (selectedId?: string) => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError("");
    setNotice("");
    setConfirmPublish(false);
    setPreviewing(false);
    try {
      const token = await accessToken();
      const query = selectedId ? `?restaurantId=${encodeURIComponent(selectedId)}` : "";
      const response = await fetch(`/api/super-admin/design-management${query}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
      });
      const result = await response.json() as AssignmentResponse;
      if (!response.ok) throw new Error(result.error || "Could not load dashboard theme assignments.");
      if (currentRequest !== requestId.current) return;
      setRestaurants(result.restaurants || []);
      if (!selectedId) return;

      const restaurant = result.selectedRestaurant || result.restaurants?.find((item) => item.id === selectedId) || null;
      const assigned = parseTheme(result.assignments?.dashboardTheme?.theme);
      let savedDraft: RestaurantTheme | null = null;
      try {
        const parsed: unknown = JSON.parse(localStorage.getItem(draftKey(selectedId)) || "null");
        savedDraft = parseTheme(parsed);
      } catch { savedDraft = null; }
      setSelectedRestaurant(restaurant);
      setLiveTheme(assigned);
      setDraftTheme(savedDraft || assigned || defaultTheme);
      setDraftSaved(Boolean(savedDraft));
    } catch (loadError) {
      if (currentRequest === requestId.current) setError(loadError instanceof Error ? loadError.message : "Could not load dashboard themes.");
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => active ? load() : undefined);
    return () => { active = false; };
  }, [load]);

  const customThemes = useMemo(() => {
    const themes: RestaurantTheme[] = [...customThemeLibrary];
    if (liveTheme?.custom) themes.push(liveTheme);
    if (draftTheme?.custom) themes.push(draftTheme);
    return [...new Map(themes.map((theme) => [theme.id, theme])).values()];
  }, [customThemeLibrary, draftTheme, liveTheme]);
  const library = useMemo(() => [...BUILT_IN_THEMES, ...customThemes], [customThemes]);
  const previewTheme = previewing && draftTheme ? draftTheme : liveTheme || defaultTheme;

  function selectRestaurant(id: string) {
    setRestaurantId(id);
    setSelectedRestaurant(null);
    setLiveTheme(null);
    setDraftTheme(null);
    setCustomThemeLibrary([]);
    setEditingCustomThemeId(null);
    setCustomThemeName("");
    setDraftSaved(false);
    if (id) {
      try {
        const parsed: unknown = JSON.parse(localStorage.getItem(customThemeKey(id)) || "[]");
        setCustomThemeLibrary(Array.isArray(parsed) ? parsed.filter(isCustomRestaurantTheme).slice(0, 20) : []);
      } catch { setCustomThemeLibrary([]); }
    }
    if (id) void load(id);
    else { setLoading(false); setAssignmentEmpty(); }
  }

  function setAssignmentEmpty() {
    setError("");
    setNotice("");
    setConfirmPublish(false);
    setPreviewing(false);
  }

  function chooseTheme(theme: RestaurantTheme) {
    setDraftTheme(theme);
    setDraftSaved(false);
    setNotice("");
  }

  function saveDraft() {
    if (!restaurantId || !draftTheme) return;
    setSavingDraft(true);
    setError("");
    try {
      localStorage.setItem(draftKey(restaurantId), JSON.stringify(draftTheme));
      if (draftTheme.custom) {
        persistCustomThemes([...customThemeLibrary.filter((theme) => theme.id !== draftTheme.id), draftTheme]);
      }
      setDraftSaved(true);
      setNotice("Draft saved in this browser. It has not changed the live dashboard.");
    } catch {
      setError("Could not save the draft in this browser. Check available browser storage and try again.");
    } finally { setSavingDraft(false); }
  }

  function persistCustomThemes(themes: RestaurantTheme[]) {
    const next = themes.filter((theme) => theme.custom).slice(-20);
    localStorage.setItem(customThemeKey(restaurantId), JSON.stringify(next));
    setCustomThemeLibrary(next);
  }

  function editCustomTheme(theme: RestaurantTheme) {
    setEditingCustomThemeId(theme.id);
    setCustomThemeName(theme.name);
    setCustomThemeFont(theme.font);
    setCustomThemeColors(editableCustomColors(theme));
    setError("");
    setNotice("");
  }

  function saveCustomTheme() {
    if (!restaurantId) return;
    const normalized = normalizeCustomTheme(customThemeName, customThemeColors, customThemeFont);
    if (!normalized) { setError("Enter a theme name and valid supported colours for every field."); return; }
    const id = editingCustomThemeId || makeCustomThemeId();
    const customTheme = { ...normalized, id, custom: true };
    try {
      persistCustomThemes([...customThemeLibrary.filter((theme) => theme.id !== id), customTheme]);
      setDraftTheme(customTheme);
      setDraftSaved(false);
      setPreviewing(true);
      setEditingCustomThemeId(null);
      setCustomThemeName("");
      setNotice(`${customTheme.name} saved to this restaurant’s custom theme library. Preview it, then publish when ready.`);
      setError("");
    } catch { setError("Could not save this custom theme in this browser."); }
  }

  function duplicateCustomTheme(theme: RestaurantTheme) {
    const duplicate = { ...theme, id: makeCustomThemeId(), name: `${theme.name} Copy`.slice(0, 40), custom: true };
    try {
      persistCustomThemes([...customThemeLibrary, duplicate]);
      editCustomTheme(duplicate);
      setNotice(`${theme.name} duplicated. Rename or edit the copy before publishing.`);
    } catch { setError("Could not duplicate this custom theme."); }
  }

  function deleteCustomTheme(theme: RestaurantTheme) {
    if (!window.confirm(`Delete the saved custom theme “${theme.name}” from this restaurant’s local library?`)) return;
    if (liveTheme?.id === theme.id) { setError("This custom theme is currently live. Publish another theme for this restaurant before deleting it."); return; }
    try {
      persistCustomThemes(customThemeLibrary.filter((item) => item.id !== theme.id));
      if (draftTheme?.id === theme.id) { setDraftTheme(liveTheme || defaultTheme); setPreviewing(false); }
      if (editingCustomThemeId === theme.id) setEditingCustomThemeId(null);
      setNotice(`${theme.name} was deleted from the custom theme library.`);
      setError("");
    } catch { setError("Could not delete this custom theme."); }
  }

  async function publishTheme() {
    if (!restaurantId || !selectedRestaurant || !draftTheme) return;
    setPublishing(true);
    setError("");
    setNotice("");
    try {
      const token = await accessToken();
      const response = await fetch("/api/super-admin/design-management", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "website-theme", restaurantId, themeId: draftTheme.id,
          customTheme: draftTheme.custom ? draftTheme : null,
        }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not publish this dashboard theme.");
      setLiveTheme(draftTheme);
      setPreviewing(false);
      setDraftSaved(false);
      setConfirmPublish(false);
      try { localStorage.removeItem(draftKey(restaurantId)); } catch { /* Publishing is already complete on the server. */ }
      setNotice(`${draftTheme.name} is now live for ${selectedRestaurant.name}.`);
    } catch (publishError) {
      setError(publishError instanceof Error ? publishError.message : "Could not publish this dashboard theme.");
    } finally { setPublishing(false); }
  }

  return (
    <main className="min-h-screen px-4 py-6 text-[var(--foreground)] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <PageHeading title="Website Theme Studio" subtitle="Preview and publish a dashboard theme for a selected restaurant. Guest Menu themes remain independent." />

        <section className="ros-glass-card mt-5 rounded-2xl border border-[var(--theme-border)] p-5 sm:p-7">
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
            <label className="block text-sm font-semibold" htmlFor="website-theme-restaurant">Select restaurant
              <select id="website-theme-restaurant" value={restaurantId} onChange={(event) => selectRestaurant(event.target.value)} disabled={loading && restaurants.length === 0}
                className="mt-2 min-h-11 w-full rounded-xl border border-[var(--theme-border)] bg-[var(--theme-input-surface)] px-3 text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--theme-focus)] md:max-w-xl">
                <option value="">Choose an active restaurant…</option>
                {restaurants.map((restaurant) => <option key={restaurant.id} value={restaurant.id}>{restaurant.name}</option>)}
              </select>
            </label>
            {selectedRestaurant && <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-nested-surface)] px-4 py-3 text-sm">
              <span className="text-[var(--muted)]">Live assignment</span><p className="font-bold">{liveTheme?.name || "Not assigned"}</p>
              {!liveTheme && <p className="mt-1 text-xs text-[var(--muted)]">The dashboard currently uses its default theme.</p>}
            </div>}
          </div>
          {loading && <p role="status" className="mt-4 text-sm text-[var(--muted)]">Loading restaurants and assignments…</p>}
          {!loading && !error && restaurants.length === 0 && <p className="mt-4 text-sm text-[var(--muted)]">No active restaurants are available.</p>}
          {error && <p role="alert" className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm">{error}</p>}
          {notice && <p role="status" className="mt-4 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-nested-surface)] p-3 text-sm">{notice}</p>}
        </section>

        {restaurantId && !loading && selectedRestaurant && <>
          <section className="ros-glass-card mt-4 rounded-2xl border border-[var(--theme-border)] p-5 sm:p-7" aria-labelledby="theme-library-title">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div><h2 id="theme-library-title" className="text-lg font-bold">Theme library</h2><p className="mt-1 text-sm text-[var(--muted)]">Choose from registered themes and supported custom palettes.</p></div>
              <p className="text-sm text-[var(--muted)]">Selected draft: <span className="font-semibold text-[var(--foreground)]">{draftTheme?.name || "None"}</span>{draftSaved ? " · saved" : " · unsaved"}</p>
            </div>
            <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {library.map((theme) => <div key={theme.id} className="min-w-0">
                <ThemeCard theme={theme} selected={draftTheme?.id === theme.id} onSelect={() => chooseTheme(theme)} />
                {theme.custom && <div className="mt-2 flex flex-wrap gap-2"><button type="button" onClick={() => editCustomTheme(theme)} className="rounded-lg border border-[var(--theme-border)] px-2.5 py-1.5 text-xs font-semibold">Edit / Rename</button><button type="button" onClick={() => duplicateCustomTheme(theme)} className="rounded-lg border border-[var(--theme-border)] px-2.5 py-1.5 text-xs font-semibold">Duplicate</button><button type="button" onClick={() => deleteCustomTheme(theme)} className="rounded-lg border border-red-500/30 px-2.5 py-1.5 text-xs font-semibold text-red-700">Delete</button></div>}
              </div>)}
            </div>
            <details open className="mt-5 rounded-xl border border-[var(--theme-border)] p-4">
              <summary className="cursor-pointer font-bold">{editingCustomThemeId ? "Edit custom theme" : "Create a custom theme"}</summary>
              <p className="mt-2 text-sm text-[var(--muted)]">Custom palettes are saved in this browser’s restaurant-specific library. Publishing uses the protected Super Admin assignment endpoint.</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="block text-xs font-semibold text-[var(--muted)] sm:col-span-2">Theme name<input maxLength={40} value={customThemeName} onChange={(event) => setCustomThemeName(event.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-[var(--theme-border)] bg-[var(--theme-input-surface)] px-3 text-sm text-[var(--foreground)]" placeholder="My custom theme" /></label>
                <label className="block text-xs font-semibold text-[var(--muted)] sm:col-span-2">Font family<select value={customThemeFont} onChange={(event) => setCustomThemeFont(event.target.value as RestaurantTheme["font"])} className="mt-1 min-h-10 w-full rounded-lg border border-[var(--theme-border)] bg-[var(--theme-input-surface)] px-3 text-sm text-[var(--foreground)]">{CSS_FONT_NAMES.map((font) => <option key={font} value={font}>{font}</option>)}</select></label>
                {COLOR_FIELDS.map((field) => <label key={field} className="block text-xs font-semibold capitalize text-[var(--muted)]">{field.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}<span className="mt-1 flex min-h-10 items-center gap-2 rounded-lg border border-[var(--theme-border)] bg-[var(--theme-input-surface)] p-1.5"><input aria-label={`${field} color picker`} type="color" value={/^#[\da-f]{6}$/i.test(customThemeColors[field]) ? customThemeColors[field] : "#ffffff"} onChange={(event) => setCustomThemeColors((current) => ({ ...current, [field]: event.target.value }))} className="h-7 w-8 cursor-pointer rounded border-0 bg-transparent" /><input aria-label={`${field} color value`} value={customThemeColors[field]} onChange={(event) => setCustomThemeColors((current) => ({ ...current, [field]: event.target.value }))} className="min-w-0 flex-1 bg-transparent px-1 text-sm text-[var(--foreground)] outline-none" /></span></label>)}
              </div>
              <div className="mt-4 flex flex-wrap gap-2"><button type="button" onClick={saveCustomTheme} className="min-h-10 rounded-lg px-4 py-2 text-sm font-bold" style={{ background: "var(--theme-button)", color: "var(--theme-button-text)" }}>{editingCustomThemeId ? "Save theme changes" : "Save custom theme"}</button>{editingCustomThemeId && <button type="button" onClick={() => { setEditingCustomThemeId(null); setCustomThemeName(""); }} className="min-h-10 rounded-lg border border-[var(--theme-border)] px-4 py-2 text-sm font-semibold">Cancel edit</button>}</div>
            </details>
          </section>

          <section className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(18rem,.8fr)]">
            <div className="ros-glass-card rounded-2xl border border-[var(--theme-border)] p-5 sm:p-7">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div><h2 className="text-lg font-bold">Live preview</h2><p className="mt-1 text-sm text-[var(--muted)]">{previewing ? `Previewing ${draftTheme?.name}; the live assignment is unchanged.` : `Showing the currently assigned ${previewTheme.name} theme.`}</p></div>
                {previewing && <button type="button" onClick={() => setPreviewing(false)} className="rounded-lg border border-[var(--theme-border)] px-3 py-2 text-sm font-semibold hover:bg-[var(--theme-nav-hover-surface)]">Cancel preview</button>}
              </div>
              <DashboardPreview theme={previewTheme} />
            </div>

            <div className="ros-glass-card rounded-2xl border border-[var(--theme-border)] p-5 sm:p-7">
              <h2 className="text-lg font-bold">Draft and publish</h2>
              <p className="mt-1 text-sm text-[var(--muted)]">Drafts are saved in this browser. Publishing changes the selected restaurant’s live dashboard assignment.</p>
              <div className="mt-5 grid gap-2">
                <button type="button" disabled={!draftTheme} onClick={() => { setPreviewing(true); setNotice(""); }} className="min-h-11 rounded-xl border border-[var(--theme-border)] px-4 py-2.5 text-sm font-semibold hover:bg-[var(--theme-nav-hover-surface)] disabled:opacity-50">Preview selected theme</button>
                <button type="button" disabled={!draftTheme || savingDraft || draftSaved} onClick={saveDraft} className="min-h-11 rounded-xl border border-[var(--theme-border)] px-4 py-2.5 text-sm font-semibold hover:bg-[var(--theme-nav-hover-surface)] disabled:opacity-50">{savingDraft ? "Saving draft…" : draftSaved ? "Draft saved" : "Save Draft"}</button>
                <button type="button" disabled={!draftTheme || publishing} onClick={() => setConfirmPublish(true)} className="min-h-11 rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-50" style={{ background: "var(--theme-button)", color: "var(--theme-button-text)" }}>Publish theme</button>
              </div>
              {confirmPublish && <div role="dialog" aria-modal="true" aria-labelledby="publish-confirm-title" className="mt-4 rounded-xl border-2 border-[var(--theme-focus)] bg-[var(--theme-nested-surface)] p-4">
                <h3 id="publish-confirm-title" className="font-bold">Confirm live assignment</h3>
                <p className="mt-2 text-sm">Publish <strong>{draftTheme?.name}</strong> to <strong>{selectedRestaurant.name}</strong>?</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button type="button" disabled={publishing} onClick={() => void publishTheme()} className="min-h-10 rounded-lg px-3 py-2 text-sm font-bold disabled:opacity-50" style={{ background: "var(--theme-button)", color: "var(--theme-button-text)" }}>{publishing ? "Publishing…" : `Publish to ${selectedRestaurant.name}`}</button>
                  <button type="button" disabled={publishing} onClick={() => setConfirmPublish(false)} className="min-h-10 rounded-lg border border-[var(--theme-border)] px-3 py-2 text-sm font-semibold">Cancel</button>
                </div>
              </div>}
            </div>
          </section>
        </>}
      </div>
    </main>
  );
}

function ThemeCard({ theme, selected, onSelect }: { theme: RestaurantTheme; selected: boolean; onSelect: () => void }) {
  return <button type="button" onClick={onSelect} aria-pressed={selected} className="overflow-hidden rounded-xl border-2 text-left transition hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--theme-focus)]"
    style={{ borderColor: selected ? "var(--theme-focus)" : theme.border, background: theme.background, color: theme.text }}>
    <div className="h-3" style={{ background: `linear-gradient(90deg, ${theme.primary}, ${theme.accent}, ${theme.secondary})` }} />
    <div className="p-3">
      <div className="flex items-center justify-between gap-2"><span className="font-bold">{theme.name}</span>{selected && <span className="text-xs font-semibold">Selected</span>}</div>
      <div className="mt-3 flex gap-1.5" aria-hidden="true">{[theme.primary, theme.secondary, theme.accent, theme.background, theme.surfaceRaised].map((color, index) => <span key={`${theme.id}-${index}`} className="h-5 flex-1 rounded-md border" style={{ background: color, borderColor: theme.border }} />)}</div>
      <div className="mt-3 rounded-lg border p-2.5" style={{ background: theme.surfaceRaised, borderColor: theme.border }}>
        <div className="h-1.5 w-1/2 rounded-full" style={{ background: theme.primary }} /><div className="mt-2 h-1.5 w-4/5 rounded-full" style={{ background: theme.border }} />
        <span className="mt-2 inline-block rounded-md px-2 py-1 text-[10px] font-bold" style={{ background: theme.button, color: theme.buttonText }}>Sample button</span>
      </div>
    </div>
  </button>;
}

function DashboardPreview({ theme }: { theme: RestaurantTheme }) {
  const variables = themeVariables(theme) as CSSProperties;
  return <div className="mt-5 overflow-hidden rounded-xl border shadow-lg" style={{ ...variables, background: theme.background, borderColor: theme.border, color: theme.text, fontFamily: "var(--theme-font)" }}>
    <div className="grid min-h-64 sm:grid-cols-[9rem_minmax(0,1fr)]">
      <aside className="hidden border-r p-3 sm:block" style={{ background: `color-mix(in srgb, ${theme.surface} 86%, ${theme.primary})`, borderColor: theme.border }}>
        <p className="mb-4 rounded-lg px-2 py-2 text-xs font-bold" style={{ background: theme.primary, color: theme.buttonText }}>Restaurant OS</p>
        {[["Dashboard", true], ["Orders", false], ["Menu", false], ["Inventory", false]].map(([label, selected]) => <p key={String(label)} className="mb-1 rounded-lg px-2 py-1.5 text-xs" style={{ background: selected ? `color-mix(in srgb, ${theme.accent} 18%, ${theme.surfaceRaised})` : "transparent", color: selected ? theme.accent : theme.muted }}>{label}</p>)}
      </aside>
      <div className="min-w-0 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-[10px] uppercase tracking-widest" style={{ color: theme.muted }}>Workspace</p><h3 className="text-lg font-bold sm:text-xl">Today at a glance</h3></div><button type="button" className="rounded-lg px-3 py-2 text-xs font-bold" style={{ background: theme.button, color: theme.buttonText }}>New order</button></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border p-3" style={{ background: theme.surfaceRaised, borderColor: theme.border }}><p className="text-xs" style={{ color: theme.muted }}>Today’s sales</p><p className="mt-1 text-lg font-bold">Rs 24,850</p></div>
          <div className="rounded-xl border p-3" style={{ background: theme.surfaceRaised, borderColor: theme.border }}><p className="text-xs" style={{ color: theme.muted }}>Orders today</p><p className="mt-1 text-lg font-bold">18 orders</p></div>
          <div className="rounded-xl border p-3 sm:col-span-2" style={{ background: theme.surface, borderColor: theme.border }}><div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">Order #1042 · Table 4</span><span className="rounded-full px-2 py-1 text-xs font-semibold" style={{ background: `color-mix(in srgb, ${theme.accent} 16%, ${theme.surfaceRaised})`, color: theme.accent }}>Preparing</span></div><p className="mt-1 text-sm" style={{ color: theme.muted }}>2 items · Rs 1,250</p></div>
        </div>
      </div>
    </div>
  </div>;
}
