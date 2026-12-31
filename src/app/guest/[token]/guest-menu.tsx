"use client";

import HoldButton from "@/components/hold-button";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { createPortal } from "react-dom";
import { priceAfterDiscount } from "@/lib/menu-pricing";
import { useCartFlyAnimation } from "@/components/cart-fly-animation";
import { useRestaurantBranding } from "@/components/restaurant-branding-context";
import GuestMenuSkeleton from "@/components/guest-menu-skeleton";
import NextAgeAgencyGuestMenu from "@/components/next-age-agency-guest-menu";
import TortillaGuestMenu from "@/components/tortilla-guest-menu";
import { resolveRestaurantTheme, themeVariables, type RestaurantTheme } from "@/lib/restaurant-themes";
import { DEFAULT_GUEST_MENU_DESIGN, normalizeGuestMenuDesignConfig, type GuestMenuDesignConfig } from "@/lib/guest-menu-design";
import { ANTIGRAVITY_GUEST_MENU_LAYOUT_ID, normalizeGuestMenuLayoutId, type GuestMenuLayoutId } from "@/lib/guest-menu-layouts";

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
  description?: string;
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

function TableOccupiedScreen({ token, preview }: { token: string; preview: boolean }) {
  const [pin, setPin] = useState("");
  const [message, setMessage] = useState("");
  const [joining, setJoining] = useState(false);

  async function joinTable() {
    if (!/^[0-9]{4}$/.test(pin) || joining) return;
    setJoining(true);
    setMessage("");
    try {
      const response = await fetch("/api/guest/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, pin }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.ok && typeof body.visit === "string") {
        window.location.href = `/guest/${encodeURIComponent(token)}?visit=${encodeURIComponent(body.visit)}${preview ? "&preview=1" : ""}`;
        return;
      }
      setMessage(body.error || "Could not join this table. Please try again.");
    } catch {
      setMessage("Could not reach the server. Check your connection and try again.");
    }
    setJoining(false);
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--theme-page-background)] px-5 text-[var(--foreground)]">
      <section className="w-full max-w-md rounded-3xl border border-[var(--theme-border)]/25 bg-[var(--theme-card-surface)] p-7 text-center shadow-xl">
        <h1 className="text-xl font-black">This table is currently occupied</h1>
        <p className="mt-3 text-sm leading-6 text-[var(--muted)]">If you are dining with the guests seated here, enter the 4-digit table PIN shown on their menu, or order from their phone. Otherwise please ask a staff member.</p>
        <div className="mt-5 flex items-stretch justify-center gap-2">
          <input
            value={pin}
            onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 4))}
            onKeyDown={(event) => { if (event.key === "Enter") void joinTable(); }}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={4}
            aria-label="Table PIN"
            placeholder="0000"
            className="w-32 min-w-0 rounded-xl border border-[var(--theme-border)]/40 bg-transparent px-3 py-3 text-center text-2xl font-black tracking-[.3em] outline-none focus:border-[var(--theme-button)]"
          />
          <button type="button" disabled={pin.length !== 4 || joining} onClick={() => void joinTable()} className="rounded-full bg-[var(--theme-button)] px-5 py-3 font-semibold text-[var(--theme-button-text)] disabled:opacity-50">{joining ? "Joining…" : "Join table"}</button>
        </div>
        {message && <p role="alert" className="mt-3 text-sm font-semibold text-red-700">{message}</p>}
      </section>
    </main>
  );
}

function TablePinBadge({ token, sessionToken }: { token: string; sessionToken: string }) {
  const [pin, setPin] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/guest/pin?token=${encodeURIComponent(token)}&visit=${encodeURIComponent(sessionToken)}`, { cache: "no-store", signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => setPin(typeof body?.pin === "string" ? body.pin : null))
      .catch(() => undefined);
    return () => controller.abort();
  }, [token, sessionToken]);
  if (!pin) return null;
  return (
    <div className="pointer-events-none fixed bottom-3 left-3 z-40 rounded-full border border-black/10 bg-white/90 px-3 py-1.5 text-xs font-bold text-[#111113] shadow-md backdrop-blur" aria-label={`Table PIN ${pin}. Friends at this table can use it to join.`}>
      Table PIN: <span className="tracking-widest">{pin}</span>
    </div>
  );
}

export default function GuestMenu({ token, sessionToken, initialLayout, sessionError = "", preview = false }: { token: string; sessionToken: string; initialLayout?: { layout: GuestMenuLayoutId; columns: 2 | 3 | 4 }; sessionError?: string; preview?: boolean }) {
  const [guestDesign, setGuestDesign] = useState<GuestMenuDesignConfig>(DEFAULT_GUEST_MENU_DESIGN);
  const [publishedLayoutId, setPublishedLayoutId] = useState<GuestMenuLayoutId | undefined>(initialLayout?.layout);
  const [guestTheme, setGuestTheme] = useState<RestaurantTheme | null>(null);
  const { restaurantName } = useRestaurantBranding();
  const [retryCount, setRetryCount] = useState(0);
  const [guestRestaurantName, setGuestRestaurantName] = useState("");
  const [guestRestaurantLogoUrl, setGuestRestaurantLogoUrl] = useState("");
  const guestThemeOriginalRef = useRef<{ themeId: string | undefined; colorScheme: string; variables: Record<string, string> } | null>(null);
  const [tableName, setTableName] = useState("");
  const tableLabel = tableName || "Visit";
  const [items, setItems] = useState<Item[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const cartTargetRef = useRef<HTMLButtonElement>(null);
  const selectedImageRef = useRef<HTMLImageElement>(null);
  const { flyToCart, cartFlyLayer } = useCartFlyAnimation(cartTargetRef);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const menuRequestRef = useRef<AbortController | null>(null);
  const [error, setError] = useState(sessionError);
  const [visitEnded, setVisitEnded] = useState(false);
  const [locationPermissionBlocked, setLocationPermissionBlocked] = useState(false);
  const [notice, setNotice] = useState("");
  const [cartAnnouncement, setCartAnnouncement] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [locationRequired, setLocationRequired] = useState(false);
  const [cancelConfirm, setCancelConfirm] = useState(false);
  const [cancellingOrder, setCancellingOrder] = useState(false);

  // Item Detail Modal States
  const [selected, setSelected] = useState<Item | null>(null);
  const [size, setSize] = useState("");
  const [modalQty, setModalQty] = useState(1);
  const [selectedModifiers, setSelectedModifiers] = useState<Record<number, number[]>>({});
  const [itemDescription, setItemDescription] = useState("");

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
    if (!sessionToken || visitEnded) return;
    setLoading(true);
    setError("");
    menuRequestRef.current?.abort();
    const controller = new AbortController();
    menuRequestRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(`/api/guest/menu?token=${encodeURIComponent(token)}&visit=${encodeURIComponent(sessionToken)}`, { cache: "no-store", signal: controller.signal });
      const data = await response.json();
      if (menuRequestRef.current !== controller) return;
      if (response.status === 410) {
        markVisitEnded();
        return;
      }
      if (!response.ok) throw new Error(data.error || "Could not open this table menu.");
      setTableName(data.table.name);
      setGuestRestaurantName(typeof data.restaurant_name === "string" && data.restaurant_name.trim() ? data.restaurant_name.trim() : "Restaurant OS");
      setGuestRestaurantLogoUrl(typeof data.restaurant_logo_url === "string" ? data.restaurant_logo_url : "");
      const publicTheme = data.guest_theme as { theme_id?: unknown; custom_theme?: unknown } | null;
      setGuestTheme(publicTheme ? resolveRestaurantTheme(publicTheme.theme_id, publicTheme.custom_theme) : null);
      const nextDesign = normalizeGuestMenuDesignConfig(data.guest_design);
      if (!nextDesign.brand.logoUrl && typeof data.restaurant_logo_url === "string") nextDesign.brand.logoUrl = data.restaurant_logo_url;
      setGuestDesign(nextDesign);
      setPublishedLayoutId(normalizeGuestMenuLayoutId(typeof data.published_layout_id === "string" ? data.published_layout_id : null));
      setItems(data.items || []);
      setLocationRequired(Boolean(data.location_required));
    } catch (e) {
      if (menuRequestRef.current !== controller) return;
      setError(controller.signal.aborted ? "The menu took too long to load. Please try again." : e instanceof Error ? e.message : "Could not load the menu.");
    } finally {
      window.clearTimeout(timeout);
      if (menuRequestRef.current === controller) setLoading(false);
    }
  }, [markVisitEnded, sessionToken, token, visitEnded]);

  useEffect(() => {
    void retryCount;
    void (async () => {
      await loadMenu();
    })();
    return () => {
      const controller = menuRequestRef.current;
      menuRequestRef.current = null;
      controller?.abort();
    };
  }, [loadMenu, retryCount]);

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

  function quickAdd(item: Item, source: HTMLElement) {
    if (!item.is_available) return;
    if (item.deal_id) {
      add(item, "", item.deal_price ?? priceAfterDiscount(Number(item.price), item.discount_percentage), 1, [], "", source);
      return;
    }
    const itemSizes = sizes(item);
    if (itemSizes.length > 1 || item.modifier_groups?.length) {
      openItemDetail(item);
      return;
    }
    const onlySize = itemSizes[0];
    if (!onlySize) {
      setError(`${item.name} does not have a valid online price. Please ask restaurant staff for help.`);
      return;
    }
    add(item, onlySize.name === "Small" ? "" : onlySize.name, onlySize.price, 1, [], "", source);
  }

  function openItemDetail(item: Item) {
    const itemSizes = sizes(item);
    setSelected(item);
    setModalQty(1);
    setSelectedModifiers({});
    setItemDescription("");
    setSize(itemSizes.length === 1 ? "" : itemSizes[0]?.name || "");
  }

  function add(item: Item, chosenSize: string, price: number, qty = 1, modifierIds: number[] = [], modifierSummary = "", sourceElement?: HTMLElement, description = "") {
    flyToCart(sourceElement || selectedImageRef.current, item.image_url, item.name, guestDesign.brand.displayName || guestRestaurantName || restaurantName);
    setCart((old) => {
      const key = [...modifierIds].sort((a,b) => a-b).join(",");
      const existing = old.find((line) => line.item.id === item.id && line.size === chosenSize && (line.description || "") === description && [...(line.modifier_option_ids || [])].sort((a,b) => a-b).join(",") === key);
      return existing
        ? old.map((line) => (line === existing ? { ...line, quantity: line.quantity + qty } : line))
        : [...old, { item, size: chosenSize, price, quantity: qty, modifier_option_ids: modifierIds, modifier_summary: modifierSummary, description }];
    });
    setSelected(null);
    setCartAnnouncement(`${item.name} (${qty}) added to your order.`);
    window.setTimeout(() => setCartAnnouncement(""), 2200);
  }

  function changeQuantity(itemId: number, itemSize: string, change: number, modifierIds: number[] = [], description = "") {
    const selectionKey = [...modifierIds].sort((a,b) => a-b).join(",");
    setCart((current) =>
      current
        .map((line) =>
          line.item.id === itemId && line.size === itemSize && (line.description || "") === description && [...(line.modifier_option_ids || [])].sort((a,b) => a-b).join(",") === selectionKey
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
            ? { deal_id: line.item.deal_id, quantity: line.quantity, guest_description: line.description || "" }
            : { menu_item_id: line.item.id, quantity: line.quantity, size: line.size, modifier_option_ids: line.modifier_option_ids || [], guest_description: line.description || "" }),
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
          modifier_summary: [line.modifier_summary, line.description ? `Description: ${line.description}` : ""].filter(Boolean).join(" · "),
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

  const guestMenuHeaderActions = preview ? <Link href="/tables" className="btn-secondary">← Tables</Link> : null;
  const guestMenuHelpButton = <button type="button" className="guest-help-button" onClick={() => setHelpOpen(true)} aria-label="Get help for this table" title="Help"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg><span>Help</span></button>;
  const liveOrderPill = order && <button className="live-order-pill" type="button" onClick={() => setMyOrderOpen(true)}><span className="pulse-dot"/><span>Order · {order.status === "Pending" ? "In review" : order.status}</span><span className="pill-arrow">›</span></button>;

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

  if (!sessionToken && sessionError === "table_occupied") return <TableOccupiedScreen token={token} preview={preview} />;
  if (!sessionToken && !sessionError) return <GuestMenuSkeleton layout={publishedLayoutId} columns={initialLayout?.columns} />;
  if (!sessionToken) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--theme-page-background)] px-5 text-[var(--foreground)]">
        <section role={sessionError ? "alert" : undefined} className="w-full max-w-md rounded-3xl border border-[var(--theme-border)]/25 bg-[var(--theme-card-surface)] p-7 text-center shadow-xl">
          <h1 className="text-xl font-black">{sessionError ? "Could not open this table" : "Opening your table menu…"}</h1>
          <p className="mt-3 text-sm leading-6 text-[var(--muted)]">{sessionError || "Connecting this page to the current table visit."}</p>
          {sessionError && <p className="mt-3 text-sm text-[var(--muted)]">Please ask a staff member for help, or scan the table QR again when the table is available.</p>}
          {sessionError && <a className="mt-4 inline-block rounded-full bg-[var(--theme-button)] px-5 py-3 font-semibold text-[var(--theme-button-text)]" href={`/api/guest/start?token=${encodeURIComponent(token)}${preview ? "&preview=1" : ""}`}>Retry opening table</a>}
        </section>
      </main>
    );
  }

  // Keep the same full-page placeholder mounted until the menu is ready.
  // The route fallback is neutral while the server resolves the layout.
  if (loading) return <GuestMenuSkeleton layout={publishedLayoutId} columns={initialLayout?.columns} />;
  if (error && !items.length) return (
    <main className="guest-neutral-loading px-5 text-[var(--foreground)]">
      <section role="alert" className="max-w-md text-center">
        <h1 className="text-xl font-bold">Could not load the menu</h1>
        <p className="mt-3">{error}</p>
        <button type="button" className="mt-4 rounded-full bg-[var(--theme-button)] px-5 py-3 font-semibold text-[var(--theme-button-text)]" onClick={() => setRetryCount((count) => count + 1)}>Retry loading menu</button>
      </section>
    </main>
  );

  return (
    <main className="guest-menu min-h-screen bg-white px-0 text-[#111113]">
      {cartFlyLayer}
      {!preview && sessionToken && <TablePinBadge token={token} sessionToken={sessionToken} />}
      <p className="sr-only" role="status" aria-live="polite">{cartAnnouncement}</p>
      {error && locationPermissionBlocked && locationRequired ? (
        <div role="alert" className="mx-auto my-3 max-w-xl rounded-xl border border-amber-500/30 bg-amber-50 p-4 text-sm text-amber-950">
          <p className="font-bold">Turn on location to place this QR order</p>
          <p className="mt-2"><strong>iPhone:</strong> Settings → Privacy &amp; Security → Location Services → On. In Safari, set this website’s Location to Ask or Allow.</p>
          <p className="mt-1"><strong>Android:</strong> Phone Settings → Location → On. In Chrome, Site settings → Location → Allow.</p>
          <p className="mt-2 text-xs">A website can’t turn device location on for you. After changing the setting, return here and retry.</p>
          <button type="button" disabled={submitting} onClick={reloadAfterEnablingLocation} className="ros-touch-target mt-3 rounded-lg bg-[var(--theme-button)] px-3 py-2 text-xs font-bold text-[var(--theme-button-text)] disabled:opacity-50">I enabled location · Reload menu</button>
        </div>
      ) : error ? <p role="alert" className="mx-auto my-3 max-w-xl rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-800">{error}</p> : null}
      {notice && <p role="status" className="mx-auto my-3 max-w-xl rounded-xl border border-green-400/30 bg-green-500/10 p-3 text-sm text-green-800">{notice}</p>}
      {publishedLayoutId === ANTIGRAVITY_GUEST_MENU_LAYOUT_ID ? (
        <NextAgeAgencyGuestMenu
          items={items.filter((item) => !guestDesign.hiddenProductIds.includes(String(item.id)))}
          restaurantName={guestDesign.brand.displayName || guestRestaurantName || restaurantName}
          restaurantLogoUrl={guestRestaurantLogoUrl}
          tagline={guestDesign.brand.tagline}
          design={guestDesign}
          theme={guestTheme}
          tableName={tableName}
          search={searchQuery}
          onSearchChange={setSearchQuery}
          onOpenItem={(item) => openItemDetail(item as Item)}
          onQuickAdd={(item, source) => quickAdd(item as Item, source)}
          onQuickRemove={(item) => {
            const line = [...cart].reverse().find((entry) => entry.item.id === item.id);
            if (line) changeQuantity(line.item.id, line.size, -1, line.modifier_option_ids || [], line.description || "");
          }}
          getCartQuantity={(item) => cart.filter((line) => line.item.id === item.id).reduce((sum, line) => sum + line.quantity, 0)}
          headerActions={guestMenuHeaderActions}
          helpButton={guestMenuHelpButton}
          liveOrderPill={liveOrderPill}
        />
      ) : (
        <TortillaGuestMenu
          items={items.filter((item) => !guestDesign.hiddenProductIds.includes(String(item.id)))}
          restaurantName={guestDesign.brand.displayName || guestRestaurantName || restaurantName}
          restaurantLogoUrl={guestRestaurantLogoUrl}
          design={guestDesign}
          theme={guestTheme}
          tableName={tableName}
          search={searchQuery}
          onSearchChange={setSearchQuery}
          onOpenItem={(item) => openItemDetail(item as Item)}
          onQuickAdd={(item, source) => quickAdd(item as Item, source)}
          onSelectCategory={() => undefined}
          headerActions={guestMenuHeaderActions}
          helpButton={guestMenuHelpButton}
        />
      )}
      {!preview && <FloatingGuestCartButton count={count} targetRef={cartTargetRef} onOpen={() => setCartExpanded(true)} />}
      {createPortal(
        cartExpanded ? <div className="naa-modal-backdrop viewport-modal-backdrop naa-cart-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setCartExpanded(false); }}>
          <section className="naa-bottom-sheet naa-cart-sheet" role="dialog" aria-modal="true" aria-labelledby="naa-cart-title" style={{ display: "flex", visibility: "visible", opacity: 1, position: "relative", flexDirection: "column", width: "min(100%, 440px)", maxHeight: "calc(100dvh - max(32px, env(safe-area-inset-top) + env(safe-area-inset-bottom)))", background: "#fff", color: "#111113", zIndex: 1 }}>
            <div className="sheet-handle" />
            <div className="sheet-top-bar"><h3 id="naa-cart-title">Your Cart <span className="naa-cart-item-count">{count} {count === 1 ? "item" : "items"}</span></h3><button className="sheet-close-btn inline" type="button" onClick={() => setCartExpanded(false)} aria-label="Close cart">×</button></div>
            <div className="cart-scroll-body">
              {cart.length === 0 ? <div className="empty-state-box"><div className="emoji">🛍️</div><h3>Your cart is empty</h3><p>Add dishes from the menu for {tableName || "your table"}.</p><button className="btn-primary" type="button" onClick={() => setCartExpanded(false)}>Browse menu</button></div> : <>
                <div className="naa-ordering-for">Ordering for <strong>{tableName || "your table"}</strong></div>
                {cart.map((line) => <div key={`${line.item.id}-${line.size}-${(line.modifier_option_ids || []).join("-")}`} className="cart-item-row">
                  {line.item.image_url ? <img src={line.item.image_url} alt="" /> : <span className="naa-cart-placeholder">🍽️</span>}
                  <div className="cart-item-details"><div className="cart-item-name">{line.item.name}{line.size ? ` · ${line.size}` : ""}</div>{line.modifier_summary && <div className="cart-item-meta">{line.modifier_summary}</div>}{line.description && <div className="cart-item-meta">Description: {line.description}</div>}<div className="cart-item-price">{money(line.price * line.quantity)}</div></div>
                  <div className="qty-stepper"><button type="button" onClick={() => changeQuantity(line.item.id, line.size, -1, line.modifier_option_ids || [], line.description || "")} aria-label={`Remove one ${line.item.name}`}>−</button><span>{line.quantity}</span><button type="button" onClick={() => changeQuantity(line.item.id, line.size, 1, line.modifier_option_ids || [], line.description || "")} aria-label={`Add one ${line.item.name}`}>+</button></div>
                </div>)}
              </>}
              {locationRequired && cart.length > 0 && <p className="naa-location-note">Your location is checked when you place this table order.</p>}
            </div>
            {cart.length > 0 && <footer className="cart-footer"><div className="summary-line"><span>Subtotal</span><span>{money(total)}</span></div><div className="summary-line total"><span>Total</span><span>{money(total)}</span></div><HoldButton disabled={submitting} onComplete={() => void placeOrder()} className="btn-primary full-width">{submitting ? "Sending…" : `Hold to Place Order · ${money(total)}`}</HoldButton></footer>}
          </section>
        </div> : null, document.body
      )}

      {/* Item Detail, Quantity & Order Modal */}
      {selected &&
        createPortal(
          <div
            onClick={() => setSelected(null)}
            className="naa-modal-backdrop viewport-modal-backdrop"
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="guest-item-detail-title"
              onClick={(e) => e.stopPropagation()}
              className="naa-bottom-sheet naa-item-sheet viewport-modal-panel guest-item-modal-panel"
              style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
            >
              <div className="modal-item-hero">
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
                  className="sheet-close-btn"
                >
                  ×
                </button>
              </div>

              <div className="modal-item-body"><p className="text-[11px] font-bold uppercase tracking-widest text-[var(--muted)]">{selected.category}</p>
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

              <div className="mt-4 space-y-3">{(selected.modifier_groups || []).map((group) => <fieldset key={group.id} className="custom-group rounded-xl border border-[var(--theme-border)]/20 bg-[var(--theme-page-background)] p-3"><legend className="custom-group-title px-1 text-sm font-bold">{group.name} · {group.required ? "Required" : "Optional"}</legend><div className="extras-list space-y-2">{group.options.map((option) => { const checked = (selectedModifiers[group.id] || []).includes(option.id); return <label key={option.id} className="extra-row ros-touch-target flex cursor-pointer items-center justify-between gap-3 rounded-lg bg-[var(--theme-nested-surface)] px-3 py-2 text-sm"><span className="flex items-center gap-2"><input type={group.selection_mode === "single" ? "radio" : "checkbox"} name={`guest-modifier-${group.id}`} checked={checked} onChange={(event) => setSelectedModifiers((current) => ({ ...current, [group.id]: group.selection_mode === "single" ? (event.target.checked ? [option.id] : []) : checked ? (current[group.id] || []).filter((id) => id !== option.id) : [...(current[group.id] || []), option.id] }))} />{option.name}</span><span className="font-semibold">{option.price_delta > 0 ? `+ ${money(option.price_delta)}` : "No extra charge"}</span></label>; })}</div></fieldset>)}</div></div>

              <label className="mt-4 block text-sm font-bold">Description
                <textarea value={itemDescription} maxLength={250} onChange={(event) => setItemDescription(event.target.value)} placeholder="Add a note for this item" rows={3} className="guest-item-description mt-2 block min-w-0 w-full resize-y rounded-xl border border-[var(--theme-border)] bg-[var(--theme-input-surface)] p-3 font-normal text-[var(--foreground)]" />
              </label>
              {/* Quantity Selector */}
              <div className="modal-item-footer"><div className="qty-stepper">
                  <button
                    type="button"
                    onClick={() => setModalQty((q) => Math.max(1, q - 1))}
                    aria-label="Decrease quantity"
                  >
                    −
                  </button>
                  <span className="min-w-6 text-center text-base font-black" aria-live="polite">{modalQty}</span>
                  <button
                    type="button"
                    onClick={() => setModalQty((q) => q + 1)}
                    aria-label="Increase quantity"
                  >
                    +
                  </button>
                </div>

              {/* Add to Order CTA */}
              {(() => {
                const itemSizes = sizes(selected);
                const activeSize = itemSizes.length > 1 ? itemSizes.find((s) => s.name === size) : itemSizes[0];
                const activePrice = selected.deal_price ?? activeSize?.price ?? 0;
                const finalPrice = Number((activePrice + selectedModifierExtra).toFixed(2));
                const isDisabled = !activeSize || (itemSizes.length > 1 && !size) || Boolean(missingRequiredModifierGroup);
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
                    onClick={() => add(selected, itemSizes.length > 1 ? size : activeSize?.name === "Small" ? "" : activeSize?.name || "", finalPrice, modalQty, selectedModifierIds, selectedModifierSummary, undefined, itemDescription.trim())}
                    className="add-to-cart-cta disabled:opacity-40"
                  >
                    {buttonLabel}
                  </button>
                );
              })()}</div>
            </section>
          </div>,
          document.body
        )}

      {/* My Order Live Timer Modal */}
      {myOrderOpen &&
        order &&
        createPortal(
          <div
            onClick={() => { setMyOrderOpen(false); setCancelConfirm(false); }}
            className="viewport-modal-backdrop fixed inset-0 z-[95] flex items-center justify-center overflow-y-auto bg-black/70"
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="my-order-title"
              onClick={(e) => e.stopPropagation()}
              className="viewport-modal-panel my-auto w-full min-w-0 max-w-md overflow-y-auto rounded-3xl border border-[var(--theme-button)]/50 bg-[var(--theme-card-surface)] p-4 shadow-2xl sm:p-6"
            >
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="break-words text-xs font-bold uppercase tracking-widest text-[var(--muted)] [overflow-wrap:anywhere]">
                    Order #{order.order_number} · {tableLabel}
                  </p>
                  <h2 id="my-order-title" className="mt-1 break-words text-[clamp(1.25rem,6vw,1.5rem)] font-black leading-tight text-[var(--foreground)] [overflow-wrap:anywhere]">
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
                  className="ros-touch-target shrink-0 rounded-full bg-[var(--theme-page-background)] px-3 py-1 font-bold text-[var(--foreground)]"
                >
                  ×
                </button>
              </div>

              {/* Live Kitchen Timer Display */}
              <div className="my-5 rounded-2xl border border-[var(--theme-border)]/30 bg-gradient-to-br from-[var(--theme-page-background-alt)] to-[var(--theme-page-background)] p-5 text-center">
                {order.status === "Completed" ? (
                  <>
                    <p className="text-xs font-bold uppercase tracking-widest text-[var(--theme-primary)]">Status</p>
                  <p className="mt-1 break-words text-xl font-black text-[var(--foreground)] sm:text-2xl">Order completed</p>
                    <p className="mt-1 text-xs text-[var(--muted)]">Thank you. Your order is complete.</p>
                  </>
                ) : order.status === "Ready" || order.status === "Served" ? (
                  <>
                    <p className="text-xs font-bold uppercase tracking-widest text-[var(--theme-primary)]">Status</p>
                  <p className="mt-1 break-words text-xl font-black text-[var(--foreground)] sm:text-2xl">Your order is ready!</p>
                    <p className="mt-1 text-xs text-[var(--muted)]">Our staff is bringing it to your table.</p>
                  </>
                ) : secondsLeft !== null && secondsLeft > 0 ? (
                  <>
                    <p className="text-xs font-bold uppercase tracking-widest text-[var(--muted)]">
                      Estimated Time Remaining
                    </p>
                    <p className="mt-2 font-mono text-3xl font-black tracking-tight text-[var(--theme-button)] sm:text-4xl">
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
                  <p className="mt-1 break-words text-base font-extrabold text-[var(--foreground)] sm:text-lg">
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
                className="mt-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[var(--theme-border)]/45 bg-[var(--theme-nested-surface)] px-3 py-2 text-sm font-bold text-[var(--foreground)] shadow-sm transition hover:border-[var(--theme-button)]/60 hover:bg-[var(--theme-button)]/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--theme-button)]"
              >
                {orderItemsExpanded ? "Hide order items" : "View order items"}
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className={`h-4 w-4 shrink-0 transition-transform ${orderItemsExpanded ? "rotate-180" : ""}`}>
                  <path d="m5 7.5 5 5 5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              {orderItemsExpanded && (
                  <div className="mt-2 min-w-0 rounded-2xl border border-[var(--theme-button)]/20 bg-[var(--theme-page-background)] p-3" aria-label="Items in your order">
                  <p className="mb-2 text-sm font-black text-[var(--foreground)]">Items in your order</p>
                  {order.items?.length ? (
                    <>
                      <ul className="space-y-2">
                      {order.items.map((item, index) => (
                      <li key={`${item.name}-${item.size}-${item.modifier_summary}-${index}`} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-2 text-sm sm:gap-3">
                          <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                            <span className="font-bold"><span className="whitespace-nowrap">{item.quantity} ×</span> {item.name}</span>
                            {item.size && <span className="block text-xs text-[var(--muted)]">{item.size}</span>}
                            {item.modifier_summary && <span className="block text-xs text-[var(--muted)]">{item.modifier_summary}</span>}
                          </span>
                          <span className="shrink-0 whitespace-nowrap text-right text-xs font-semibold sm:text-sm">{money(item.unit_price * item.quantity)}</span>
                        </li>
                      ))}
                      </ul>
                      <div className="mt-3 flex min-w-0 items-start justify-between gap-2 border-t border-[var(--theme-border)]/20 pt-3 text-sm font-black sm:text-base">
                        <span>Total</span>
                        <span className="shrink-0 whitespace-nowrap text-right">{money(order.items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0))}</span>
                      </div>
                    </>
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

function FloatingGuestCartButton({ count, onOpen, targetRef }: { count: number; onOpen: () => void; targetRef: { current: HTMLButtonElement | null } }) {
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ pointerId: number; x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, moved: false };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 6) return;
    if (!drag.moved) {
      drag.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const margin = 10;
    setPosition({
      left: Math.min(Math.max(margin, drag.left + dx), Math.max(margin, window.innerWidth - rect.width - margin)),
      top: Math.min(Math.max(margin, drag.top + dy), Math.max(margin, window.innerHeight - rect.height - margin)),
    });
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (drag.moved) {
      suppressClickRef.current = true;
      window.setTimeout(() => { suppressClickRef.current = false; }, 300);
    } else if (event.pointerType !== "mouse") {
      // Open directly for touch/pen so mobile browsers don't lose the tap
      // when a draggable fixed button suppresses their synthesized click.
      suppressClickRef.current = true;
      window.setTimeout(() => { suppressClickRef.current = false; }, 300);
      onOpen();
    }
    dragRef.current = null;
    setDragging(false);
  };
  const onPointerCancel = () => {
    dragRef.current = null;
    setDragging(false);
  };

  return <button
    ref={targetRef}
    type="button"
    className={`floating-guest-cart${count > 0 ? " has-items" : ""}${dragging ? " is-dragging" : ""}`}
    style={position ? { left: position.left, top: position.top, right: "auto", bottom: "auto" } : undefined}
    aria-label={`Open cart, ${count} ${count === 1 ? "item" : "items"}`}
    title="Drag to move · Tap to open cart"
    onPointerDown={onPointerDown}
    onPointerMove={onPointerMove}
    onPointerUp={onPointerUp}
    onPointerCancel={onPointerCancel}
    onClick={(event) => {
      if (suppressClickRef.current) { suppressClickRef.current = false; event.preventDefault(); return; }
      onOpen();
    }}
  >
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 4h2l2.1 10.2a2 2 0 0 0 2 1.6h7.8a2 2 0 0 0 1.9-1.5L20 8H6"/><circle cx="9.5" cy="19" r="1.2"/><circle cx="17" cy="19" r="1.2"/></svg>
    <span className="floating-guest-cart-count">{count}</span>
  </button>;
}
