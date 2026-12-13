"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import Image from "next/image";
import { createPortal } from "react-dom";
import { priceAfterDiscount } from "@/lib/menu-pricing";
import { useCartFlyAnimation } from "@/components/cart-fly-animation";
import { useRestaurantBranding } from "@/components/restaurant-branding-context";
import { guestMenuLayoutComponents } from "@/components/guest-menu-layouts";
import GuestMenuFoodAssets from "@/components/guest-menu-food-assets";
import { getGuestMenuAssetPlacement, getGuestMenuPresentation, isGuestMenuLayoutId, type GuestMenuLayoutId } from "@/lib/guest-menu-layouts";
import { resolveRestaurantTheme, themeVariables, type RestaurantTheme } from "@/lib/restaurant-themes";
import { DEFAULT_GUEST_MENU_DESIGN, normalizeGuestMenuDesignConfig, resolveGuestMenuLayoutDesign, type GuestMenuDesignConfig } from "@/lib/guest-menu-design";

type Item = {
  id: number;
  name: string;
  description: string | null;
  category: string;
  price: number;
  price_medium: number | null;
  price_large: number | null;
  price_xl: number | null;
  discount_percentage: number;
  image_url: string | null;
  is_available: boolean;
  deal_id?: number;
  bundle_items?: { id: number; name: string; quantity: number; price: number }[];
  deal_price?: number;
  modifier_groups?: { id: number; name: string; selection_mode: "single" | "multiple"; required: boolean; options: { id: number; name: string; price_delta: number }[] }[];
};

type CartLine = {
  item: Item;
  size: string;
  price: number;
  quantity: number;
  modifier_option_ids?: number[];
  modifier_summary?: string;
};

type GuestOrder = {
  order_number: string;
  status: string;
  created_at: string;
  estimated_minutes?: number | null;
  ready_at?: string | null;
  can_cancel?: boolean;
  items?: GuestOrderLine[];
};

type GuestOrderLine = {
  name: string;
  quantity: number;
  size: string;
  modifier_summary: string;
  unit_price: number;
};

const money = (n: number) => `Rs ${n.toLocaleString("en-PK")}`;

export default function GuestMenu({ token, sessionToken, sessionError = "", preview = false }: { token: string; sessionToken: string; sessionError?: string; preview?: boolean }) {
  const [activeLayout, setActiveLayout] = useState<GuestMenuLayoutId>("clean-cart");
  const [guestDesign, setGuestDesign] = useState<GuestMenuDesignConfig>(DEFAULT_GUEST_MENU_DESIGN);
  const [guestTheme, setGuestTheme] = useState<RestaurantTheme | null>(null);
  const presentation = getGuestMenuPresentation(activeLayout);
  const assetPlacement = getGuestMenuAssetPlacement(activeLayout);
  const hasFloatingCutouts = guestDesign.floatingFoods.some((food) => food.displayMode !== "photo");
  const layoutStyle = {
    "--guest-columns-mobile": presentation.mobileColumns,
    "--guest-columns-tablet": presentation.tabletColumns,
    "--guest-columns-desktop": presentation.desktopColumns,
    "--guest-image-aspect-ratio": guestDesign.products.imageAspectRatio === "layout" ? presentation.imageAspectRatio : guestDesign.products.imageAspectRatio,
    "--guest-card-radius": presentation.cardRadius,
    "--guest-motion-duration": presentation.motion,
    "--guest-category-style": presentation.categoryStyle,
    "--guest-page-bg": guestDesign.colors.page || guestTheme?.background || "var(--theme-page-background)",
    "--muted": guestDesign.colors.muted || guestTheme?.muted || "#65635d",
    "--guest-card-bg": guestDesign.colors.card || guestTheme?.surfaceRaised || "var(--theme-card-surface)",
    "--guest-heading-color": guestDesign.colors.heading || guestTheme?.text || "var(--foreground)",
    "--guest-body-color": guestDesign.colors.body || guestTheme?.text || "var(--foreground)",
    "--guest-product-color": guestDesign.colors.product || guestTheme?.text || "var(--foreground)",
    "--guest-price-color": guestDesign.colors.price || guestTheme?.accent || "var(--theme-accent)",
    "--guest-design-border": guestDesign.colors.border || guestTheme?.border || "var(--theme-border)",
    "--guest-design-button": guestDesign.colors.button || guestTheme?.button || "var(--theme-button)",
    "--guest-design-button-text": guestDesign.colors.buttonText || guestTheme?.buttonText || "var(--theme-button-text)",
    "--guest-design-header-bg": guestDesign.colors.header || guestTheme?.surface || "var(--theme-header-surface)",
    "--guest-design-accent": guestDesign.colors.accent || guestTheme?.accent || "var(--theme-accent)",
    "--guest-nav-bg": guestDesign.colors.navigation || guestTheme?.surfaceRaised || "var(--theme-nested-surface)",
    "--guest-input-bg": guestDesign.colors.input || guestTheme?.surface || "var(--theme-input-surface)",
    "--guest-image-position": guestDesign.products.imagePosition,
    "--guest-image-fit": guestDesign.products.imageFit,
    "--guest-font-heading": guestDesign.typography.headingFont === "system" ? "var(--theme-font)" : guestDesign.typography.headingFont,
    "--guest-font-body": guestDesign.typography.bodyFont === "system" ? "var(--theme-font)" : guestDesign.typography.bodyFont,
    "--guest-heading-size": `${guestDesign.typography.headingSize}px`,
    "--guest-section-heading-size": `${guestDesign.typography.sectionHeadingSize}px`,
    "--guest-product-name-size": `${guestDesign.typography.productNameSize}px`,
    "--guest-description-size": `${guestDesign.typography.descriptionSize}px`,
    "--guest-price-size": `${guestDesign.typography.priceSize}px`,
    "--guest-font-weight": guestDesign.typography.weight,
    "--guest-line-height": guestDesign.typography.lineHeight,
    "--guest-letter-spacing": `${guestDesign.typography.letterSpacing}px`,
    "--guest-design-radius": `${guestDesign.appearance.borderRadius}px`,
    "--guest-design-gap": `${guestDesign.appearance.sectionGap}px`,
    "--guest-product-radius": `${guestDesign.products.radius}px`,
    "--guest-product-gap": `${guestDesign.products.spacing}px`,
    "--guest-design-shadow": guestDesign.appearance.shadow === "raised" ? "0 12px 30px color-mix(in srgb, var(--guest-design-accent) 16%, transparent)" : guestDesign.appearance.shadow === "soft" ? "0 4px 16px color-mix(in srgb, var(--guest-design-accent) 10%, transparent)" : "none",
    "--guest-product-shadow": guestDesign.products.shadow === "raised" ? "0 12px 30px color-mix(in srgb, var(--guest-design-accent) 16%, transparent)" : guestDesign.products.shadow === "soft" ? "0 4px 16px color-mix(in srgb, var(--guest-design-accent) 10%, transparent)" : "none",
  } as CSSProperties;
  const { restaurantName } = useRestaurantBranding();
  const [guestRestaurantName, setGuestRestaurantName] = useState("");
  const guestThemeOriginalRef = useRef<{ themeId: string | undefined; colorScheme: string; variables: Record<string, string> } | null>(null);
  const [tableName, setTableName] = useState("");
  const tableLabel = tableName || "Visit";
  const [items, setItems] = useState<Item[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const cartTargetRef = useRef<HTMLButtonElement>(null);
  const guestCartDetailsRef = useRef<HTMLDetailsElement>(null);
  const selectedImageRef = useRef<HTMLImageElement>(null);
  const { flyToCart, cartFlyLayer } = useCartFlyAnimation(cartTargetRef);
  const [category, setCategory] = useState("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(sessionError);
  const [visitEnded, setVisitEnded] = useState(false);
  const [locationPermissionBlocked, setLocationPermissionBlocked] = useState(false);
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [locationRequired, setLocationRequired] = useState(false);
  const [cancelConfirm, setCancelConfirm] = useState(false);
  const [cancellingOrder, setCancellingOrder] = useState(false);

  // Item Detail Modal States
  const [selected, setSelected] = useState<Item | null>(null);
  const [size, setSize] = useState("");
  const [modalQty, setModalQty] = useState(1);
  const [selectedModifiers, setSelectedModifiers] = useState<Record<number, number[]>>({});

  // Order & Timer States
  const [order, setOrder] = useState<GuestOrder | null>(null);
  const [orderItemsExpanded, setOrderItemsExpanded] = useState(false);
  const [myOrderOpen, setMyOrderOpen] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [readyOrderStorageKey, setReadyOrderStorageKey] = useState<string | null>(null);
  const orderStorageKey = useMemo(
    () => `restaurant-guest-active-order:${token}:${sessionToken}`,
    [token, sessionToken]
  );
  const autoOpenedOrderRef = useRef<string | null>(null);

  const [helpOpen, setHelpOpen] = useState(false);
  const [requesting, setRequesting] = useState("");
  const [cartExpanded, setCartExpanded] = useState(false);

  const markVisitEnded = useCallback(() => {
    setVisitEnded(true);
    setCart([]);
    setOrder(null);
    setMyOrderOpen(false);
    setSecondsLeft(null);
    setHelpOpen(false);
    setSelected(null);
    setCancelConfirm(false);
    try { window.localStorage.removeItem(orderStorageKey); } catch { /* Ignore unavailable browser storage. */ }
  }, [orderStorageKey, setCancelConfirm, setHelpOpen, setMyOrderOpen]);

  useEffect(() => {
    if (sessionToken || sessionError) return;
    const previewQuery = preview ? "&preview=1" : "";
    window.location.replace(`/api/guest/start?token=${encodeURIComponent(token)}${previewQuery}`);
  }, [preview, sessionError, sessionToken, token]);

  useEffect(() => {
    if (!sessionToken || visitEnded) return;
    void (async () => {
      try {
        const key = `restaurant-guest-cart-retry:${token}:${sessionToken}`;
        const savedCart = window.sessionStorage.getItem(key);
        if (savedCart) {
          const parsed = JSON.parse(savedCart) as CartLine[];
          if (Array.isArray(parsed)) setCart(parsed);
          window.sessionStorage.removeItem(key);
        }
      } catch {
        // Continue with an empty cart if session storage is unavailable.
      }
    })();
  }, [sessionToken, token, visitEnded]);

  const loadMenu = useCallback(async () => {
    setLoading(true);
    setError("");
    if (!sessionToken || visitEnded) return;
    try {
      const response = await fetch(`/api/guest/menu?token=${encodeURIComponent(token)}&visit=${encodeURIComponent(sessionToken)}`, { cache: "no-store" });
      const data = await response.json();
      if (response.status === 410) {
        markVisitEnded();
        return;
      }
      if (!response.ok) throw new Error(data.error || "Could not open this table menu.");
      setTableName(data.table.name);
      setGuestRestaurantName(typeof data.restaurant_name === "string" && data.restaurant_name.trim() ? data.restaurant_name.trim() : restaurantName);
      const publicTheme = data.guest_theme as { theme_id?: unknown; custom_theme?: unknown } | null;
      setGuestTheme(publicTheme ? resolveRestaurantTheme(publicTheme.theme_id, publicTheme.custom_theme) : null);
      const nextDesign = normalizeGuestMenuDesignConfig(data.guest_design);
      if (!nextDesign.brand.logoUrl && typeof data.restaurant_logo_url === "string") nextDesign.brand.logoUrl = data.restaurant_logo_url;
      const nextLayout = isGuestMenuLayoutId(data.published_layout_id) ? data.published_layout_id : "clean-cart";
      setGuestDesign(resolveGuestMenuLayoutDesign(nextDesign, nextLayout));
      setActiveLayout(nextLayout);
      setItems(data.items || []);
      setLocationRequired(Boolean(data.location_required));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the menu.");
    } finally {
      setLoading(false);
    }
  }, [markVisitEnded, restaurantName, sessionToken, token, visitEnded]);

  useEffect(() => {
    void (async () => {
      await loadMenu();
    })();
  }, [loadMenu]);

  useEffect(() => {
    if (!guestTheme) return;
    const root = document.documentElement;
    const variables = themeVariables(guestTheme);
    if (!guestThemeOriginalRef.current) {
      guestThemeOriginalRef.current = {
        themeId: root.dataset.restaurantTheme,
        colorScheme: root.style.colorScheme,
        variables: Object.fromEntries(Object.keys(variables).map((key) => [key, root.style.getPropertyValue(key)])),
      };
    }
    root.dataset.restaurantTheme = guestTheme.id;
    for (const [key, value] of Object.entries(variables)) root.style.setProperty(key, value);
    const colorProbe = document.createElement("span");
    colorProbe.style.color = guestTheme.background;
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
    return () => {
      const original = guestThemeOriginalRef.current;
      if (!original) return;
      if (original.themeId) root.dataset.restaurantTheme = original.themeId;
      else delete root.dataset.restaurantTheme;
      for (const [key, value] of Object.entries(original.variables)) {
        if (value) root.style.setProperty(key, value);
        else root.style.removeProperty(key);
      }
      root.style.colorScheme = original.colorScheme;
    };
  }, [guestTheme]);

  const fetchSavedOrderStatus = useCallback(async (savedOrder: GuestOrder, qrToken: string, visitToken: string) => {
    try {
      const response = await fetch(
        `/api/guest/status?token=${encodeURIComponent(qrToken)}&visit=${encodeURIComponent(visitToken)}&order=${encodeURIComponent(savedOrder.order_number)}`,
        { cache: "no-store" }
      );
      if (response.status === 410) {
        markVisitEnded();
        return null;
      }
      if (!response.ok) return savedOrder;
      const latest = await response.json();
      if (["Completed", "Cancelled", "Served"].includes(latest.status)) {
        try { window.localStorage.removeItem(`restaurant-guest-active-order:${qrToken}:${visitToken}`); } catch { /* Ignore unavailable browser storage. */ }
        return null;
      }
      return { ...savedOrder, ...latest } as GuestOrder;
    } catch {
      return savedOrder;
    }
  }, [markVisitEnded]);

  // Keep the guest's active order through refreshes on this device and table QR.
  useEffect(() => {
    if (!sessionToken || visitEnded) return;
    let active = true;
    const restoreOrder = async () => {
      let restored: GuestOrder | null = null;
      let savedOrder: GuestOrder | null = null;
      try {
        const saved = window.localStorage.getItem(orderStorageKey);
        if (saved) {
          const parsed = JSON.parse(saved) as GuestOrder;
          if (parsed?.order_number && parsed?.status && parsed?.created_at) {
            savedOrder = parsed;
          } else {
            window.localStorage.removeItem(orderStorageKey);
          }
        }
      } catch {
        // Ignore malformed or unavailable browser storage.
      }

      try {
        const response = await fetch(`/api/guest/active-order?token=${encodeURIComponent(token)}&visit=${encodeURIComponent(sessionToken)}`, { cache: "no-store" });
        if (response.status === 410) {
          markVisitEnded();
          return;
        }
        if (response.ok) {
          const data = await response.json();
          restored = data.order || null;
          if (restored && savedOrder?.order_number === restored.order_number) {
            restored = { ...restored, items: savedOrder.items };
          }
          if (!restored) {
            try { window.localStorage.removeItem(orderStorageKey); } catch { /* Ignore unavailable browser storage. */ }
          }
        } else if (savedOrder) {
          restored = await fetchSavedOrderStatus(savedOrder, token, sessionToken);
        }
      } catch {
        if (savedOrder) restored = await fetchSavedOrderStatus(savedOrder, token, sessionToken);
      } finally {
        if (!active) return;
        if (visitEnded) return;
        if (restored) setOrder(restored);
        setReadyOrderStorageKey(orderStorageKey);
      }
    };

    void restoreOrder();
    return () => { active = false; };
  }, [fetchSavedOrderStatus, markVisitEnded, orderStorageKey, sessionToken, token, visitEnded]);

  useEffect(() => {
    if (!order || autoOpenedOrderRef.current === order.order_number) return;
    autoOpenedOrderRef.current = order.order_number;
    setMyOrderOpen(true);
  }, [order?.order_number]);

  useEffect(() => {
    if (readyOrderStorageKey !== orderStorageKey) return;
    try {
      if (!order || ["Completed", "Cancelled", "Served"].includes(order.status)) {
        window.localStorage.removeItem(orderStorageKey);
      } else {
        window.localStorage.setItem(orderStorageKey, JSON.stringify(order));
      }
    } catch {
      // The live order continues to work in memory if browser storage is unavailable.
    }
  }, [order, orderStorageKey, readyOrderStorageKey]);

  // A QR scan can discover orders placed by POS staff or another guest at this table.
  useEffect(() => {
    if (preview || !sessionToken || visitEnded) return;
    let active = true;
    const refreshTableOrder = async () => {
      try {
        const response = await fetch(`/api/guest/active-order?token=${encodeURIComponent(token)}&visit=${encodeURIComponent(sessionToken)}`, { cache: "no-store" });
        if (response.status === 410) {
          if (active) markVisitEnded();
          return;
        }
        if (!response.ok) return;
        const data = await response.json();
        if (!active || !data.order) return;
        setOrder((current) => current?.order_number === data.order.order_number
          ? { ...current, ...data.order }
          : data.order);
      } catch {
        // Retry on the next polling interval.
      }
    };
    void refreshTableOrder();
    const timer = window.setInterval(() => void refreshTableOrder(), 8000);
    return () => { active = false; window.clearInterval(timer); };
  }, [markVisitEnded, preview, sessionToken, token, visitEnded]);

  // Poll order status & kitchen-assigned prep time every 8 seconds
  useEffect(() => {
    if (!order || !sessionToken || visitEnded) return;
    const refresh = async () => {
      try {
        const response = await fetch(
          `/api/guest/status?token=${encodeURIComponent(token)}&visit=${encodeURIComponent(sessionToken)}&order=${encodeURIComponent(order.order_number)}`,
          { cache: "no-store" }
        );
        const data = await response.json();
        if (response.status === 410) {
          markVisitEnded();
          return;
        }
        if (response.ok) {
          if (data.status === "Completed") {
            try { window.localStorage.removeItem(orderStorageKey); } catch { /* Ignore unavailable browser storage. */ }
            setOrder((prev) => (prev ? { ...prev, ...data } : prev));
          } else if (["Cancelled", "Served"].includes(data.status)) {
            try { window.localStorage.removeItem(orderStorageKey); } catch { /* Ignore unavailable browser storage. */ }
            setOrder(null);
            setMyOrderOpen(false);
            setSecondsLeft(null);
          } else {
            setOrder((prev) => (prev ? { ...prev, ...data } : prev));
          }
        }
      } catch {
        // Silent retry on next interval
      }
    };
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [markVisitEnded, order?.order_number, orderStorageKey, sessionToken, token, visitEnded]);

  // Sync remaining seconds whenever kitchen updates ready_at or estimated_minutes
  useEffect(() => {
    const nextSeconds = (() => {
      if (!order) return null;
      if (order.status === "Ready" || order.status === "Completed" || order.status === "Served") return 0;
      if (order.ready_at) {
        return Math.max(0, Math.floor((new Date(order.ready_at).getTime() - Date.now()) / 1000));
      }
      if (typeof order.estimated_minutes === "number" && order.estimated_minutes > 0) {
        const targetMs = new Date(order.created_at).getTime() + order.estimated_minutes * 60 * 1000;
        return Math.max(0, Math.floor((targetMs - Date.now()) / 1000));
      }
      return null;
    })();
    void (async () => {
      setSecondsLeft(nextSeconds);
    })();
  }, [order?.ready_at, order?.estimated_minutes, order?.status, order?.created_at]);

  // Live 1-second countdown ticker
  useEffect(() => {
    if (secondsLeft === null || secondsLeft <= 0) return;
    const interval = window.setInterval(() => {
      setSecondsLeft((prev) => (prev !== null && prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [secondsLeft]);

  const categories = useMemo(() => {
    const menuCategories = Array.from(new Set(items.filter((item) => !item.deal_id).map((item) => item.category || "Other")))
      .filter((name) => name !== "Deals");
    return ["All", "Deals", ...menuCategories];
  }, [items]);
  const normalizedSearch = searchQuery.trim().toLocaleLowerCase();
  const shownItems = items.filter((item) => {
    const categoryMatches = category === "All" || (category === "Deals" ? Boolean(item.deal_id) : !item.deal_id && (item.category || "Other") === category);
    const searchMatches = !normalizedSearch || [item.name, item.description || "", item.category || ""].some((value) => value.toLocaleLowerCase().includes(normalizedSearch));
    return categoryMatches && searchMatches;
  });
  const total = cart.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const count = cart.reduce((sum, line) => sum + line.quantity, 0);
  const selectedModifierIds = selected ? Object.values(selectedModifiers).flat() : [];
  const selectedModifierOptions = selected?.modifier_groups?.flatMap((group) => group.options.filter((option) => selectedModifierIds.includes(option.id))) || [];
  const missingRequiredModifierGroup = selected?.modifier_groups?.find(
    (group) => group.required && !group.options.some((option) => selectedModifierIds.includes(option.id))
  );
  const selectedModifierExtra = selectedModifierOptions.reduce((sum, option) => sum + option.price_delta, 0);
  const selectedModifierSummary = selectedModifierOptions.map((option) => option.name).join(", ");
  const sizes = (item: Item) =>
    [
      { name: "Small", originalPrice: Number(item.price) },
      { name: "Medium", originalPrice: Number(item.price_medium || 0) },
      { name: "Large", originalPrice: Number(item.price_large || 0) },
      { name: "XL", originalPrice: Number(item.price_xl || 0) },
    ]
      .filter((s) => s.originalPrice > 0)
      .map((s) => ({ ...s, price: item.deal_price ?? priceAfterDiscount(s.originalPrice, item.discount_percentage) }));

  function quickAdd(item: Item) {
    if (!item.is_available) return;
    const itemSizes = sizes(item);
    if (itemSizes.length > 1 || item.modifier_groups?.length) {
      openItemDetail(item);
      return;
    }
    add(item, "", item.deal_price ?? priceAfterDiscount(Number(item.price), item.discount_percentage));
  }

  function openItemDetail(item: Item) {
    const itemSizes = sizes(item);
    setSelected(item);
    setModalQty(1);
    setSelectedModifiers({});
    setSize(itemSizes.length === 1 ? "" : itemSizes[0]?.name || "");
  }

  function add(item: Item, chosenSize: string, price: number, qty = 1, modifierIds: number[] = [], modifierSummary = "") {
    flyToCart(selectedImageRef.current, item.image_url, item.name);
    setCart((old) => {
      const key = [...modifierIds].sort((a,b) => a-b).join(",");
      const existing = old.find((line) => line.item.id === item.id && line.size === chosenSize && [...(line.modifier_option_ids || [])].sort((a,b) => a-b).join(",") === key);
      return existing
        ? old.map((line) => (line === existing ? { ...line, quantity: line.quantity + qty } : line))
        : [...old, { item, size: chosenSize, price, quantity: qty, modifier_option_ids: modifierIds, modifier_summary: modifierSummary }];
    });
    setSelected(null);
    setNotice(`${item.name} (${qty}) added to your order.`);
    window.setTimeout(() => setNotice(""), 2200);
  }

  function changeQuantity(itemId: number, itemSize: string, change: number, modifierIds: number[] = []) {
    const selectionKey = [...modifierIds].sort((a,b) => a-b).join(",");
    setCart((current) =>
      current
        .map((line) =>
          line.item.id === itemId && line.size === itemSize && [...(line.modifier_option_ids || [])].sort((a,b) => a-b).join(",") === selectionKey
            ? { ...line, quantity: line.quantity + change }
            : line
        )
        .filter((line) => line.quantity > 0)
    );
  }

  async function placeOrder() {
    if (!cart.length || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      let latitude: number | null = null;
      let longitude: number | null = null;
      if (locationRequired) {
        if (!navigator.geolocation) throw new Error("This browser cannot verify your location. Please ask a waiter to place the order.");
        const position = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(
            (location) => {
              setLocationPermissionBlocked(false);
              resolve(location);
            },
            (geoError) => {
              const denied = geoError.code === geoError.PERMISSION_DENIED;
              setLocationPermissionBlocked(denied);
              reject(new Error(denied
                ? "Your device or browser is not sharing your location."
                : "Could not get your location. Check that location services are on and try again."));
            },
            { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
          );
        });
        latitude = position.coords.latitude;
        longitude = position.coords.longitude;
      }
      const response = await fetch("/api/guest/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          sessionToken,
          latitude,
          longitude,
          items: cart.map((line) => line.item.deal_id
            ? { deal_id: line.item.deal_id, quantity: line.quantity }
            : { menu_item_id: line.item.id, quantity: line.quantity, size: line.size, modifier_option_ids: line.modifier_option_ids || [] }),
        }),
      });
      const data = await response.json();
      if (response.status === 410) {
        markVisitEnded();
        return;
      }
      if (!response.ok) {
        setError(data.error || "Could not send your order.");
      } else {
        const submittedItems: GuestOrderLine[] = cart.map((line) => ({
          name: line.item.name,
          quantity: line.quantity,
          size: line.size,
          modifier_summary: line.modifier_summary || "",
          unit_price: line.price,
        }));
        const priorItems = data.order.merged && order?.order_number === data.order.order_number
          ? order?.items || []
          : [];
        setCart([]);
        setCartExpanded(false);
        setOrder({
          ...data.order,
          status: data.order.status || "Pending",
          created_at: data.order.created_at || new Date().toISOString(),
          can_cancel: data.order.status === "Pending",
          items: [...priorItems, ...submittedItems],
        });
        setOrderItemsExpanded(false);
        setMyOrderOpen(true);
        setNotice(data.order.merged
          ? `Items added to order ${data.order.order_number}.`
          : `Order ${data.order.order_number} sent for staff review.`);
        window.setTimeout(() => setNotice(""), 3000);
      }
    } catch (orderError) {
      setError(orderError instanceof Error ? orderError.message : "Could not send your order.");
    } finally {
      setSubmitting(false);
    }
  }

  async function requestHelp(kind: string) {
    if (!sessionToken || visitEnded) return;
    setRequesting(kind);
    setError("");
    try {
      const response = await fetch("/api/guest/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, sessionToken, requestType: kind }),
      });
      const data = await response.json();
      if (response.status === 410) markVisitEnded();
      else if (!response.ok) setError(data.error || "Could not send your request.");
      else {
        setNotice("Your request was sent to the staff.");
        setHelpOpen(false);
        window.setTimeout(() => setNotice(""), 3000);
      }
    } catch {
      setError("Could not reach the restaurant. Check your connection and try again.");
    } finally {
      setRequesting("");
    }
  }

  async function cancelGuestOrder() {
    if (!order || !sessionToken || visitEnded || order.status !== "Pending" || !order.can_cancel || cancellingOrder) return;
    setCancellingOrder(true);
    setError("");
    try {
      const response = await fetch("/api/guest/cancel-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, sessionToken, orderNumber: order.order_number }),
      });
      const data = await response.json();
      if (response.status === 410) {
        markVisitEnded();
        return;
      }
      if (!response.ok) throw new Error(data.error || "This order can no longer be cancelled.");
      try { window.localStorage.removeItem(orderStorageKey); } catch { /* Ignore unavailable browser storage. */ }
      setOrder(null);
      setMyOrderOpen(false);
      setSecondsLeft(null);
      setCancelConfirm(false);
      setNotice("Your order was cancelled before staff approval.");
      window.setTimeout(() => setNotice(""), 3000);
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : "Could not cancel this order.");
    } finally {
      setCancellingOrder(false);
    }
  }

  function reloadAfterEnablingLocation() {
    try {
      if (cart.length) window.sessionStorage.setItem(`restaurant-guest-cart-retry:${token}:${sessionToken}`, JSON.stringify(cart));
    } catch {
      // Reload even if this browser does not allow session storage.
    }
    window.location.reload();
  }

  const formatTimer = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const remSecs = secs % 60;
    return `${String(mins).padStart(2, "0")}:${String(remSecs).padStart(2, "0")}`;
  };

  if (visitEnded) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--theme-page-background)] px-5 text-[var(--foreground)]">
        <section className="w-full max-w-md rounded-3xl border border-[var(--theme-border)]/25 bg-[var(--theme-card-surface)] p-7 text-center shadow-xl">
          <p className="text-xs font-bold uppercase tracking-[.2em] text-[var(--muted)]">{tableLabel}</p>
          <h1 className="mt-2 text-2xl font-black">This visit has ended</h1>
          <p className="mt-3 text-sm leading-6 text-[var(--muted)]">This menu can no longer view orders or send requests for this table. To order during a new visit, scan the table QR code again.</p>
        </section>
      </main>
    );
  }

  if (!sessionToken) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--theme-page-background)] px-5 text-[var(--foreground)]">
        <section role={sessionError ? "alert" : undefined} className="w-full max-w-md rounded-3xl border border-[var(--theme-border)]/25 bg-[var(--theme-card-surface)] p-7 text-center shadow-xl">
          <h1 className="text-xl font-black">{sessionError ? "Could not open this table" : "Opening your table menu…"}</h1>
          <p className="mt-3 text-sm leading-6 text-[var(--muted)]">{sessionError || "Connecting this page to the current table visit."}</p>
          {sessionError && <p className="mt-3 text-sm text-[var(--muted)]">Please ask a staff member for help, or scan the table QR again when the table is available.</p>}
        </section>
      </main>
    );
  }

  return (
    <main
      data-guest-layout={activeLayout}
      data-animation={guestDesign.appearance.animationEnabled && guestDesign.appearance.animationStyle !== "none" ? guestDesign.appearance.animationStyle : "off"}
      style={layoutStyle}
              className={`guest-menu min-h-screen bg-[var(--guest-page-bg)] px-2.5 text-[var(--guest-body-color)] sm:px-6 ${
        cart.length === 0 ? "pb-28" : cartExpanded ? "pb-72" : "pb-32"
      }`}
    >
      {cartFlyLayer}
      <div className="mx-auto max-w-5xl">
        {/* Sticky Header */}
        <header data-header-layout={guestDesign.brand.headerLayout} className="sticky top-0 z-20 -mx-2.5 border-b border-[var(--guest-design-border)]/50 bg-[var(--guest-design-header-bg)]/95 px-3 py-3.5 backdrop-blur sm:-mx-6 sm:px-6 sm:py-4" style={{ fontFamily: "var(--guest-font-body)" }}>
          <div className="mx-auto flex max-w-5xl flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className={`flex min-w-0 items-center gap-3 ${guestDesign.brand.logoAlignment === "center" ? "sm:justify-center" : ""}`}>
              {guestDesign.brand.headerLayout !== "hero" && guestDesign.brand.logoUrl && <Image src={guestDesign.brand.logoUrl} alt={`${guestRestaurantName || restaurantName} logo`} width={180} height={64} unoptimized className="max-h-14 shrink-0 object-contain" style={{ width: `${guestDesign.brand.logoWidth}px`, height: "auto" }} />}
              <div className="min-w-0">
              {preview && (
                <Link
                  href="/tables"
                  className="mb-1.5 inline-flex rounded-xl border border-[var(--theme-button)]/50 bg-[var(--theme-card-surface)] px-2.5 py-1.5 text-xs font-bold text-[var(--foreground)]"
                >
                  ← Back to Tables
                </Link>
              )}
              <p className="truncate text-[10px] font-semibold uppercase tracking-[.18em] text-[var(--muted)]/75 sm:text-xs">
                {guestRestaurantName || restaurantName} · Guest menu{preview ? " preview" : ""}
              </p>
              <h1 className="mt-0.5 font-black" style={{ fontSize: "var(--guest-heading-size)", color: "var(--guest-heading-color)", fontFamily: "var(--guest-font-heading)" }}>{guestDesign.brand.headerLayout === "brand" ? (guestRestaurantName || restaurantName) : "Menu"}</h1>
              <p className="text-xs text-[var(--muted)] sm:text-sm">{guestDesign.brand.headerLayout === "brand" ? guestDesign.brand.tagline : tableName ? `${tableName} · Dine in` : "Opening table…"}</p>
              </div>
            </div>

            <div className="flex min-w-0 items-center gap-2 sm:shrink-0">
              <button ref={cartTargetRef} type="button" aria-label={`Open cart, ${count} items`} onClick={() => {
                const panel = guestCartDetailsRef.current;
                if (!panel) return;
                panel.open = !panel.open;
                setCartExpanded(panel.open);
                if (panel.open) window.requestAnimationFrame(() => panel.scrollIntoView({ behavior: "smooth", block: "end" }));
              }} className="flex shrink-0 items-center gap-1.5 rounded-2xl border border-[var(--theme-button)]/45 bg-[var(--theme-card-surface)] px-3 py-2.5 text-sm font-black text-[var(--theme-primary)] shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
                <span aria-hidden="true">🛒</span><span className="tabular-nums">{count}</span>
              </button>
              {order && (
                <button
                  onClick={() => setMyOrderOpen(true)}
                  className="ros-touch-target flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-[var(--theme-button)] px-2.5 py-2.5 text-xs font-extrabold text-[var(--theme-button-text)] shadow-md sm:flex-none sm:px-4 sm:py-3 sm:text-sm"
                >
                  <span className="h-2 w-2 animate-pulse rounded-full bg-amber-300" />
                  <span className="whitespace-nowrap">My Order</span>
                  <span className="shrink-0 whitespace-nowrap rounded-lg bg-black/20 px-1.5 py-0.5 text-[10px] font-bold">
                    {order.status === "Pending" ? "In review" : order.status}
                  </span>
                  {secondsLeft !== null && secondsLeft > 0 && (
                    <span className="shrink-0 whitespace-nowrap rounded-lg bg-black/25 px-1.5 py-0.5 font-mono text-[11px]">
                      {formatTimer(secondsLeft)}
                    </span>
                  )}
                </button>
              )}
              <button
                onClick={() => setHelpOpen(true)}
                className="shrink-0 whitespace-nowrap rounded-2xl border border-[var(--theme-button)]/60 bg-[var(--theme-card-surface)] px-3 py-2.5 text-xs font-bold sm:px-4 sm:py-3 sm:text-sm"
              >
                Need help?
              </button>
            </div>
          </div>

        </header>

        {error && locationPermissionBlocked && locationRequired ? (
          <div role="alert" className="my-3 rounded-xl border border-amber-500/30 bg-amber-50 p-4 text-sm text-amber-950">
            <p className="font-bold">Turn on location to place this QR order</p>
            <p className="mt-2"><strong>iPhone:</strong> Settings → Privacy &amp; Security → Location Services → On. In Safari, set this website’s Location to Ask or Allow.</p>
            <p className="mt-1"><strong>Android:</strong> Phone Settings → Location → On. In Chrome, Site settings → Location → Allow.</p>
            <p className="mt-2 text-xs">A website can’t turn device location on for you. After changing the setting, return here and retry.</p>
            <button type="button" disabled={submitting} onClick={reloadAfterEnablingLocation} className="ros-touch-target mt-3 rounded-lg bg-[var(--theme-button)] px-3 py-2 text-xs font-bold text-[var(--theme-button-text)] disabled:opacity-50">I enabled location · Reload menu</button>
          </div>
        ) : error && (
          <p role="alert" className="my-3 rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-800">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="my-3 rounded-xl border border-green-400/30 bg-green-500/10 p-3 text-sm text-green-800">
            {notice}
          </p>
        )}

        {loading ? (
          <div className="py-20 text-center text-[var(--muted)]">Loading menu…</div>
        ) : items.length === 0 ? (
          <div className="py-20 text-center text-[var(--muted)]">No menu items are available right now.</div>
        ) : (
          <div className="guest-layout-content py-2" style={{ display: "flex", flexDirection: "column", gap: "var(--guest-design-gap)", fontFamily: "var(--guest-font-body)", textAlign: guestDesign.typography.alignment }}>
            {guestDesign.sectionOrder.map((section) => {
              const sectionDesign = guestDesign.sections[section];
              if (!sectionDesign.enabled) return null;
              if (section !== "hero" && !presentation.visibleSections[section]) return null;
              if (section === "hero") return <section key={section} className="guest-brand-hero relative isolate overflow-hidden border p-5 sm:p-7" style={{ background: sectionDesign.background || guestDesign.colors.hero || "var(--guest-design-header-bg)", borderColor: "var(--guest-design-border)", borderRadius: "var(--guest-design-radius)", paddingBlock: `${Math.max(12, sectionDesign.spacing)}px`, textAlign: sectionDesign.alignment, minHeight: hasFloatingCutouts ? `${Math.min(420, Math.max(210, assetPlacement.desktop.size * 1.08))}px` : undefined }}>
                {guestDesign.brand.logoUrl && <Image src={guestDesign.brand.logoUrl} alt={`${guestRestaurantName || restaurantName} logo`} width={180} height={64} unoptimized className={`relative z-[2] mb-3 max-h-16 object-contain ${guestDesign.brand.logoAlignment === "center" ? "mx-auto" : ""}`} style={{ width: `${guestDesign.brand.logoWidth}px`, height: "auto" }} />}
                <p className="relative z-[2] text-xs font-semibold text-[var(--muted)]">{guestDesign.brand.tagline}</p>
                <h2 className="relative z-[2] mt-2 font-black" style={{ fontSize: "var(--guest-heading-size)", color: "var(--guest-heading-color)", fontFamily: "var(--guest-font-heading)" }}>{guestDesign.brand.heroHeading}</h2>
                <p className="relative z-[2] mt-2 max-w-xl text-sm" style={{ color: "var(--guest-body-color)" }}>{guestDesign.brand.heroDescription}</p>
                <GuestMenuFoodAssets foods={guestDesign.floatingFoods} layoutId={activeLayout} radius={guestDesign.appearance.borderRadius} />
              </section>;
              if (section === "search") return <section key={section} style={{ background: sectionDesign.background || "transparent", padding: `${sectionDesign.spacing / 2}px`, textAlign: sectionDesign.alignment }}><h2 className="mb-2 font-bold" style={{ fontSize: "var(--guest-section-heading-size)" }}>{sectionDesign.title}</h2><p className="mb-3 text-xs text-[var(--muted)]">{sectionDesign.description}</p><label className="guest-menu-search flex min-h-11 items-center gap-2 rounded-2xl border border-[var(--guest-design-border)] px-3">
                <span className="sr-only">Search menu</span><span aria-hidden="true">⌕</span>
                <input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Search dishes…" className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none placeholder:text-[var(--muted)]" />
              </label></section>;
              if (section === "categories") return <section key={section} style={{ background: sectionDesign.background || "transparent", padding: `${sectionDesign.spacing / 2}px`, textAlign: sectionDesign.alignment }}><h2 className="mb-2 font-bold" style={{ fontSize: "var(--guest-section-heading-size)" }}>{sectionDesign.title}</h2><p className="mb-3 text-xs text-[var(--muted)]">{sectionDesign.description}</p><nav aria-label="Menu categories" data-category-style={guestDesign.categories.style || presentation.categoryStyle} className="guest-category-nav flex gap-1.5 overflow-x-auto pb-1 sm:gap-2">
                {categories.filter((entry) => !guestDesign.categories.hidden.includes(entry)).sort((a, b) => { const ai = guestDesign.categories.order.indexOf(a); const bi = guestDesign.categories.order.indexOf(b); return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi); }).map((entry) => <button key={entry} type="button" aria-pressed={category === entry} onClick={() => setCategory(entry)} className={`guest-category-button ros-touch-target shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold sm:px-4 sm:py-2 ${category === entry ? "is-selected" : ""}`}>{entry === "All" ? "All Menu" : entry}</button>)}
              </nav></section>;
              const Layout = guestMenuLayoutComponents[activeLayout];
              return <section key={section} id="guest-menu-items" data-image-treatment={guestDesign.products.imageTreatment} className="scroll-mt-36 py-1" style={{ background: sectionDesign.background || guestDesign.colors.section || "transparent", padding: `${sectionDesign.spacing / 2}px`, textAlign: sectionDesign.alignment, borderRadius: "var(--guest-design-radius)" }}>
                <h2 className="mb-1 font-bold" style={{ fontSize: "var(--guest-section-heading-size)", color: "var(--guest-heading-color)" }}>{sectionDesign.title}</h2><p className="mb-3 text-xs text-[var(--muted)]">{sectionDesign.description}</p>
                {shownItems.length ? <Layout items={shownItems} restaurantName={guestRestaurantName || restaurantName} onOpen={(item) => openItemDetail(item as Item)} onQuickAdd={(item) => quickAdd(item as Item)} /> : <div className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-card-surface)] px-4 py-12 text-center text-sm text-[var(--muted)]">{normalizedSearch ? "No dishes match your search." : "No dishes in this category."}</div>}
              </section>;
            })}
          </div>
        )}
      </div>

      {/* Bottom Cart Bar */}
      {cart.length > 0 &&
        createPortal(
          <aside className="guest-cart-panel fixed inset-x-2.5 bottom-2.5 z-30 mx-auto max-w-5xl rounded-3xl border border-[var(--theme-border)]/60 bg-[var(--theme-card-surface)] p-3.5 shadow-2xl shadow-black/40 sm:inset-x-3 sm:bottom-6 sm:p-4">
            <details ref={guestCartDetailsRef} onToggle={(event) => setCartExpanded(event.currentTarget.open)}>
              <summary className="cursor-pointer list-none">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-black sm:text-base">
                      Your order · {count} item{count === 1 ? "" : "s"}
                    </p>
                    <p className="text-xs text-[var(--muted)] sm:text-sm">{money(total)} · Tap to review</p>
                    {locationRequired && <p className="mt-1 text-[10px] text-[var(--muted)] sm:text-xs">Location is checked once when you place the order.</p>}
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      void placeOrder();
                    }}
                    disabled={submitting}
                    className="ros-touch-target rounded-2xl bg-[var(--theme-button)] px-4 py-2.5 text-sm font-black text-[var(--theme-button-text)] disabled:opacity-60 sm:px-5 sm:py-3"
                  >
                    {submitting ? "Sending…" : "Place Order"}
                  </button>
                </div>
              </summary>
              <div className="mt-3 max-h-44 space-y-2 overflow-y-auto border-t border-[var(--theme-border)]/15 pt-3">
                {cart.map((line) => (
                  <div key={`${line.item.id}-${line.size}-${(line.modifier_option_ids || []).join("-")}`} className="flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">
                        {line.item.name} {line.size && `(${line.size})`}
                        {line.modifier_summary && <span className="block text-xs text-[var(--muted)]">{line.modifier_summary}</span>}
                      </p>
                      <p className="text-xs text-[var(--muted)]">{money(line.price * line.quantity)}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        aria-label={`Remove one ${line.item.name}`}
                        onClick={() => changeQuantity(line.item.id, line.size, -1, line.modifier_option_ids || [])}
                        className="ros-touch-target flex items-center justify-center rounded-full border border-[var(--theme-button)]/50 font-black text-[var(--theme-primary)]"
                      >
                        −
                      </button>
                      <span className="min-w-5 text-center font-bold">{line.quantity}</span>
                      <button
                        type="button"
                        aria-label={`Add one ${line.item.name}`}
                        onClick={() => changeQuantity(line.item.id, line.size, 1, line.modifier_option_ids || [])}
                        className="ros-touch-target flex items-center justify-center rounded-full bg-[var(--theme-button)] font-black text-[var(--theme-button-text)]"
                      >
                        +
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </details>
          </aside>,
          document.body
        )}

      {/* Item Detail, Quantity & Order Modal */}
      {selected &&
        createPortal(
          <div
            onClick={() => setSelected(null)}
            className="viewport-modal-backdrop fixed inset-0 z-[90] flex items-center justify-center bg-black/70"
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="guest-item-detail-title"
              onClick={(e) => e.stopPropagation()}
              className="viewport-modal-panel guest-item-modal-panel w-full overflow-y-auto overscroll-contain rounded-3xl border border-[var(--theme-button)]/50 bg-[var(--theme-card-surface)] p-4 shadow-2xl sm:p-5"
              data-detail-layout={activeLayout}
              style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
            >
              <div className="relative mb-4 h-44 overflow-hidden rounded-2xl">
                {selected.image_url ? (
                  <Image ref={selectedImageRef} src={selected.image_url} alt={selected.name} fill sizes="(max-width: 640px) 100vw, 32rem" unoptimized loading="lazy" decoding="async" className="object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center bg-gradient-to-br from-[var(--theme-page-background-alt)] to-[var(--theme-page-background-alt)] text-5xl">
                    🍽️
                  </div>
                )}
                <button
                  onClick={() => setSelected(null)}
                  aria-label="Close"
                  className="ros-touch-target absolute right-2.5 top-2.5 flex items-center justify-center rounded-full bg-black/60 text-lg font-bold text-white"
                >
                  ×
                </button>
              </div>

              <p className="text-[11px] font-bold uppercase tracking-widest text-[var(--muted)]">{selected.category}</p>
              <h2 id="guest-item-detail-title" className="mt-0.5 text-2xl font-black text-[var(--foreground)]">
                {selected.name}
              </h2>

              {selected.description && (
                <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">{selected.description}</p>
              )}

              {/* Size Selector (only shown if multiple sizes exist) */}
              {sizes(selected).length > 1 && (
                <div className="mt-4">
                  <p className="text-xs font-bold uppercase tracking-widest text-[var(--muted)]">Choose a size</p>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {sizes(selected).map((s) => (
                      <button
                        key={s.name}
                        type="button"
                        onClick={() => setSize(s.name)}
                        className={`ros-touch-target rounded-xl border p-2.5 text-left transition ${
                          size === s.name
                            ? "border-[var(--theme-button)] bg-[var(--theme-button)] text-[var(--theme-button-text)]"
                            : "border-[var(--theme-border)]/20 bg-[var(--theme-page-background)] text-[var(--foreground)]"
                        }`}
                      >
                        <span className="block text-sm font-bold">{s.name}</span>
                        <span className={`text-xs font-bold ${size === s.name ? "text-[var(--theme-button-text)]" : "text-[var(--muted)]"}`}>
                          {money(s.price)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-4 space-y-3">{(selected.modifier_groups || []).map((group) => <fieldset key={group.id} className="rounded-xl border border-[var(--theme-border)]/20 bg-[var(--theme-page-background)] p-3"><legend className="px-1 text-sm font-bold">{group.name} · {group.required ? "Required" : "Optional"}</legend><div className="space-y-2">{group.options.map((option) => { const checked = (selectedModifiers[group.id] || []).includes(option.id); return <label key={option.id} className="ros-touch-target flex cursor-pointer items-center justify-between gap-3 rounded-lg bg-[var(--theme-nested-surface)] px-3 py-2 text-sm"><span className="flex items-center gap-2"><input type={group.selection_mode === "single" ? "radio" : "checkbox"} name={`guest-modifier-${group.id}`} checked={checked} onChange={(event) => setSelectedModifiers((current) => ({ ...current, [group.id]: group.selection_mode === "single" ? (event.target.checked ? [option.id] : []) : checked ? (current[group.id] || []).filter((id) => id !== option.id) : [...(current[group.id] || []), option.id] }))} />{option.name}</span><span className="font-semibold">{option.price_delta > 0 ? `+ ${money(option.price_delta)}` : "No extra charge"}</span></label>; })}</div></fieldset>)}</div>

              {/* Quantity Selector */}
              <div className="mt-5 flex items-center justify-between rounded-2xl border border-[var(--theme-border)]/20 bg-[var(--theme-page-background)] px-4 py-3">
                <span className="text-sm font-bold text-[var(--foreground)]">Quantity</span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setModalQty((q) => Math.max(1, q - 1))}
                    className="ros-touch-target flex items-center justify-center rounded-full border border-[var(--theme-button)]/60 bg-[var(--theme-nested-surface)] font-black text-[var(--foreground)]"
                  >
                    −
                  </button>
                  <span className="min-w-6 text-center text-base font-black">{modalQty}</span>
                  <button
                    type="button"
                    onClick={() => setModalQty((q) => q + 1)}
                    className="ros-touch-target flex items-center justify-center rounded-full bg-[var(--theme-button)] font-black text-[var(--theme-button-text)]"
                  >
                    +
                  </button>
                </div>
              </div>

              {/* Add to Order CTA */}
              {(() => {
                const itemSizes = sizes(selected);
                const activePrice =
                  itemSizes.length > 1
                    ? itemSizes.find((s) => s.name === size)?.price || 0
                    : selected.deal_price ?? priceAfterDiscount(Number(selected.price), selected.discount_percentage);
                const finalPrice = Number((activePrice + selectedModifierExtra).toFixed(2));
                const isDisabled = (itemSizes.length > 1 && !size) || Boolean(missingRequiredModifierGroup);
                const buttonLabel = itemSizes.length > 1 && !size
                  ? "Choose a size"
                  : missingRequiredModifierGroup
                    ? `Choose an option for ${missingRequiredModifierGroup.name}`
                  : selected.modifier_groups?.length
                    ? `Save selection · ${money(finalPrice * modalQty)}`
                    : `Add to Order · ${money(finalPrice * modalQty)}`;

                return (
                  <button
                    type="button"
                    disabled={isDisabled}
                    onClick={() => add(selected, itemSizes.length > 1 ? size : "", finalPrice, modalQty, selectedModifierIds, selectedModifierSummary)}
                    className="ros-touch-target mt-4 w-full rounded-2xl bg-[var(--theme-button)] py-3.5 text-sm font-black text-[var(--theme-button-text)] shadow-lg disabled:opacity-40"
                  >
                    {buttonLabel}
                  </button>
                );
              })()}
            </section>
          </div>,
          document.body
        )}

      {cart.length === 0 && <nav className={`guest-layout-bottom-nav guest-bottom-${activeLayout} fixed inset-x-4 bottom-3 z-40 mx-auto flex max-w-sm items-center justify-around rounded-full border p-2 shadow-xl sm:hidden`} aria-label="Guest menu navigation">
        <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} aria-label="Home"><span aria-hidden="true">{activeLayout === "chef-journey" ? "⌂" : "⌂"}</span><small>Home</small></button>
        <button type="button" onClick={() => document.getElementById("guest-menu-items")?.scrollIntoView({ behavior: "smooth", block: "start" })} aria-label="Browse menu"><span aria-hidden="true">{activeLayout === "culinary-magazine" ? "▤" : "☷"}</span><small>Menu</small></button>
        <button type="button" onClick={() => { setNotice("Choose a dish to start your order."); window.setTimeout(() => setNotice(""), 2500); }} aria-label="Cart"><span aria-hidden="true">🛒</span><small>Cart</small></button>
        <button type="button" onClick={() => setHelpOpen(true)} aria-label="Need help"><span aria-hidden="true">{activeLayout === "editorial-food" ? "♡" : "☺"}</span><small>Help</small></button>
      </nav>}

      {/* My Order Live Timer Modal */}
      {myOrderOpen &&
        order &&
        createPortal(
          <div
            onClick={() => { setMyOrderOpen(false); setCancelConfirm(false); }}
            className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 p-4"
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="my-order-title"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-3xl border border-[var(--theme-button)]/50 bg-[var(--theme-card-surface)] p-6 shadow-2xl"
            >
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-bold uppercase tracking-widest text-[var(--muted)]">
                    Order #{order.order_number} · {tableLabel}
                  </p>
                  <h2 id="my-order-title" className="mt-1 text-2xl font-black text-[var(--foreground)]">
                    {order.status === "Pending"
                      ? "Waiting for Review"
                      : order.status === "Preparing"
                      ? "Being Prepared"
                      : order.status === "Ready"
                      ? "Ready to Serve!"
                      : order.status}
                  </h2>
                </div>
                <button
                  onClick={() => { setMyOrderOpen(false); setCancelConfirm(false); }}
                  aria-label="Close"
                  className="rounded-full bg-[var(--theme-page-background)] px-3 py-1 font-bold text-[var(--foreground)]"
                >
                  ×
                </button>
              </div>

              {/* Live Kitchen Timer Display */}
              <div className="my-5 rounded-2xl border border-[var(--theme-border)]/30 bg-gradient-to-br from-[var(--theme-page-background-alt)] to-[var(--theme-page-background)] p-5 text-center">
                {order.status === "Completed" ? (
                  <>
                    <p className="text-xs font-bold uppercase tracking-widest text-[var(--theme-primary)]">Status</p>
                    <p className="mt-1 text-2xl font-black text-[var(--foreground)]">Order completed</p>
                    <p className="mt-1 text-xs text-[var(--muted)]">Thank you. Your order is complete.</p>
                  </>
                ) : order.status === "Ready" || order.status === "Served" ? (
                  <>
                    <p className="text-xs font-bold uppercase tracking-widest text-[var(--theme-primary)]">Status</p>
                    <p className="mt-1 text-2xl font-black text-[var(--foreground)]">Your order is ready!</p>
                    <p className="mt-1 text-xs text-[var(--muted)]">Our staff is bringing it to your table.</p>
                  </>
                ) : secondsLeft !== null && secondsLeft > 0 ? (
                  <>
                    <p className="text-xs font-bold uppercase tracking-widest text-[var(--muted)]">
                      Estimated Time Remaining
                    </p>
                    <p className="mt-2 font-mono text-4xl font-black tracking-tight text-[var(--theme-button)]">
                      {formatTimer(secondsLeft)}
                    </p>
                    <p className="mt-1 text-xs text-[var(--muted)]">Set by kitchen staff</p>
                  </>
                ) : secondsLeft === 0 ? (
                  <>
                    <p className="text-xs font-bold uppercase tracking-widest text-[var(--muted)]">Almost there</p>
                    <p className="mt-1 text-xl font-black text-[var(--foreground)]">Finishing up in kitchen…</p>
                  </>
                ) : (
                  <>
                    <p className="text-xs font-bold uppercase tracking-widest text-[var(--muted)]">Waiting for Kitchen</p>
                    <p className="mt-1 text-lg font-extrabold text-[var(--foreground)]">
                      Your order is waiting for restaurant staff review…
                    </p>
                    <p className="mt-1 text-xs text-[var(--muted)]">
                      Prep timer will appear here as soon as kitchen confirms.
                    </p>
                  </>
                )}
              </div>

              {/* Progress Bar */}
              <div className="h-2.5 overflow-hidden rounded-full bg-black/10">
                <div
                  className={`h-full rounded-full bg-[var(--theme-button)] transition-all duration-500 ${
                    order.status === "Pending"
                      ? "w-1/4"
                      : order.status === "Preparing"
                      ? "w-2/3"
                      : "w-full"
                  }`}
                />
              </div>

              <button
                type="button"
                onClick={() => setMyOrderOpen(false)}
                className="ros-touch-target mt-5 w-full rounded-2xl bg-[var(--theme-button)] py-3 text-sm font-black text-[var(--theme-button-text)]"
              >
                Continue Browsing Menu
              </button>
              <button
                type="button"
                onClick={() => setOrderItemsExpanded((expanded) => !expanded)}
                aria-expanded={orderItemsExpanded}
                className="mt-2 w-full rounded-xl px-3 py-2 text-xs font-bold text-[var(--theme-border)] underline decoration-[var(--theme-button)]/40 underline-offset-2 transition hover:bg-[var(--theme-button)]/10"
              >
                {orderItemsExpanded ? "Hide order items" : "View order items"}
              </button>
              {orderItemsExpanded && (
                <div className="mt-2 rounded-2xl border border-[var(--theme-button)]/20 bg-[var(--theme-page-background)] p-3" aria-label="Items in your order">
                  <p className="mb-2 text-sm font-black text-[var(--foreground)]">Items in your order</p>
                  {order.items?.length ? (
                    <ul className="space-y-2">
                      {order.items.map((item, index) => (
                        <li key={`${item.name}-${item.size}-${item.modifier_summary}-${index}`} className="flex justify-between gap-3 text-sm">
                          <span>
                            <span className="font-bold">{item.quantity} × {item.name}</span>
                            {item.size && <span className="block text-xs text-[var(--muted)]">{item.size}</span>}
                            {item.modifier_summary && <span className="block text-xs text-[var(--muted)]">{item.modifier_summary}</span>}
                          </span>
                          <span className="shrink-0 font-semibold">{money(item.unit_price * item.quantity)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-[var(--muted)]">Item details are unavailable for this earlier order on this device.</p>
                  )}
                </div>
              )}
              {order.status === "Pending" && order.can_cancel && (
                cancelConfirm ? (
                  <div className="mt-4 rounded-2xl border border-red-700/20 bg-red-50 p-3 text-center">
                    <p className="text-sm font-bold text-red-900">Cancel this order before staff approves it?</p>
                    <div className="mt-3 flex gap-2">
                      <button type="button" onClick={() => setCancelConfirm(false)} disabled={cancellingOrder} className="ros-touch-target flex-1 rounded-xl border border-[var(--theme-border)]/25 bg-[var(--theme-nested-surface)] px-3 py-2 text-sm font-bold text-[var(--theme-primary)]">Keep order</button>
                      <button type="button" onClick={() => void cancelGuestOrder()} disabled={cancellingOrder} className="ros-touch-target flex-1 rounded-xl bg-red-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-60">{cancellingOrder ? "Cancelling…" : "Confirm cancel"}</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => setCancelConfirm(true)} className="mt-3 w-full rounded-2xl border border-red-700/25 bg-red-50 py-2.5 text-sm font-bold text-red-800">Cancel order</button>
                )
              )}
            </section>
          </div>,
          document.body
        )}

      {/* Need Help Modal */}
      {helpOpen &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/70 p-4">
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="guest-help-title"
              className="my-auto w-full max-w-sm rounded-3xl border border-[var(--theme-button)]/40 bg-[var(--theme-card-surface)] p-6"
            >
              <p className="text-xs font-bold uppercase tracking-[.2em] text-[var(--muted)]">{tableLabel}</p>
              <h2 id="guest-help-title" className="mt-2 text-2xl font-black">
                Need something?
              </h2>
              <div className="mt-5 grid grid-cols-2 gap-3">
                {[
                  ["waiter", "Call waiter"],
                  ["water", "Water"],
                  ["napkins", "Napkins"],
                  ["bill", "Ask for bill"],
                ].map(([key, label]) => (
                  <button
                    disabled={!!requesting}
                    key={key}
                    onClick={() => void requestHelp(key)}
                    className="rounded-2xl border border-[var(--theme-button)]/35 bg-[var(--theme-page-background)] p-4 font-bold disabled:opacity-50"
                  >
                    {requesting === key ? "Sending…" : label}
                  </button>
                ))}
              </div>
              <button onClick={() => setHelpOpen(false)} className="mt-4 w-full rounded-xl p-3 text-sm text-[var(--muted)]">
                Close
              </button>
            </section>
          </div>,
          document.body
        )}
    </main>
  );
}
