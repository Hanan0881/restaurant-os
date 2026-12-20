"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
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
  const guestRoute = usePathname().startsWith("/guest/");
  const supabase = useMemo(() => createClient(), []);
  const loadVersion = useRef(0);
  const [restaurantId, setRestaurantId] = useState("");
  const [tenantReady, setTenantReady] = useState(false);
  const [activeTheme, setActiveThemeState] = useState(defaultTheme);
  const [customThemes, setCustomThemes] = useState<RestaurantTheme[]>([]);

  const loadTenantTheme = useCallback(async () => {
    if (guestRoute) return;
    const version = ++loadVersion.current;
    const { data, error } = await supabase.rpc("current_restaurant_id");
    if (version !== loadVersion.current) return;
    if (error || typeof data !== "string" || !data) {
      setTenantReady(false);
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

    const { data: sharedThemeRow, error: themeError } = await supabase.from("restaurant_dashboard_themes")
      .select("theme_id, custom_theme")
      .eq("restaurant_id", id)
      .maybeSingle();
    if (version !== loadVersion.current) return;
    if (themeError) {
      setTenantReady(false);
      return;
    }

    const selectedTheme = sharedThemeRow
      ? resolveRestaurantTheme(sharedThemeRow.theme_id, sharedThemeRow.custom_theme)
      : null;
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
  }, [guestRoute, supabase]);

  useEffect(() => {
    let timer: number | undefined;
    const resetTheme = () => {
      ++loadVersion.current;
      setTenantReady(false);
      setRestaurantId("");
      setCustomThemes([]);
      setActiveThemeState(defaultTheme);
    };
    const scheduleLoad = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void loadTenantTheme(); }, 0);
    };
    const refreshForWorkspaceChange = () => { resetTheme(); scheduleLoad(); };
    const { data: listener } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        window.clearTimeout(timer);
        resetTheme();
      } else if (event === "SIGNED_IN" || event === "INITIAL_SESSION") {
        resetTheme();
        scheduleLoad();
      }
    });
    scheduleLoad();
    window.addEventListener(RESTAURANT_WORKSPACE_CHANGED_EVENT, refreshForWorkspaceChange);
    return () => {
      ++loadVersion.current;
      window.clearTimeout(timer);
      listener.subscription.unsubscribe();
      window.removeEventListener(RESTAURANT_WORKSPACE_CHANGED_EVENT, refreshForWorkspaceChange);
    };
  }, [loadTenantTheme, supabase]);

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

  const persistSharedTheme = useCallback(async (targetRestaurantId: string, selected: RestaurantTheme) => {
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (sessionError || !accessToken) throw new Error();
      const response = await fetch("/api/super-admin/design-management", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "website-theme",
          restaurantId: targetRestaurantId,
          themeId: selected.id,
          customTheme: selected.custom ? selected : null,
        }),
      });
      if (!response.ok) throw new Error();
    } catch {
      console.error("Restaurant theme assignment could not be synchronized.");
    }
  }, [supabase]);

  const setActiveTheme = useCallback((id: string) => {
    if (!tenantReady || !restaurantId) return;
    const selected = [...BUILT_IN_THEMES, ...customThemes].find((item) => item.id === id);
    if (!selected) return;
    setActiveThemeState(selected);
    if (restaurantId) {
      localStorage.setItem(`restaurant-theme:${restaurantId}`, selected.id);
      void persistSharedTheme(restaurantId, selected);
    }
  }, [customThemes, persistSharedTheme, restaurantId, tenantReady]);

  const saveCustomTheme = useCallback((theme: RestaurantTheme) => {
    if (!tenantReady || !restaurantId) return;
    const next = [...customThemes.filter((item) => item.id !== theme.id), theme].slice(-20);
    setCustomThemes(next);
    localStorage.setItem(`restaurant-themes:${restaurantId}`, JSON.stringify(next));
    localStorage.setItem(`restaurant-theme:${restaurantId}`, theme.id);
    setActiveThemeState(theme);
    void persistSharedTheme(restaurantId, theme);
  }, [customThemes, persistSharedTheme, restaurantId, tenantReady]);

  const value = useMemo(() => ({ activeTheme, themes: [...BUILT_IN_THEMES, ...customThemes], tenantReady, setActiveTheme, saveCustomTheme }), [activeTheme, customThemes, tenantReady, setActiveTheme, saveCustomTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useRestaurantTheme() {
  return useContext(ThemeContext);
}
