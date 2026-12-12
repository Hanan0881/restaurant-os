"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { RESTAURANT_WORKSPACE_CHANGED_EVENT } from "@/components/restaurant-branding-context";
import { BUILT_IN_THEMES, DEFAULT_THEME_ID, isCustomRestaurantTheme, resolveRestaurantTheme, themeVariables, type RestaurantTheme } from "@/lib/restaurant-themes";
import { createClient } from "@/lib/supabase-browser";

type ThemeContextValue = {
  activeTheme: RestaurantTheme;
  themes: RestaurantTheme[];
  tenantReady: boolean;
  setActiveTheme: (id: string) => void;
  saveCustomTheme: (theme: RestaurantTheme) => void;
};

const defaultTheme = BUILT_IN_THEMES.find((item) => item.id === DEFAULT_THEME_ID) ?? BUILT_IN_THEMES[0];
const ThemeContext = createContext<ThemeContextValue>({
  activeTheme: defaultTheme,
  themes: BUILT_IN_THEMES,
  tenantReady: false,
  setActiveTheme: () => {},
  saveCustomTheme: () => {},
});

export function RestaurantThemeProvider({ children }: { children: ReactNode }) {
  const supabase = useMemo(() => createClient(), []);
  const loadVersion = useRef(0);
  const themeWriteQueue = useRef<Promise<void>>(Promise.resolve());
  const [restaurantId, setRestaurantId] = useState("");
  const [tenantReady, setTenantReady] = useState(false);
  const [activeTheme, setActiveThemeState] = useState(defaultTheme);
  const [customThemes, setCustomThemes] = useState<RestaurantTheme[]>([]);

  const loadTenantTheme = useCallback(async () => {
    const version = ++loadVersion.current;
    const { data, error } = await supabase.rpc("current_restaurant_id");
    if (version !== loadVersion.current) return;
    if (error || typeof data !== "string" || !data) {
      setTenantReady(true);
      return;
    }
    const id = data;
    setRestaurantId(id);
    let localCustoms: RestaurantTheme[] = [];
    let localSelection: RestaurantTheme | null = null;
    try {
      const savedCustom = JSON.parse(localStorage.getItem(`restaurant-themes:${id}`) || "[]") as unknown;
      localCustoms = Array.isArray(savedCustom) ? savedCustom.filter(isCustomRestaurantTheme).slice(0, 20) : [];
      setCustomThemes(localCustoms);
      const selectedId = localStorage.getItem(`restaurant-theme:${id}`);
      localSelection = [...BUILT_IN_THEMES, ...localCustoms].find((item) => item.id === selectedId) || null;
    } catch {
      localCustoms = [];
    }

    const { data: sharedThemeRow, error: sharedThemeError } = await supabase.from("restaurant_guest_themes")
      .select("theme_id, custom_theme")
      .eq("restaurant_id", id)
      .maybeSingle();
    if (version !== loadVersion.current) return;

    let selectedTheme = sharedThemeRow
      ? resolveRestaurantTheme(sharedThemeRow.theme_id, sharedThemeRow.custom_theme)
      : null;
    if (!sharedThemeRow && !sharedThemeError) {
      const initialTheme = localSelection || defaultTheme;
      const { error: seedError } = await supabase.from("restaurant_guest_themes").insert({
        restaurant_id: id,
        theme_id: initialTheme.id,
        custom_theme: initialTheme.custom ? initialTheme : null,
      });
      if (!seedError) {
        selectedTheme = initialTheme;
      } else {
        // Another staff device may have initialized the shared row at the same time.
        const { data: racedThemeRow } = await supabase.from("restaurant_guest_themes")
          .select("theme_id, custom_theme")
          .eq("restaurant_id", id)
          .maybeSingle();
        selectedTheme = racedThemeRow
          ? resolveRestaurantTheme(racedThemeRow.theme_id, racedThemeRow.custom_theme)
          : null;
      }
    }
    if (version !== loadVersion.current) return;

    const active = sharedThemeRow ? selectedTheme || defaultTheme : localSelection || defaultTheme;
    if (active.custom) {
      localCustoms = [...localCustoms.filter((theme) => theme.id !== active.id), active].slice(-20);
      setCustomThemes(localCustoms);
    }
    try {
      if (active.custom) localStorage.setItem(`restaurant-themes:${id}`, JSON.stringify(localCustoms));
      localStorage.setItem(`restaurant-theme:${id}`, active.id);
    } catch {
      // The shared restaurant theme remains available if this browser blocks local storage.
    }
    setActiveThemeState(active);
    if (version === loadVersion.current) setTenantReady(true);
  }, [supabase]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadTenantTheme(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadTenantTheme]);
  useEffect(() => {
    const refreshForWorkspaceChange = () => {
      setTenantReady(false);
      setRestaurantId("");
      setCustomThemes([]);
      void loadTenantTheme();
    };
    window.addEventListener(RESTAURANT_WORKSPACE_CHANGED_EVENT, refreshForWorkspaceChange);
    return () => window.removeEventListener(RESTAURANT_WORKSPACE_CHANGED_EVENT, refreshForWorkspaceChange);
  }, [loadTenantTheme]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.restaurantTheme = activeTheme.id;
    for (const [key, value] of Object.entries(themeVariables(activeTheme))) root.style.setProperty(key, value);
    const colorProbe = document.createElement("span");
    colorProbe.style.color = activeTheme.background;
    root.append(colorProbe);
    const channels = getComputedStyle(colorProbe).color.match(/[\d.]+/g)?.slice(0, 3).map(Number);
    colorProbe.remove();
    if (channels?.length === 3) {
      const luminance = channels.map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
      root.style.colorScheme = luminance < 0.42 ? "dark" : "light";
    }
  }, [activeTheme]);

  const persistSharedTheme = useCallback((restaurantId: string, selected: RestaurantTheme) => {
    const write = themeWriteQueue.current.catch(() => {}).then(async () => {
      try {
        const { error } = await supabase.from("restaurant_guest_themes").upsert({
          restaurant_id: restaurantId,
          theme_id: selected.id,
          custom_theme: selected.custom ? selected : null,
          updated_at: new Date().toISOString(),
        }, { onConflict: "restaurant_id" });
        if (error) console.error("Restaurant theme could not be synchronized.");
      } catch {
        console.error("Restaurant theme could not be synchronized.");
      }
    });
    themeWriteQueue.current = write;
  }, [supabase]);

  const setActiveTheme = useCallback((id: string) => {
    const selected = [...BUILT_IN_THEMES, ...customThemes].find((item) => item.id === id);
    if (!selected) return;
    setActiveThemeState(selected);
    if (restaurantId) {
      localStorage.setItem(`restaurant-theme:${restaurantId}`, selected.id);
      persistSharedTheme(restaurantId, selected);
    }
  }, [customThemes, persistSharedTheme, restaurantId]);

  const saveCustomTheme = useCallback((theme: RestaurantTheme) => {
    if (!restaurantId) return;
    const next = [...customThemes.filter((item) => item.id !== theme.id), theme].slice(-20);
    setCustomThemes(next);
    localStorage.setItem(`restaurant-themes:${restaurantId}`, JSON.stringify(next));
    localStorage.setItem(`restaurant-theme:${restaurantId}`, theme.id);
    setActiveThemeState(theme);
    persistSharedTheme(restaurantId, theme);
  }, [customThemes, persistSharedTheme, restaurantId]);

  const value = useMemo(() => ({ activeTheme, themes: [...BUILT_IN_THEMES, ...customThemes], tenantReady, setActiveTheme, saveCustomTheme }), [activeTheme, customThemes, tenantReady, setActiveTheme, saveCustomTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useRestaurantTheme() {
  return useContext(ThemeContext);
}
