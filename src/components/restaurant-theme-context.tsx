"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { RESTAURANT_WORKSPACE_CHANGED_EVENT } from "@/components/restaurant-branding-context";
import { BUILT_IN_THEMES, DEFAULT_THEME_ID, isSupportedThemeColor, themeVariables, type RestaurantTheme } from "@/lib/restaurant-themes";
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

function isTheme(value: unknown): value is RestaurantTheme {
  if (!value || typeof value !== "object") return false;
  const candidate = value as RestaurantTheme;
  const colors = [candidate.primary, candidate.secondary, candidate.background, candidate.surfaceRaised, candidate.text, candidate.muted, candidate.accent, candidate.border, candidate.button, candidate.buttonText, candidate.hover, candidate.focus];
  return candidate.custom === true && /^custom-[a-z\d]+$/.test(candidate.id) && typeof candidate.name === "string" && candidate.name.length <= 40
    && ["system", "Arial", "Georgia", "Tahoma", "Trebuchet MS", "Verdana", "Times New Roman", "Courier New"].includes(candidate.font) && colors.every((color) => typeof color === "string" && isSupportedThemeColor(color))
    && typeof candidate.surface === "string" && (isSupportedThemeColor(candidate.surface) || candidate.surface === "rgba(255,255,255,.78)");
}

export function RestaurantThemeProvider({ children }: { children: ReactNode }) {
  const supabase = useMemo(() => createClient(), []);
  const loadVersion = useRef(0);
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
    try {
      const savedCustom = JSON.parse(localStorage.getItem(`restaurant-themes:${id}`) || "[]") as unknown;
      const customs = Array.isArray(savedCustom) ? savedCustom.filter(isTheme).slice(0, 20) : [];
      setCustomThemes(customs);
      const selectedId = localStorage.getItem(`restaurant-theme:${id}`);
      const selected = [...BUILT_IN_THEMES, ...customs].find((item) => item.id === selectedId);
      setActiveThemeState(selected || defaultTheme);
    } catch {
      setActiveThemeState(defaultTheme);
    }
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

  const setActiveTheme = useCallback((id: string) => {
    const selected = [...BUILT_IN_THEMES, ...customThemes].find((item) => item.id === id);
    if (!selected) return;
    setActiveThemeState(selected);
    if (restaurantId) localStorage.setItem(`restaurant-theme:${restaurantId}`, selected.id);
  }, [customThemes, restaurantId]);

  const saveCustomTheme = useCallback((theme: RestaurantTheme) => {
    if (!restaurantId) return;
    const next = [...customThemes.filter((item) => item.id !== theme.id), theme].slice(-20);
    setCustomThemes(next);
    localStorage.setItem(`restaurant-themes:${restaurantId}`, JSON.stringify(next));
    localStorage.setItem(`restaurant-theme:${restaurantId}`, theme.id);
    setActiveThemeState(theme);
  }, [customThemes, restaurantId]);

  const value = useMemo(() => ({ activeTheme, themes: [...BUILT_IN_THEMES, ...customThemes], tenantReady, setActiveTheme, saveCustomTheme }), [activeTheme, customThemes, tenantReady, setActiveTheme, saveCustomTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useRestaurantTheme() {
  return useContext(ThemeContext);
}
