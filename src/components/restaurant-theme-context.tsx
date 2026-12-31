"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { RESTAURANT_WORKSPACE_CHANGED_EVENT } from "@/components/restaurant-branding-context";
import { BUILT_IN_THEMES, DEFAULT_THEME_ID, isCustomRestaurantTheme, resolveRestaurantTheme, themeVariables, type RestaurantTheme } from "@/lib/restaurant-themes";
import { createClient } from "@/lib/supabase-browser";
import { dashboardThemeKeys, dashboardThemeScope, type DashboardThemeScope } from "@/lib/dashboard-theme-scope";

type ThemeContextValue = {
  activeTheme: RestaurantTheme;
  themes: RestaurantTheme[];
  tenantReady: boolean;
  scope: DashboardThemeScope;
  setActiveTheme: (id: string) => void;
  saveCustomTheme: (theme: RestaurantTheme) => void;
};

const defaultTheme = BUILT_IN_THEMES.find((item) => item.id === DEFAULT_THEME_ID) ?? BUILT_IN_THEMES[0];
const ThemeContext = createContext<ThemeContextValue>({
  activeTheme: defaultTheme,
  themes: BUILT_IN_THEMES,
  tenantReady: false,
  scope: null,
  setActiveTheme: () => {},
  saveCustomTheme: () => {},
});

export function RestaurantThemeProvider({ children }: { children: ReactNode }) {
  const guestRoute = usePathname().startsWith("/guest/");
  const supabase = useMemo(() => createClient(), []);
  const loadVersion = useRef(0);
  const [scope, setScope] = useState<DashboardThemeScope>(null);
  const [initialized, setInitialized] = useState(false);
  const initializedRef = useRef(false);
  const lastUserId = useRef<string | null>(null);
  useEffect(() => { initializedRef.current = initialized; }, [initialized]);
  const [tenantReady, setTenantReady] = useState(false);
  const [activeTheme, setActiveThemeState] = useState(defaultTheme);
  const [customThemes, setCustomThemes] = useState<RestaurantTheme[]>([]);

  const loadTenantTheme = useCallback(async () => {
    if (guestRoute) { setInitialized(true); return; }
    const version = ++loadVersion.current;
    const { data: sessionData } = await supabase.auth.getSession();
    if (version !== loadVersion.current) return;
    const userId = sessionData.session?.user.id;
    lastUserId.current = userId ?? null;
    if (!userId) { setInitialized(true); return; }
    const { data, error } = await supabase.rpc("current_restaurant_id");
    if (version !== loadVersion.current) return;
    if (error) {
      setTenantReady(false);
      setInitialized(true);
      return;
    }
    let platformUserId: string | null = null;
    if (typeof data !== "string" || !data) {
      const { data: profile } = await supabase.from("staff_members")
        .select("is_super_admin").eq("user_id", userId).maybeSingle();
      if (version !== loadVersion.current) return;
      if (profile?.is_super_admin) platformUserId = userId;
    }
    const nextScope = dashboardThemeScope(typeof data === "string" ? data : null, platformUserId);
    if (!nextScope) { setInitialized(true); return; }
    const keys = dashboardThemeKeys(nextScope);
    let localCustoms: RestaurantTheme[] = [];
    let localSelection: RestaurantTheme | null = null;
    try {
      const savedCustom = JSON.parse(localStorage.getItem(keys.customs) || "[]") as unknown;
      localCustoms = Array.isArray(savedCustom) ? savedCustom.filter(isCustomRestaurantTheme).slice(0, 20) : [];
      setCustomThemes(localCustoms);
      const selectedId = localStorage.getItem(keys.selection);
      localSelection = [...BUILT_IN_THEMES, ...localCustoms].find((item) => item.id === selectedId) || null;
    } catch {
      localCustoms = [];
    }

    let sharedThemeRow: { theme_id: string; custom_theme: unknown } | null = null;
    let themeError: unknown = null;
    if (nextScope.kind === "restaurant") {
      const result = await supabase.from("restaurant_dashboard_themes")
        .select("theme_id, custom_theme")
        .eq("restaurant_id", nextScope.id)
        .maybeSingle();
      sharedThemeRow = result.data;
      themeError = result.error;
    }
    if (version !== loadVersion.current) return;
    if (themeError) {
      setTenantReady(false);
      setInitialized(true);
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
      if (active.custom) localStorage.setItem(keys.customs, JSON.stringify(localCustoms));
    } catch {
      // The shared restaurant theme remains available if this browser blocks local storage.
    }
    setActiveThemeState(active);
    setScope(nextScope);
    if (version === loadVersion.current) { setTenantReady(true); setInitialized(true); }
  }, [guestRoute, supabase]);

  useEffect(() => {
    let timer: number | undefined;
    const resetTheme = (showDefault = false) => {
      ++loadVersion.current;
      setTenantReady(false);
      setInitialized(showDefault);
      setScope(null);
      setCustomThemes([]);
      if (showDefault) setActiveThemeState(defaultTheme);
    };
    const scheduleLoad = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void loadTenantTheme(); }, 0);
    };
    const refreshForWorkspaceChange = () => { resetTheme(); scheduleLoad(); };
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        window.clearTimeout(timer);
        lastUserId.current = null;
        resetTheme(true);
      } else if (event === "SIGNED_IN" || event === "INITIAL_SESSION") {
        const sameUser = Boolean(initializedRef.current && session?.user.id && session.user.id === lastUserId.current);
        if (!sameUser) resetTheme();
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

  useLayoutEffect(() => {
    if (!initialized || guestRoute) return;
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
    root.dataset.themeReady = tenantReady ? "1" : "0";
    if (tenantReady && lastUserId.current) {
      try {
        const colors = JSON.stringify({ button: activeTheme.button, buttonText: activeTheme.buttonText });
        localStorage.setItem("ros-login-theme-v1:" + lastUserId.current, colors);
        localStorage.setItem("ros-login-theme-v1:last", colors);
      } catch { /* Storage may be unavailable. */ }
    }
    window.dispatchEvent(new Event("ros-theme-applied"));
  }, [activeTheme, initialized, guestRoute, tenantReady]);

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
    if (!tenantReady || !scope) return;
    const selected = [...BUILT_IN_THEMES, ...customThemes].find((item) => item.id === id);
    if (!selected) return;
    setActiveThemeState(selected);
    try { localStorage.setItem(dashboardThemeKeys(scope).selection, selected.id); } catch { /* Storage may be unavailable. */ }
    if (scope.kind === "restaurant") void persistSharedTheme(scope.id, selected);
  }, [customThemes, persistSharedTheme, scope, tenantReady]);

  const saveCustomTheme = useCallback((theme: RestaurantTheme) => {
    if (!tenantReady || !scope) return;
    const next = [...customThemes.filter((item) => item.id !== theme.id), theme].slice(-20);
    setCustomThemes(next);
    const keys = dashboardThemeKeys(scope);
    try {
      localStorage.setItem(keys.customs, JSON.stringify(next));
      localStorage.setItem(keys.selection, theme.id);
    } catch { /* Storage may be unavailable. */ }
    setActiveThemeState(theme);
    if (scope.kind === "restaurant") void persistSharedTheme(scope.id, theme);
  }, [customThemes, persistSharedTheme, scope, tenantReady]);

  const value = useMemo(() => ({ activeTheme, themes: [...BUILT_IN_THEMES, ...customThemes], tenantReady, scope, setActiveTheme, saveCustomTheme }), [activeTheme, customThemes, tenantReady, scope, setActiveTheme, saveCustomTheme]);
  return <ThemeContext.Provider value={value}>
    <div style={{ display: "contents", visibility: initialized || guestRoute ? undefined : "hidden" }}>{children}</div>
  </ThemeContext.Provider>;
}

export function useRestaurantTheme() {
  return useContext(ThemeContext);
}
