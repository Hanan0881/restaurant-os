"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/supabase-browser";

export const RESTAURANT_WORKSPACE_CHANGED_EVENT = "restaurant-workspace-changed";

export type RestaurantBranding = {
  restaurantName: string;
  restaurantLogoUrl: string;
  headingImageUrl: string;
  headingImageOpacity: number;
  refreshBranding: () => Promise<void>;
};

const defaultBranding: RestaurantBranding = {
  restaurantName: "Restaurant OS",
  restaurantLogoUrl: "",
  headingImageUrl: "",
  headingImageOpacity: 18,
  refreshBranding: async () => {},
};

const RestaurantBrandingContext = createContext<RestaurantBranding>(defaultBranding);

export function RestaurantBrandingProvider({ children }: { children: ReactNode }) {
  const guestRoute = usePathname().startsWith("/guest/");
  const supabase = useMemo(() => createClient(), []);
  const [restaurantName, setRestaurantName] = useState(defaultBranding.restaurantName);
  const [restaurantLogoUrl, setRestaurantLogoUrl] = useState("");
  const [headingImageUrl, setHeadingImageUrl] = useState("");
  const [headingImageOpacity, setHeadingImageOpacity] = useState(defaultBranding.headingImageOpacity);

  const refreshBranding = useCallback(async () => {
    if (guestRoute) return;
    const { data, error } = await supabase.rpc("restaurant_branding_for_app");
    const row = !error && data ? (Array.isArray(data) ? data[0] : data) : null;
    if (row) {
      setRestaurantName(typeof row.restaurant_name === "string" && row.restaurant_name.trim() ? row.restaurant_name.trim() : "Restaurant OS");
      setRestaurantLogoUrl(typeof row.receipt_logo_url === "string" ? row.receipt_logo_url : "");
      setHeadingImageUrl(typeof row.heading_background_image_url === "string" ? row.heading_background_image_url : "");
      const opacity = Number(row.heading_background_opacity);
      setHeadingImageOpacity(Number.isFinite(opacity) ? Math.max(0, Math.min(50, opacity)) : 18);
    }

    // Older deployed RPC definitions may not yet return receipt_logo_url.
    // The settings page already has access to this row, so use it as a fallback.
    if (!row || typeof row.receipt_logo_url !== "string" || !row.receipt_logo_url) {
      const { data: settings } = await supabase
        .from("restaurant_settings")
        .select("restaurant_name, receipt_logo_url, heading_background_image_url, heading_background_opacity")
        .maybeSingle();
      if (!settings) return;
      setRestaurantName(typeof settings.restaurant_name === "string" && settings.restaurant_name.trim() ? settings.restaurant_name.trim() : "Restaurant OS");
      setRestaurantLogoUrl(settings.receipt_logo_url || "");
      setHeadingImageUrl(settings.heading_background_image_url || "");
      const opacity = Number(settings.heading_background_opacity);
      setHeadingImageOpacity(Number.isFinite(opacity) ? Math.max(0, Math.min(50, opacity)) : 18);
    }
  }, [guestRoute, supabase]);

  useEffect(() => {
    void (async () => {
      await refreshBranding();
    })();
  }, [refreshBranding]);

  useEffect(() => {
    const refreshForWorkspaceChange = () => {
      setRestaurantName(defaultBranding.restaurantName);
      setRestaurantLogoUrl("");
      setHeadingImageUrl("");
      setHeadingImageOpacity(defaultBranding.headingImageOpacity);
      void refreshBranding();
    };
    window.addEventListener(RESTAURANT_WORKSPACE_CHANGED_EVENT, refreshForWorkspaceChange);
    return () => window.removeEventListener(RESTAURANT_WORKSPACE_CHANGED_EVENT, refreshForWorkspaceChange);
  }, [refreshBranding]);

  useEffect(() => {
    document.title = `${restaurantName} · Management System`;
  }, [restaurantName]);

  const value = useMemo(() => ({ restaurantName, restaurantLogoUrl, headingImageUrl, headingImageOpacity, refreshBranding }), [restaurantName, restaurantLogoUrl, headingImageUrl, headingImageOpacity, refreshBranding]);
  return <RestaurantBrandingContext.Provider value={value}>{children}</RestaurantBrandingContext.Provider>;
}

export function useRestaurantBranding() {
  return useContext(RestaurantBrandingContext);
}
