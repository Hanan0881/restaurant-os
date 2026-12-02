"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createClient } from "@/lib/supabase-browser";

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
  const supabase = useMemo(() => createClient(), []);
  const [restaurantName, setRestaurantName] = useState(defaultBranding.restaurantName);
  const [restaurantLogoUrl, setRestaurantLogoUrl] = useState("");
  const [headingImageUrl, setHeadingImageUrl] = useState("");
  const [headingImageOpacity, setHeadingImageOpacity] = useState(defaultBranding.headingImageOpacity);

  const refreshBranding = useCallback(async () => {
    const { data, error } = await supabase.rpc("restaurant_branding_for_app");
    if (error || !data) return;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return;
    setRestaurantName(typeof row.restaurant_name === "string" && row.restaurant_name.trim() ? row.restaurant_name.trim() : "Restaurant OS");
    setRestaurantLogoUrl(typeof row.receipt_logo_url === "string" ? row.receipt_logo_url : "");
    setHeadingImageUrl(typeof row.heading_background_image_url === "string" ? row.heading_background_image_url : "");
    const opacity = Number(row.heading_background_opacity);
    setHeadingImageOpacity(Number.isFinite(opacity) ? Math.max(0, Math.min(50, opacity)) : 18);
  }, [supabase]);

  useEffect(() => {
    void refreshBranding();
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
