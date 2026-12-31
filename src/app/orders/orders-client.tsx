"use client";

import { queuePayment, removePayment, setQueuedMethod } from "@/lib/offline-payments";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBell, faBellSlash, faCircleCheck, faPrint, faReceipt } from "@fortawesome/free-solid-svg-icons";
import { createClient } from "../../lib/supabase-browser";
import PageHeading from "../../components/page-heading";
import { useAppRole } from "../../components/app-role-context";
import { withTimeout } from "@/lib/with-timeout";
import { priceAfterDiscount } from "@/lib/menu-pricing";
import { initializeNotificationPreferencesForDocument, notifyNotificationSoundChanged, ORDER_NOTIFICATION_SOUND_KEY } from "@/lib/notification-preferences";
import { getNotificationAudioContext } from "@/lib/notification-audio";
import OrderArrivalToast from "@/components/order-arrival-toast";
import { showDesktopOrderNotification } from "@/lib/order-notifications";

type OrderStatus = "Pending" | "Preparing" | "Ready" | "Completed" | "Cancelled";

type MenuItem = {
  id: number;
  name: string;
  price: number;
  price_medium: number | null;
  price_large: number | null;
  price_xl: number | null;
  discount_percentage: number;
  category: string;
  deal_id?: number;
  bundle_items?: { id: number; name: string; quantity: number; price: number }[];
  deal_price?: number;
};

type RestaurantTable = {
  id: number;
  table_number: string;
};

type GuestHelpRequest = {
  id: number;
  restaurant_table_id: number;
  request_type: string;
  status: "Open" | "Assigned" | "Done";
  created_at: string;
};

type CartItem = {
  menu_item_id: number | null;
  deal_id?: number;
  bundle_items?: { id: number; name: string; quantity: number; price: number }[];
  item_name: string;
  size: string | null;
  quantity: number;
  unit_price: number;
};

type RecipeTarget = {
  menuItemId: number | null;
  itemName: string;
  variant: string;
  hasRecipe: boolean;
};

type ReceiptLine = { item_name: string; quantity: number; unit_price: number; total_price: number; round?: number; done?: boolean };
type ReceiptSettings = { restaurant_name: string; receipt_logo_url: string | null; receipt_address: string | null; receipt_phone: string | null; receipt_footer: string };

type RoundItem = { order_id: number; created_at?: string | null };

// Rounds = distinct created_at values of one order (oldest first). A line is "done"
// when the order has a ready mark that is not older than the line.
function annotateRounds<T extends RoundItem>(items: T[], marks: Map<number, number>) {
  const roundsByOrder = new Map<number, string[]>();
  for (const item of items) {
    if (!item.created_at) continue;
    const list = roundsByOrder.get(item.order_id) || [];
    if (!list.includes(item.created_at)) list.push(item.created_at);
    roundsByOrder.set(item.order_id, list);
  }
  for (const list of roundsByOrder.values()) list.sort((a, b) => Date.parse(a) - Date.parse(b));
  return (item: T) => {
    const rounds = roundsByOrder.get(item.order_id) || [];
    const created = item.created_at ? Date.parse(item.created_at) : NaN;
    const markedAt = marks.get(item.order_id);
    return {
      round: item.created_at ? Math.max(0, rounds.indexOf(item.created_at)) : 0,
      done: markedAt != null && !Number.isNaN(created) && markedAt >= created,
    };
  };
}

// Extra lookups for rounds/"Done". Any failure returns empty data so the page looks as before.
async function loadRoundData(
  client: ReturnType<typeof createClient>,
  orderIds: number[],
  isKitchenRole: boolean,
) {
  const marks = new Map<number, number>();
  const times = new Map<number, string>();
  if (!orderIds.length) return { marks, times };
  try {
    if (isKitchenRole) {
      const [timeRes, markRes] = await Promise.all([
        client.rpc("kitchen_order_item_times_for_app"),
        client.rpc("kitchen_order_ready_marks_for_app"),
      ]);
      if (!timeRes.error) for (const row of (timeRes.data || []) as { id: number; created_at: string }[]) times.set(Number(row.id), row.created_at);
      if (!markRes.error) for (const row of (markRes.data || []) as { order_id: number; marked_at: string }[]) marks.set(Number(row.order_id), Date.parse(row.marked_at));
    } else {
      const markRes = await client.from("order_ready_marks").select("order_id, marked_at").in("order_id", orderIds);
      if (!markRes.error) {
        for (const row of (markRes.data || []) as { order_id: number; marked_at: string }[]) {
          const at = Date.parse(row.marked_at);
          const key = Number(row.order_id);
          if (!marks.has(key) || at > (marks.get(key) as number)) marks.set(key, at);
        }
      }
    }
  } catch {
    return { marks: new Map<number, number>(), times: new Map<number, string>() };
  }
  return { marks, times };
}

function OrderLinesByRound({ lines, showPrice }: { lines: ReceiptLine[]; showPrice: boolean }) {
  const roundCount = lines.reduce((max, line) => Math.max(max, (line.round ?? 0) + 1), 1);
  const groups = Array.from({ length: roundCount }, (_, round) => lines.filter((line) => (line.round ?? 0) === round)).filter((group) => group.length);
  return (
    <div className="space-y-2">
      {groups.map((group, groupIndex) => (
        <div key={groupIndex} className="space-y-1">
          {roundCount > 1 && <p className="text-[10px] font-bold uppercase tracking-wide text-[#6A695A]">{group[0].round ? `Additional ${group[0].round}` : "Original order"}</p>}
          {group.map((line, index) => (
            <div key={`${line.item_name}-${index}`} className="flex items-start justify-between gap-3 text-sm">
              <span className={`min-w-0 ${line.done && roundCount > 1 ? "text-red-600 line-through decoration-red-600" : ""}`}>
                <strong>{line.quantity}×</strong> {line.item_name}
                {line.done && roundCount > 1 && <span className="ml-2 inline-block rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold uppercase text-red-700 no-underline">Done</span>}
              </span>
              {showPrice && <span className="shrink-0 font-semibold">Rs {Number(line.total_price).toLocaleString("en-PK", { minimumFractionDigits: 2 })}</span>}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function sizesFor(item: MenuItem | undefined) {
  if (!item) return [];
  return [
    { label: "Small", price: Number(item.price) },
    { label: "Medium", price: Number(item.price_medium || 0) },
    { label: "Large", price: Number(item.price_large || 0) },
    { label: "XL", price: Number(item.price_xl || 0) },
  ].filter((size) => size.price > 0).map((size) => ({
    ...size,
    price: priceAfterDiscount(size.price, item.discount_percentage),
  }));
}

function menuItemOptionLabel(item: MenuItem) {
  const prices = sizesFor(item).map((size) => size.price);
  if (item.deal_id && item.deal_price != null) return `${item.name} - Rs. ${item.deal_price.toLocaleString()}`;
  return prices.length > 1
    ? `${item.name} - Rs. ${Math.min(...prices).toLocaleString()} to Rs. ${Math.max(...prices).toLocaleString()}`
    : `${item.name} - Rs. ${priceAfterDiscount(Number(item.price), item.discount_percentage).toLocaleString()}`;
}

function guestRequestLabel(kind: string) {
  return ({ waiter: "Call waiter", water: "Water", napkins: "Napkins", bill: "Bill" } as Record<string, string>)[kind] || kind;
}

function temporaryOrderNumber(prefix: string) {
  return `${prefix}-${Date.now()}`;
}

type OrderRow = {
  id: number;
  order_number: string;
  customer_name: string | null;
  subtotal: number | string | null;
  total_amount: number | string | null;
  tax: number | string | null;
  discount: number | string | null;
  created_at: string;
  status: string;
  order_type: string;
  restaurant_table_id: number | null;
  payment_method: string | null;
  payment_status: string | null;
  created_by: string | null;
};

type OrderItemRow = {
  id?: number;
  order_id: number;
  created_at?: string | null;
  menu_item_id: number | null;
  item_name: string;
  quantity: number;
  unit_price: number | string | null;
  total_price: number | string | null;
};

type OrderRecipeRow = { menu_item_id: number; variant_size: string | null };

type Order = {
  id: number;
  order_number: string;
  customer: string;
  items: string;
  recipeTargets: RecipeTarget[];
  total: number;
  subtotal: number;
  tax: number;
  discount: number;
  time: string;
  status: OrderStatus;
  type: string;
  tableNumber: string | null;
  paymentMethod: string;
  paymentStatus: string;
  inventoryDeducted: boolean;
  isQrOrder: boolean;
  lines: ReceiptLine[];
};

const statuses = ["All", "Pending", "Preparing", "Ready", "Completed", "Cancelled"];
const workflowStages: OrderStatus[] = ["Pending", "Preparing", "Ready", "Completed"];

function useCountUp(target: number, duration = 1000) {
  const [display, setDisplay] = useState(0);
  const rafRef = useRef<number>(0);
  const startRef = useRef<number | null>(null);

  useEffect(() => {
    startRef.current = null;
    window.cancelAnimationFrame(rafRef.current);
    if (!target) {
      rafRef.current = window.requestAnimationFrame(() => setDisplay(0));
      return;
    }

    const step = (now: number) => {
      if (!startRef.current) startRef.current = now;
      const p = Math.min((now - startRef.current) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 4); // easeOutQuart
      setDisplay(Math.round(target * eased));
      if (p < 1) rafRef.current = window.requestAnimationFrame(step);
    };
    rafRef.current = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafRef.current);
  }, [target, duration]);
  return display;
}

function AnimatedStatCard({ status, value, loading }: { status: string; value: number; loading: boolean }) {
  const animatedValue = useCountUp(loading ? 0 : value);
  return (
    <div className="ros-hover-shine rounded-2xl border border-white/10 bg-[#FCFAF2] p-5 transition duration-200 hover:-translate-y-1 hover:shadow-xl">
      <p className="text-sm text-[#6A695A]">{status}</p>
      {loading ? (
        <div className="ros-skeleton mt-2 h-9 w-16 rounded-lg" />
      ) : (
        <p key={status} className="ros-num-pop mt-2 text-3xl font-bold">{animatedValue}</p>
      )}
    </div>
  );
}
const defaultReceiptSettings: ReceiptSettings = {
  restaurant_name: "Restaurant",
  receipt_logo_url: null,
  receipt_address: null,
  receipt_phone: null,
  receipt_footer: "Thank you for your visit!",
};

function escapeReceiptText(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] || character);
}

function orderTableLabel(tableNumber: string | null) {
  if (!tableNumber) return "";
  return /^table(?:\s|#|$)/i.test(tableNumber) ? tableNumber : `Table ${tableNumber}`;
}

const statusColors: Record<string, string> = {
  Pending: "bg-yellow-500/15 text-yellow-800",
  Preparing: "bg-blue-500/15 text-blue-800",
  Ready: "bg-purple-500/15 text-violet-800",
  Completed: "bg-green-500/15 text-green-300",
  Cancelled: "bg-red-500/15 text-red-300",
};

export default function OrdersPage() {
  const supabase = useMemo(() => createClient(), []);
  const appRole = useAppRole();
  const isAdmin = appRole === "admin";
  const isKitchen = appRole === "kitchen";
  const isWaiter = appRole === "waiter";
  const isCashier = appRole === "cashier";
  const canSeeGuestRequests = isAdmin || isKitchen || isWaiter;
  const canViewPaymentDetails = isAdmin || isCashier;

  const [orders, setOrders] = useState<Order[]>([]);
  const [receiptSettings, setReceiptSettings] = useState<ReceiptSettings>(defaultReceiptSettings);
  const [guestHelpRequests, setGuestHelpRequests] = useState<GuestHelpRequest[]>([]);
  const [guestRequestTables, setGuestRequestTables] = useState<Record<number, string>>({});
  const [guestRequestsOpen, setGuestRequestsOpen] = useState(false);
  const [guestRequestSoundEnabled, setGuestRequestSoundEnabled] = useState(false);
  const [resolvingGuestRequestId, setResolvingGuestRequestId] = useState<number | null>(null);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [lowStockItems, setLowStockItems] = useState<{ id: number; name: string; quantity: number; minimum: number; unit: string }[]>([]);
  const [availableTables, setAvailableTables] = useState<RestaurantTable[]>([]);
  const [selectedTableId, setSelectedTableId] = useState("");
  const [filter, setFilter] = useState("All");
  const [search, setSearch] = useState("");
  const [visibleOrderLimit, setVisibleOrderLimit] = useState(15);
  const [orderPageSize, setOrderPageSize] = useState(15);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pendingDelete, setPendingDelete] = useState<Order | null>(null);
  const [deletingOrderId, setDeletingOrderId] = useState<number | null>(null);
  const [pendingCancel, setPendingCancel] = useState<Order | null>(null);
  const [cancellingOrderId, setCancellingOrderId] = useState<number | null>(null);
  const [formOptionsLoading, setFormOptionsLoading] = useState(false);
  const [newOrderCount, setNewOrderCount] = useState(0);
  const [latestNewOrder, setLatestNewOrder] = useState<{
    orderNumber: string;
    customer: string;
  } | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const soundEnabledRef = useRef(false);
  const orderStatusRevisionRef = useRef(0);
  const loadingDataRef = useRef(false);
  const loadAgainRef = useRef(false);
  const formOptionsLoadedRef = useRef(false);

  useEffect(() => {
    if (!canViewPaymentDetails) return;
    let active = true;
    void supabase.rpc("receipt_settings_for_app").then(({ data, error: settingsError }) => {
      if (!active) return;
      if (settingsError) {
        const saved = localStorage.getItem("ros-receipt-v1");
        if (saved) setReceiptSettings(JSON.parse(saved));
        else setError(`Could not load receipt settings: ${settingsError.message}`);
        return;
      }
      const row = Array.isArray(data) ? data[0] : null;
      if (row) {
        setReceiptSettings({ ...defaultReceiptSettings, ...row });
        localStorage.setItem("ros-receipt-v1", JSON.stringify({ ...defaultReceiptSettings, ...row }));
      }
    });
    return () => { active = false; };
  }, [canViewPaymentDetails]);

  useEffect(() => {
    initializeNotificationPreferencesForDocument();
    const enabled = window.sessionStorage.getItem(ORDER_NOTIFICATION_SOUND_KEY) === "on";
    soundEnabledRef.current = enabled;
    setSoundEnabled(enabled);
  }, []);

  useEffect(() => {
    const unlockAudio = () => {
      const context = getNotificationAudioContext();
      audioContextRef.current = context;
      void context.resume();

      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
    };

    window.addEventListener("pointerdown", unlockAudio);
    window.addEventListener("keydown", unlockAudio);

    return () => {
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
    };
  }, []);

  useEffect(() => {
    void (async () => {
      const enabled = window.sessionStorage.getItem(ORDER_NOTIFICATION_SOUND_KEY) === "on";
      setGuestRequestSoundEnabled(enabled);
    })();
  }, []);

  useEffect(() => {
    const openHelpRequests = () => setGuestRequestsOpen(true);
    const openFromHash = () => {
      if (window.location.hash === "#guest-help-requests") openHelpRequests();
    };
    openFromHash();
    window.addEventListener("hashchange", openFromHash);
    window.addEventListener("restaurant:open-guest-help-requests", openHelpRequests);
    return () => {
      window.removeEventListener("hashchange", openFromHash);
      window.removeEventListener("restaurant:open-guest-help-requests", openHelpRequests);
    };
  }, []);

  useEffect(() => {
    if (!guestRequestsOpen || window.location.hash !== "#guest-help-requests") return;
    window.requestAnimationFrame(() => {
      document.getElementById("guest-help-requests")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, [guestRequestsOpen]);

  useEffect(() => {
    if (!showForm || !isAdmin || formOptionsLoadedRef.current) return;
    let active = true;

    void (async () => {
      setFormOptionsLoading(true);
      try {
        const [tableResult, menuResult, dealResult, dealItemResult] = await Promise.all([
          supabase
            .from("restaurant_tables")
            .select("id, table_number")
            .eq("status", "Available")
            .order("table_number"),
          supabase
            .from("menu_items")
            .select("id, name, price, price_medium, price_large, price_xl, discount_percentage, category")
            .eq("is_available", true)
            .order("name"),
          supabase.from("menu_deals").select("id, name, discount_percentage, image_url").eq("is_available", true).order("name"),
          supabase.from("menu_deal_items").select("deal_id, menu_item_id, quantity"),
        ]);
        if (!active) return;
        if (tableResult.error || menuResult.error || dealResult.error || dealItemResult.error) {
          setError(tableResult.error?.message || menuResult.error?.message || dealResult.error?.message || dealItemResult.error?.message || "Could not load order form options.");
          return;
        }

        const tables = (tableResult.data || []) as RestaurantTable[];
        setAvailableTables(tables);
        setSelectedTableId((current) => current && tables.some((table) => String(table.id) === current)
          ? current
          : String(tables[0]?.id ?? ""));
        const menu = (menuResult.data || []) as MenuItem[];
        const byId = new Map(menu.map((item) => [item.id, item]));
        const deals: MenuItem[] = (dealResult.data || []).flatMap((deal) => {
          const rows = (dealItemResult.data || []).filter((row) => Number(row.deal_id) === Number(deal.id));
          const bundle_items = rows.flatMap((row) => {
            const item = byId.get(Number(row.menu_item_id));
            return item ? [{ id: item.id, name: item.name, quantity: Number(row.quantity), price: Number(item.price) }] : [];
          });
          if (!bundle_items.length || bundle_items.length !== rows.length) return [];
          return [{ id: -Number(deal.id), deal_id: Number(deal.id), name: deal.name, category: "Deals",
            price: bundle_items.reduce((sum, item) => sum + item.price * item.quantity, 0),
            deal_price: bundle_items.reduce((sum, item) => sum + priceAfterDiscount(item.price, Number(deal.discount_percentage || 0)) * item.quantity, 0),
            price_medium: 0, price_large: 0, price_xl: 0, discount_percentage: Number(deal.discount_percentage || 0), bundle_items }];
        });
        setMenuItems([...menu, ...deals]);
        formOptionsLoadedRef.current = true;
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load order form options.");
      } finally {
        if (active) setFormOptionsLoading(false);
      }
    })();

    return () => { active = false; };
  }, [showForm, isAdmin, supabase]);

  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [orderType, setOrderType] = useState("Dine In");
  const [paymentMethod, setPaymentMethod] = useState("Cash");
  const [selectedMenuId, setSelectedMenuId] = useState("");
  const [selectedMenuSize, setSelectedMenuSize] = useState("");
  const [selectedQuantity, setSelectedQuantity] = useState("1");
  const [cart, setCart] = useState<CartItem[]>([]);
  const selectedOrderMenuItem = menuItems.find((item) => item.id === Number(selectedMenuId));
  const selectedOrderSizeOptions = sizesFor(selectedOrderMenuItem);

  function playBellSound(context: AudioContext) {
    [880, 1174].forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime + index * 0.16;

      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(frequency, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.15, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.4);

      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.42);
    });
  }

  async function toggleNotificationSound() {
    if (soundEnabledRef.current) {
      soundEnabledRef.current = false;
      setSoundEnabled(false);
      setGuestRequestSoundEnabled(false);
      window.sessionStorage.setItem(ORDER_NOTIFICATION_SOUND_KEY, "off");
      notifyNotificationSoundChanged();
      return;
    }

    const context = getNotificationAudioContext();

    audioContextRef.current = context;
    await context.resume();

    soundEnabledRef.current = true;
    setSoundEnabled(true);
    setGuestRequestSoundEnabled(true);
    window.sessionStorage.setItem(ORDER_NOTIFICATION_SOUND_KEY, "on");
    notifyNotificationSoundChanged();
    playBellSound(context);
  }

  function playNotificationSound() {
    if (!soundEnabledRef.current) return;
    const context = audioContextRef.current ?? getNotificationAudioContext();
    audioContextRef.current = context;

    if (context.state === "running") playBellSound(context);
  }

  async function toggleGuestRequestSound() {
    await toggleNotificationSound();
  }

  async function resolveGuestRequest(request: GuestHelpRequest, status: "Assigned" | "Done") {
    setResolvingGuestRequestId(request.id);
    const { error: updateError } = await supabase
      .from("guest_requests")
      .update({ status, handled_at: status === "Done" ? new Date().toISOString() : null })
      .eq("id", request.id);

    if (updateError) {
      setError(updateError.message);
    } else if (status === "Done") {
      setGuestHelpRequests((current) => current.filter((item) => item.id !== request.id));
    } else {
      setGuestHelpRequests((current) => current.map((item) => item.id === request.id ? { ...item, status } : item));
    }
    setResolvingGuestRequestId(null);
  }

  useEffect(() => {
    if (!canSeeGuestRequests) return;
    let active = true;
    let refreshing = false;

    const refreshGuestRequests = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        const [requestResult, tableResult] = await Promise.all([
          supabase.from("guest_requests").select("id, restaurant_table_id, request_type, status, created_at").neq("status", "Done").order("created_at", { ascending: false }),
          supabase.from("restaurant_tables").select("id, table_number"),
        ]);
        if (!active) return;
        if (requestResult.error || tableResult.error) {
          setError(requestResult.error?.message || tableResult.error?.message || "Could not load guest help requests.");
          return;
        }

        const nextRequests = (requestResult.data || []) as GuestHelpRequest[];
        setGuestHelpRequests(nextRequests);
        setGuestRequestTables(Object.fromEntries((tableResult.data || []).map((table) => [table.id, table.table_number])));
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load guest help requests.");
      } finally {
        refreshing = false;
      }
    };

    void refreshGuestRequests();
    const timer = window.setInterval(() => void refreshGuestRequests(), 6000);
    return () => { active = false; window.clearInterval(timer); };
  }, [canSeeGuestRequests]);

  useEffect(() => {
    if (!canViewPaymentDetails || !orders.length) return;
    try { localStorage.setItem("ros-orders-v1", JSON.stringify(orders.slice(0, 200))); } catch {}
  }, [orders, canViewPaymentDetails]);

  useEffect(() => {
    const reload = () => { void loadData(false); };
    window.addEventListener("ros-payments-synced", reload);
    return () => window.removeEventListener("ros-payments-synced", reload);
  }, []);

  async function loadData(showSpinner = true) {
    if (!navigator.onLine && canViewPaymentDetails) {
      try {
        const saved = JSON.parse(localStorage.getItem("ros-orders-v1") || "[]") as Order[];
        setOrders(saved);
        setError(saved.length ? "" : "Offline: koi saved order nahi hai.");
      } catch { setError("Offline: saved orders nahi khul sake."); }
      setLoading(false);
      return;
    }
    if (loadingDataRef.current) {
      loadAgainRef.current = true;
      return;
    }
    loadingDataRef.current = true;
    try {
      await loadDataRequest(showSpinner);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load orders from Supabase.");
      setLoading(false);
    } finally {
      loadingDataRef.current = false;
      if (loadAgainRef.current) {
        loadAgainRef.current = false;
        window.setTimeout(() => void loadData(false), 0);
      }
    }
  }

  async function loadDataRequest(showSpinner = true) {
    const requestRevision = orderStatusRevisionRef.current;
    if (showSpinner) setLoading(true);
    setError("");

    if (isCashier) {
      const [cashierOrderResult, cashierTableResult] = await Promise.all([
        supabase.from("orders").select("*").order("created_at", { ascending: false }),
        supabase.from("restaurant_tables").select("id, table_number"),
      ]);
      const { data: cashierOrders, error: cashierOrderError } = cashierOrderResult;
      if (cashierOrderError) {
        setError(cashierOrderError.message);
        setLoading(false);
        return;
      }
      const cashierTableNames = new Map((cashierTableResult.data || []).map((table) => [Number(table.id), table.table_number]));
      const records = cashierOrders || [];
      let cashierItems: { order_id: number; item_name: string; quantity: number; unit_price: number; total_price: number; created_at?: string | null }[] = [];
      if (records.length) {
        const { data, error: cashierItemError } = await supabase
          .from("order_items")
          .select("order_id, item_name, quantity, unit_price, total_price, created_at")
          .in("order_id", records.map((order) => order.id));
        if (cashierItemError) {
          setError(cashierItemError.message);
          setLoading(false);
          return;
        }
        cashierItems = (data || []) as typeof cashierItems;
      }
      const cashierRound = await loadRoundData(supabase, records.map((order) => Number(order.id)), false);
      const cashierRoundOf = annotateRounds(cashierItems, cashierRound.marks);
      setOrders(records.map((order) => {
        const matchingItems = cashierItems.filter((item) => item.order_id === order.id);
        return {
          id: order.id,
          order_number: order.order_number,
          customer: order.customer_name || "",
          items: matchingItems.length ? matchingItems.map((item) => `${item.quantity}x ${item.item_name}`).join(", ") : "No items",
          recipeTargets: [],
          total: Number(order.total_amount || 0),
          subtotal: Number(order.subtotal || 0),
          tax: Number(order.tax || 0),
          discount: Number(order.discount || 0),
          time: order.created_at,
          status: order.status as OrderStatus,
          type: order.order_type,
          tableNumber: order.restaurant_table_id == null ? null : cashierTableNames.get(Number(order.restaurant_table_id)) || null,
          paymentMethod: order.payment_method || "",
          paymentStatus: order.payment_status || "Unpaid",
          inventoryDeducted: false,
          isQrOrder: false,
          lines: matchingItems.map((item) => ({ item_name: item.item_name, quantity: Number(item.quantity), unit_price: Number(item.unit_price), total_price: Number(item.total_price), ...cashierRoundOf(item) })),
        };
      }));
      setLoading(false);
      return;
    }

    const inventoryRequest = isAdmin || isKitchen
      ? supabase
        .from("inventory")
        .select("id, item_name, quantity, minimum_quantity, unit")
        .order("item_name")
      : Promise.resolve({ data: null, error: null });
    const [orderResult, inventoryResult, tableResult] = await Promise.all([
      isKitchen
        ? supabase.rpc("kitchen_orders_for_app")
        : supabase.from("orders").select("*").order("created_at", { ascending: false }),
      inventoryRequest,
      supabase.from("restaurant_tables").select("id, table_number"),
    ]);
    const { data: orderData, error: orderError } = orderResult;

    if (orderError) {
      setError(orderError.message);
      setLoading(false);
      return;
    }

    if (isAdmin || isKitchen) {
      const { data: inventoryData, error: inventoryError } = inventoryResult;
      if (inventoryError) {
        setLowStockItems([]);
      } else {
        setLowStockItems((inventoryData || [])
          .filter((item) => Number(item.quantity) <= Number(item.minimum_quantity))
          .map((item) => ({ id: item.id, name: item.item_name, quantity: Number(item.quantity), minimum: Number(item.minimum_quantity), unit: item.unit || "pieces" })));
      }
    }

    const rawOrders = ((orderData || []) as OrderRow[]).filter((order) => !isKitchen || order.status !== "Pending");
    const tableNames = new Map((tableResult.data || []).map((table) => [Number(table.id), table.table_number]));
    let itemData: OrderItemRow[] = [];
    let recipeData: OrderRecipeRow[] = [];
    let deductedOrderIds = new Set<number>();
    let roundMarks = new Map<number, number>();

    if (rawOrders.length > 0) {
      const itemResult = isKitchen
        ? await supabase.rpc("kitchen_order_items_for_app")
        : await supabase
          .from("order_items")
          .select("order_id, menu_item_id, item_name, quantity, unit_price, total_price, created_at")
          .in("order_id", rawOrders.map((order) => order.id));
      const { data, error: itemError } = itemResult;

      if (itemError) {
        setError(itemError.message);
        setLoading(false);
        return;
      }

      itemData = (data || []) as OrderItemRow[];
      const roundData = await loadRoundData(supabase, rawOrders.map((order) => Number(order.id)), isKitchen);
      if (isKitchen) itemData = itemData.map((item) => ({ ...item, created_at: item.id != null ? roundData.times.get(Number(item.id)) ?? null : null }));
      roundMarks = roundData.marks;

      const menuItemIds = isAdmin ? [...new Set(itemData
        .map((item) => item.menu_item_id)
        .filter((id): id is number => id != null)
        .map(Number))] : [];

      const recipeRequest = menuItemIds.length > 0
        ? supabase
          .from("recipe_items")
          .select("menu_item_id, variant_size")
          .in("menu_item_id", menuItemIds)
        : Promise.resolve({ data: [], error: null });
      const deductionRequest = isAdmin
        ? supabase
          .from("inventory_transactions")
          .select("order_id")
          .eq("transaction_type", "order_deduction")
          .in("order_id", rawOrders.map((order) => order.id))
        : Promise.resolve({ data: [], error: null });
      const [recipeResult, deductionResult] = await Promise.all([recipeRequest, deductionRequest]);

      if (recipeResult.error) {
        setError(`Could not check menu recipes: ${recipeResult.error.message}`);
        setLoading(false);
        return;
      }
      recipeData = (recipeResult.data || []) as OrderRecipeRow[];

      if (deductionResult.error) {
        setError(deductionResult.error.message);
        setLoading(false);
        return;
      }
      deductedOrderIds = new Set((deductionResult.data || []).map((row) => Number(row.order_id)));
    }

    const recipeKeys = new Set(recipeData.map((recipe) =>
      `${Number(recipe.menu_item_id)}:${recipe.variant_size || ""}`
    ));

    const roundOf = annotateRounds(itemData, roundMarks);
    const formattedOrders: Order[] = rawOrders.map((order) => {
      const matchingItems = itemData.filter(
        (item) => item.order_id === order.id
      );

      return {
        id: order.id,
        order_number: order.order_number,
        customer: order.customer_name || "",
        items: matchingItems.length
          ? matchingItems
              .map((item) => `${item.quantity}x ${item.item_name}`)
              .join(", ")
          : "No items",
        recipeTargets: Array.from(new Map(matchingItems.map((item) => {
          const match = String(item.item_name).match(/\((Small|Medium|Large|XL)\)$/i);
          const variant = match?.[1] || "";
          const menuItemId = item.menu_item_id == null ? null : Number(item.menu_item_id);
          return [`${menuItemId ?? "none"}:${variant}`, {
            menuItemId,
            itemName: item.item_name,
            variant,
            hasRecipe: menuItemId != null && (
              recipeKeys.has(`${menuItemId}:${variant}`)
              || (variant !== "" && recipeKeys.has(`${menuItemId}:`))
            ),
          } satisfies RecipeTarget];
        })).values()),
        total: Number(order.total_amount || 0),
        subtotal: Number(order.subtotal || 0),
        tax: Number(order.tax || 0),
        discount: Number(order.discount || 0),
        time: order.created_at,
        status: order.status as OrderStatus,
        type: order.order_type,
        tableNumber: order.restaurant_table_id == null ? null : tableNames.get(Number(order.restaurant_table_id)) || null,
        paymentMethod: order.payment_method || "",
        paymentStatus: order.payment_status || "Unpaid",
        inventoryDeducted: deductedOrderIds.has(Number(order.id)),
        isQrOrder: order.created_by == null && (order.customer_name ?? "").startsWith("Table ") && order.order_type === "Dine In",
        lines: matchingItems.map((item) => ({ item_name: item.item_name, quantity: Number(item.quantity), unit_price: Number(item.unit_price || 0), total_price: Number(item.total_price || 0), ...roundOf(item) })),
      };
    });

    // A poll that began before a status change must not replace the new status
    // with its older snapshot when it finishes later.
    if (requestRevision !== orderStatusRevisionRef.current) {
      setLoading(false);
      return;
    }
    setOrders(formattedOrders);
    setLoading(false);
  }

  useEffect(() => {
    loadData();

    // Keep waiter and kitchen order lists synchronized with new guest orders.
    const orderRefresh = (isWaiter || isKitchen)
      ? window.setInterval(() => {
          void loadData(false);
        }, 5000)
      : null;

    // Refresh when the PWA returns to the foreground or reconnects.
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void loadData(false);
      }
    };
    const handleOnline = () => {
      void loadData(false);
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", handleOnline);

    const channel = supabase
      .channel("orders-live-notifications")
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "orders",
        },
        (payload) => {
          const incomingOrder = payload.new as {
            order_number?: string;
            customer_name?: string;
          };

          const canShowOrderAlert = isWaiter || isKitchen || (isAdmin && soundEnabledRef.current);
          if (canShowOrderAlert) {
            setNewOrderCount((count) => count + 1);
            setLatestNewOrder({
              orderNumber: incomingOrder.order_number || "New Order",
              customer: incomingOrder.customer_name || "Walk-in Customer",
            });
            showDesktopOrderNotification("New order received", `${incomingOrder.order_number || "New order"} · ${incomingOrder.customer_name || "Walk-in Customer"}`);
            playNotificationSound();
          }

          window.setTimeout(() => {
            loadData(false);
          }, 1200);
        }
      )
      .subscribe();

    return () => {
      if (orderRefresh !== null) window.clearInterval(orderRefresh);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", handleOnline);
      void supabase.removeChannel(channel);
    };
  }, [isKitchen, isWaiter, isCashier, isAdmin, supabase]);

  const subtotal = cart.reduce(
    (sum, item) => sum + item.unit_price * item.quantity,
    0
  );

  function addItemToCart() {
    const selected = menuItems.find(
      (item) => item.id === Number(selectedMenuId)
    );
    const quantity = Number(selectedQuantity);

    if (!selected) {
      setError("Please select a menu item.");
      return;
    }

    if (!Number.isInteger(quantity) || quantity < 1) {
      setError("Quantity must be at least 1.");
      return;
    }

    const sizeOptions = sizesFor(selected);
    if (sizeOptions.length > 1 && !selectedMenuSize) {
      setError("Please choose a size for this menu item.");
      return;
    }
    const chosenSize = sizeOptions.length > 1 ? selectedMenuSize : null;
    const chosenPrice = chosenSize
      ? sizeOptions.find((option) => option.label === chosenSize)?.price ?? Number(selected.price)
      : selected.deal_price ?? priceAfterDiscount(Number(selected.price), selected.discount_percentage);

    setError("");

    setCart((current) => {
      const existing = current.find(
        (item) => (item.deal_id ? item.deal_id === selected.deal_id : item.menu_item_id === selected.id) && item.size === chosenSize
      );

      if (existing) {
        return current.map((item) =>
          (item.deal_id ? item.deal_id === selected.deal_id : item.menu_item_id === selected.id) && item.size === chosenSize
            ? { ...item, quantity: item.quantity + quantity }
            : item
        );
      }

      return [
        ...current,
        {
          menu_item_id: selected.deal_id ? null : selected.id,
          deal_id: selected.deal_id,
          bundle_items: selected.bundle_items,
          item_name: chosenSize ? `${selected.name} (${chosenSize})` : selected.name,
          size: chosenSize,
          quantity,
          unit_price: chosenPrice,
        },
      ];
    });

    setSelectedMenuId("");
    setSelectedMenuSize("");
    setSelectedQuantity("1");
  }

  function removeCartItem(menuItemId: number | null, size: string | null, dealId?: number) {
    setCart((current) =>
      current.filter((item) => (dealId ? item.deal_id !== dealId : item.menu_item_id !== menuItemId) || item.size !== size)
    );
  }

  function resetForm() {
    setCustomerName("");
    setCustomerPhone("");
    setOrderType("Dine In");
    setSelectedTableId("");
    setPaymentMethod("Cash");
    setSelectedMenuId("");
    setSelectedMenuSize("");
    setSelectedQuantity("1");
    setCart([]);
    setError("");
    setShowForm(false);
  }

  async function createOrder() {
    if (!customerName.trim()) {
      setError("Please enter the customer's name.");
      return;
    }

    if (cart.length === 0) {
      setError("Please add at least one menu item.");
      return;
    }
    if (orderType === "Dine In" && !selectedTableId) {
      setError("Please add or mark a table as available before creating a dine-in order.");
      return;
    }

    setSaving(true);
    setError("");

    const orderNumber = temporaryOrderNumber("ORD");
    let customerId: number | null = null;

    if (customerPhone.trim()) {
      const { data: customer, error: customerError } = await supabase
        .from("customers")
        .upsert(
          { full_name: customerName.trim(), phone: customerPhone.trim() },
          { onConflict: "phone" }
        )
        .select("id")
        .single();

      if (customerError) {
        setError(`Could not save customer details: ${customerError.message}`);
        setSaving(false);
        return;
      }
      customerId = customer.id;
    }

    const { data: newOrder, error: orderError } = await supabase
      .from("orders")
      .insert({
        order_number: orderNumber,
        customer_name: customerName.trim(),
        customer_phone: customerPhone.trim() || null,
        customer_id: customerId,
        order_type: orderType,
        restaurant_table_id: orderType === "Dine In" ? Number(selectedTableId) : null,
        status: "Pending",
        payment_method: paymentMethod,
        payment_status: "Unpaid",
        subtotal,
        tax: 0,
        discount: 0,
        total_amount: subtotal,
      })
      .select("id")
      .single();

    if (orderError || !newOrder) {
      setError(orderError?.message || "Could not create the order.");
      setSaving(false);
      return;
    }

    const orderItems = cart.flatMap((item) => item.deal_id
      ? (item.bundle_items || []).map((component) => {
        const unit_price = priceAfterDiscount(component.price, menuItems.find((menu) => menu.deal_id === item.deal_id)?.discount_percentage || 0);
        const quantity = component.quantity * item.quantity;
        return { order_id: newOrder.id, menu_item_id: component.id, deal_id: item.deal_id, item_name: `${item.item_name} · ${component.name}`, quantity, unit_price, total_price: unit_price * quantity };
      })
      : [{ order_id: newOrder.id, menu_item_id: item.menu_item_id, item_name: item.item_name, quantity: item.quantity, unit_price: item.unit_price, total_price: item.unit_price * item.quantity }]);

    const { error: itemsError } = await supabase
      .from("order_items")
      .insert(orderItems);

    if (itemsError) {
      await supabase.from("orders").delete().eq("id", newOrder.id);
      setError(`Could not save order items: ${itemsError.message}`);
      setSaving(false);
      return;
    }

    let tableUpdateWarning = "";
    if (orderType === "Dine In") {
      const { error: tableUpdateError } = await supabase
        .from("restaurant_tables")
        .update({ status: "Occupied", updated_at: new Date().toISOString() })
        .eq("id", Number(selectedTableId));
      if (tableUpdateError) tableUpdateWarning = `Order saved, but the table status could not be updated: ${tableUpdateError.message}`;
    }

    setSaving(false);
    resetForm();
    await loadData();
    if (tableUpdateWarning) setError(tableUpdateWarning);
  }

  async function updateStatus(id: number, status: OrderStatus, confirmed = false) {
    if (status === "Cancelled" && !confirmed) {
      const order = orders.find((item) => item.id === id);
      if (order) setPendingCancel(order);
      return;
    }

    setError("");
    if (status === "Cancelled") setCancellingOrderId(id);
    // Invalidate any in-flight poll before sending a status update.
    orderStatusRevisionRef.current += 1;

    let updateError: { message: string } | null = null;
    try {
      const result = await withTimeout(
        supabase.rpc("update_order_status_for_app", { p_order_id: id, p_status: status }),
        15000,
        "Supabase is taking too long to update this order. Please refresh and check its status before trying again."
      );
      updateError = result.error;
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update the order.");
      setCancellingOrderId(null);
      return;
    }

    if (updateError) {
      setError(updateError.message);
      setCancellingOrderId(null);
      return;
    }

    if (status === "Ready" || status === "Completed" || status === "Cancelled") {
      setOrders((current) => current.map((order) => order.id === id ? { ...order, status } : order));
      if (status === "Cancelled") {
        setPendingCancel(null);
        setCancellingOrderId(null);
      }
      void withTimeout(loadData(false), 15000, "Order saved, but the order list refresh is taking too long.")
        .catch((refreshError) => setError(refreshError instanceof Error ? refreshError.message : "The order list could not refresh."));
      return;
    }

    setOrders((current) => current.map((order) =>
      order.id === id ? { ...order, status } : order
    ));
  }

  async function updatePaymentStatus(id: number, paymentStatus: string) {
    const currentOrder = orders.find((order) => order.id === id);
    if (paymentStatus === "Paid" && !currentOrder?.paymentMethod) {
      setError("Choose Cash, Card, or Online as the payment method before marking this order Paid.");
      return;
    }
    setError("");

    const payResult = navigator.onLine
      ? await supabase.from("orders").update({ payment_status: paymentStatus, updated_at: new Date().toISOString() }).eq("id", id)
      : { error: { message: "network" } };
    const updateError = payResult.error;
    if (updateError && /fetch|network|abort|timeout/i.test(updateError.message)) {
      if (!currentOrder) return;
      if (paymentStatus === "Paid") queuePayment({ id, orderNumber: currentOrder.order_number, method: currentOrder.paymentMethod });
      else if (!removePayment(id)) { setError("Offline mein sirf Paid mark kar sakte ho."); return; }
      setOrders((current) => current.map((order) => order.id === id ? { ...order, paymentStatus } : order));
      return;
    }

    if (updateError) {
      setError(updateError.message);
      return;
    }

    setOrders((current) =>
      current.map((order) =>
        order.id === id ? { ...order, paymentStatus } : order
      )
    );
  }

  async function updatePaymentMethod(id: number, paymentMethod: string) {
    setError("");
    if (!navigator.onLine) {
      setQueuedMethod(id, paymentMethod);
      setOrders((current) => current.map((order) => order.id === id ? { ...order, paymentMethod } : order));
      return;
    }
    const { error: updateError } = await supabase
      .from("orders")
      .update({ payment_method: paymentMethod || null, updated_at: new Date().toISOString() })
      .eq("id", id);

    if (updateError) {
      setError(updateError.message);
      return;
    }

    setOrders((current) => current.map((order) =>
      order.id === id ? { ...order, paymentMethod } : order
    ));
  }

  function printReceipt(order: Order) {
    setError("");
    const printFrame = document.createElement("iframe");
    printFrame.setAttribute("title", `Print receipt ${order.order_number}`);
    printFrame.setAttribute("aria-hidden", "true");
    printFrame.style.position = "fixed";
    printFrame.style.width = "1px";
    printFrame.style.height = "1px";
    printFrame.style.right = "0";
    printFrame.style.bottom = "0";
    printFrame.style.border = "0";
    printFrame.style.opacity = "0";
    document.body.appendChild(printFrame);
    const printWindow = printFrame.contentWindow;
    const printDocument = printFrame.contentDocument;
    if (!printWindow || !printDocument) {
      printFrame.remove();
      setError("Could not open the print view. Please try again.");
      return;
    }
    printFrame.onload = () => {
      window.setTimeout(() => {
        printWindow.focus();
        printWindow.print();
      }, 150);
    };
    const logo = receiptSettings.receipt_logo_url
      ? `<img class="logo" src="${escapeReceiptText(receiptSettings.receipt_logo_url)}" alt="Restaurant logo">`
      : "";
    const lines = order.lines.length
      ? order.lines.map((line) => `<div class="line"><div><span>${line.quantity} ×</span> ${escapeReceiptText(line.item_name)}</div><strong>Rs ${Number(line.total_price).toLocaleString("en-PK", { minimumFractionDigits: 2 })}</strong></div>`).join("")
      : `<div class="line"><div>${escapeReceiptText(order.items)}</div><strong></strong></div>`;
    printDocument.open();
    printDocument.write(`<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${escapeReceiptText(order.order_number)}</title><style>
      *{box-sizing:border-box}body{margin:0;padding:20px;color:#171717;font:13px/1.45 Arial,sans-serif}.receipt{width:100%;max-width:360px;margin:0 auto}.center{text-align:center}.logo{display:block;max-width:90px;max-height:72px;object-fit:contain;margin:0 auto 8px}.name{font-size:21px;font-weight:800;margin:0}.muted{color:#555;margin:3px 0}.rule{border:0;border-top:1px dashed #555;margin:14px 0}.meta{display:flex;justify-content:space-between;gap:10px;margin:5px 0}.line{display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px dashed #ddd}.line strong{white-space:nowrap}.total{display:flex;justify-content:space-between;font-size:16px;font-weight:800;margin-top:12px}.footer{margin-top:18px;text-align:center;white-space:pre-wrap}@media print{body{padding:0}.receipt{max-width:none}}
      </style></head><body><main class="receipt">
      <header class="center">${logo}<h1 class="name">${escapeReceiptText(receiptSettings.restaurant_name)}</h1>
      ${receiptSettings.receipt_address ? `<p class="muted">${escapeReceiptText(receiptSettings.receipt_address)}</p>` : ""}
      ${receiptSettings.receipt_phone ? `<p class="muted">${escapeReceiptText(receiptSettings.receipt_phone)}</p>` : ""}</header>
      <hr class="rule"><div class="meta"><span>Order</span><strong>${escapeReceiptText(order.order_number)}</strong></div>
      <div class="meta"><span>Date</span><span>${escapeReceiptText(new Date(order.time).toLocaleString())}</span></div>
      <div class="meta"><span>Customer</span><span>${escapeReceiptText(order.customer || "Walk-in Customer")}</span></div>
      <div class="meta"><span>Type</span><span>${escapeReceiptText(order.type)}</span></div>
      <hr class="rule"><section>${lines}</section><div class="meta"><span>Subtotal</span><span>Rs ${order.subtotal.toLocaleString("en-PK", { minimumFractionDigits: 2 })}</span></div>
      ${order.tax > 0 ? `<div class="meta"><span>Tax</span><span>Rs ${order.tax.toLocaleString("en-PK", { minimumFractionDigits: 2 })}</span></div>` : ""}
      ${order.discount > 0 ? `<div class="meta"><span>Discount</span><span>- Rs ${order.discount.toLocaleString("en-PK", { minimumFractionDigits: 2 })}</span></div>` : ""}
      <div class="total"><span>Total</span><span>Rs ${order.total.toLocaleString("en-PK", { minimumFractionDigits: 2 })}</span></div>
      <div class="meta"><span>Payment</span><span>${escapeReceiptText(order.paymentMethod || "Not recorded")} · ${escapeReceiptText(order.paymentStatus)}</span></div>
      <hr class="rule"><p class="footer">${escapeReceiptText(receiptSettings.receipt_footer)}</p>
      </main></body></html>`);
    printDocument.close();
    printWindow.addEventListener("afterprint", () => printFrame.remove(), { once: true });
    window.setTimeout(() => printFrame.remove(), 60_000);
  }

  async function deleteOrder(id: number) {
    setError("");
    setDeletingOrderId(id);

    const { error: itemError } = await supabase
      .from("order_items")
      .delete()
      .eq("order_id", id);

    if (itemError) {
      setError(itemError.message);
      setDeletingOrderId(null);
      setPendingDelete(null);
      return;
    }

    const { error: orderError } = await supabase
      .from("orders")
      .delete()
      .eq("id", id);

    if (orderError) {
      setError(orderError.message);
      setDeletingOrderId(null);
      setPendingDelete(null);
      return;
    }

    setOrders((current) => current.filter((order) => order.id !== id));
    setPendingDelete(null);
    setDeletingOrderId(null);
  }

  const filteredOrders = orders.filter((order) => {
    const matchesFilter = filter === "All" || order.status === filter;
    const matchesSearch =
      order.order_number.toLowerCase().includes(search.toLowerCase()) ||
      order.customer.toLowerCase().includes(search.toLowerCase());

    return matchesFilter && matchesSearch;
  }).sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());
  const displayedOrders = filteredOrders.slice(0, visibleOrderLimit);
  const remainingOrderCount = filteredOrders.length - displayedOrders.length;

  const count = (status: string) =>
    status === "All"
      ? orders.length
      : orders.filter((order) => order.status === status).length;

  return (
    <main className="min-h-screen bg-[#F7F3E8] p-4 text-[#28291F] sm:p-5 lg:p-8">
      <div className="w-full">
        <PageHeading title={isKitchen ? "Kitchen Orders" : isWaiter ? "My Orders" : "Orders Management"} subtitle={isKitchen ? "Prepare orders and keep an eye on ingredients running low." : isWaiter ? "Follow the progress of the orders you sent to the kitchen." : "Manage and track your restaurant orders."} action={<>
          {canSeeGuestRequests && <button
            type="button"
            onClick={() => setGuestRequestsOpen((open) => !open)}
            aria-expanded={guestRequestsOpen}
            aria-label={`Guest help requests${guestHelpRequests.length ? `, ${guestHelpRequests.length} open` : ""}`}
            title="View guest help requests"
            className={`relative flex h-12 items-center gap-2 rounded-xl border px-3 transition hover:-translate-y-0.5 ${guestRequestsOpen || guestHelpRequests.length > 0 ? "border-emerald-400/35 bg-emerald-400/10 text-emerald-800" : "border-[#748044]/35 bg-[#FCFAF2] text-[#6A695A]"}`}
          >
            <FontAwesomeIcon icon={faBell} aria-hidden="true" className={`h-5 w-5 ${guestHelpRequests.length > 0 ? "bell-ring" : ""}`} />
            <span className="hidden text-xs font-semibold sm:inline">Help</span>
            {guestHelpRequests.length > 0 && <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-black text-white">{guestHelpRequests.length}</span>}
          </button>}
          <button
            type="button"
            onClick={() => void toggleNotificationSound()}
            aria-pressed={soundEnabled}
            aria-label={soundEnabled ? "Turn order notification sound off" : "Turn order notification sound on"}
            title={soundEnabled ? "Turn sound off" : "Turn sound on"}
            className={`flex h-12 items-center gap-2.5 rounded-xl border px-3 transition hover:-translate-y-0.5 ${soundEnabled ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-800 shadow-[0_0_20px_rgba(52,211,153,0.1)]" : "border-[#748044]/35 bg-[#FCFAF2] text-[#6A695A] hover:border-[#99A269]/50 hover:text-white"}`}
          >
            <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${soundEnabled ? "bg-emerald-400/15" : "bg-[#F7F3E8]"}`}>
              <FontAwesomeIcon icon={soundEnabled ? faBell : faBellSlash} aria-hidden="true" className={`h-5 w-5 ${soundEnabled ? "bell-ring" : ""}`} />
            </span>
            <span className="hidden text-xs font-semibold sm:inline">Sound {soundEnabled ? "On" : "Off"}</span>
          </button>
          {isAdmin && <button
            onClick={() => {
              setError("");
              setShowForm(true);
            }}
            className="rounded-xl bg-[#99A269] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#596333]"
          >
            + Add New Order
          </button>}
        </>} />

        {canSeeGuestRequests && guestRequestsOpen && (
          <section id="guest-help-requests" className="mb-5 scroll-mt-6 rounded-2xl border border-[#596333]/25 bg-[#EEE8D8] p-4 sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-[.18em] text-[#6E6B58]">Live guest support</p>
                <h2 className="mt-1 text-lg font-black">Help requests · {guestHelpRequests.length}</h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void toggleGuestRequestSound()}
                  aria-pressed={guestRequestSoundEnabled}
                  aria-label={guestRequestSoundEnabled ? "Turn guest request sound off" : "Turn guest request sound on"}
                  title={guestRequestSoundEnabled ? "Guest request sound on · click to turn off" : "Guest request sound off · click to turn on"}
                  className={`relative flex h-10 w-10 items-center justify-center rounded-full border transition ${guestRequestSoundEnabled ? "border-emerald-300/50 bg-emerald-400/15 text-emerald-800" : "border-[#748044]/25 bg-[#F7F3E8] text-[#6E6B58]"}`}
                >
                  <FontAwesomeIcon icon={guestRequestSoundEnabled ? faBell : faBellSlash} aria-hidden="true" className={`h-4 w-4 ${guestRequestSoundEnabled ? "bell-ring" : ""}`} />
                </button>
                <span className="rounded-full bg-[#748044]/20 px-3 py-1.5 text-sm font-black">{guestHelpRequests.length} open</span>
              </div>
            </div>
            {guestHelpRequests.length === 0 ? (
              <div className="rounded-xl bg-[#F7F3E8] p-6 text-center text-sm text-[#6E6B58]">No open guest requests.</div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {guestHelpRequests.map((request) => (
                  <article key={request.id} className="rounded-xl border border-[#596333]/20 bg-[#F7F3E8] p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-[#6E6B58]">{guestRequestTables[request.restaurant_table_id] || `Table ${request.restaurant_table_id}`}</p>
                        <p className="mt-1 font-extrabold">{guestRequestLabel(request.request_type)}</p>
                        <p className="mt-1 text-xs text-[#6E6B58]">{new Date(request.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {request.status}</p>
                      </div>
                      <div className="flex shrink-0 gap-2">
                        {request.status === "Open" && <button type="button" disabled={resolvingGuestRequestId === request.id} onClick={() => void resolveGuestRequest(request, "Assigned")} className="rounded-lg bg-amber-300/20 px-2.5 py-1.5 text-xs font-bold text-amber-900 disabled:opacity-50">Take</button>}
                        <button type="button" disabled={resolvingGuestRequestId === request.id} onClick={() => void resolveGuestRequest(request, "Done")} className="rounded-lg bg-emerald-300/25 px-2.5 py-1.5 text-xs font-bold text-emerald-900 disabled:opacity-50">Done</button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {error && (
          <div className="mb-5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
            {error}
          </div>
        )}

        {notice && (
          <div role="status" className="mb-5 rounded-xl border border-green-500/30 bg-green-500/10 p-4 text-sm text-green-300">
            {notice}
          </div>
        )}

        {(isKitchen || isAdmin) && lowStockItems.length > 0 && (
          <section className="mb-5 rounded-xl border border-amber-300/25 bg-amber-300/[0.08] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-amber-800">Low stock · {lowStockItems.length} {lowStockItems.length === 1 ? "ingredient" : "ingredients"}</p>
                <p className="mt-1 text-sm text-[#E7D8C1]">{lowStockItems.slice(0, 4).map((item) => `${item.name}: ${item.quantity} ${item.unit}`).join(" · ")}{lowStockItems.length > 4 ? ` · +${lowStockItems.length - 4} more` : ""}</p>
              </div>
              <Link href="/inventory" className="rounded-lg border border-amber-200/20 px-4 py-2 text-sm font-semibold text-amber-100 hover:bg-amber-100/10">View stock</Link>
            </div>
          </section>
        )}

        {latestNewOrder && (isWaiter || isKitchen || (isAdmin && soundEnabled)) && <OrderArrivalToast
          key={latestNewOrder.orderNumber}
          title={newOrderCount > 1 ? `${newOrderCount} new orders received` : "New order received"}
          message={`${latestNewOrder.orderNumber} · ${latestNewOrder.customer}`}
          onDismiss={() => { setNewOrderCount(0); setLatestNewOrder(null); }}
        />}

        <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {statuses.slice(1).map((status) => (
            <AnimatedStatCard key={status} status={status} value={count(status)} loading={loading} />
          ))}
        </div>

        {showForm && (
          <div className="mb-6 rounded-2xl border border-white/10 bg-[#FCFAF2] p-4 sm:p-5 lg:p-6">
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-xl font-bold">Create New Order</h2>
              <button
                onClick={resetForm}
                className="rounded-lg bg-[#F7F3E8] px-3 py-2 text-sm text-[#6E6B58] hover:bg-[#E5DFC9]"
              >
                Close
              </button>
            </div>

            {formOptionsLoading && (
              <p role="status" className="mb-4 rounded-xl border border-[#748044]/20 bg-[#F7F3E8] px-4 py-3 text-sm text-[#6A695A]">
                Loading menu and table options…
              </p>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-2 block text-sm text-[#6A695A]">
                  Customer Name *
                </label>
                <input
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Enter customer name"
                  className="w-full rounded-lg border border-white/10 bg-[#F7F3E8] p-3 outline-none focus:border-[#99A269]"
                />
              </div>

              <div>
                <label className="mb-2 block text-sm text-[#6A695A]">
                  Customer Phone
                </label>
                <input
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="Enter phone number"
                  className="w-full rounded-lg border border-white/10 bg-[#F7F3E8] p-3 outline-none focus:border-[#99A269]"
                />
              </div>

              <div>
                <label className="mb-2 block text-sm text-[#6A695A]">
                  Order Type
                </label>
                <select
                  value={orderType}
                  onChange={(e) => setOrderType(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#F7F3E8] p-3 outline-none"
                >
                  <option>Dine In</option>
                  <option>Takeaway</option>
                  <option>Delivery</option>
                </select>
              </div>

              {orderType === "Dine In" && (
                <div>
                  <label className="mb-2 block text-sm text-[#6A695A]">Restaurant Table</label>
                  <select
                    value={selectedTableId}
                    onChange={(e) => setSelectedTableId(e.target.value)}
                    disabled={availableTables.length === 0}
                    className="w-full rounded-lg border border-white/10 bg-[#F7F3E8] p-3 outline-none"
                  >
                    {availableTables.length === 0 ? <option value="">No available tables</option> : availableTables.map((table) => (
                      <option key={table.id} value={table.id}>{table.table_number}</option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="mb-2 block text-sm text-[#6A695A]">
                  Payment Method
                </label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#F7F3E8] p-3 outline-none"
                >
                  <option>Cash</option>
                  <option>Card</option>
                  <option>Online</option>
                </select>
              </div>
            </div>

            <div className="mt-6 rounded-xl border border-white/10 bg-[#F7F3E8] p-4">
              <h3 className="mb-4 font-semibold">Add Menu Items</h3>

              {menuItems.length === 0 ? (
                <p className="text-sm text-yellow-800">
                  No available menu items. Add items on the Menu page first.
                </p>
              ) : (
                <div className="flex flex-col gap-3 sm:flex-row">
                  <select
                    value={selectedMenuId}
                    onChange={(e) => {
                      setSelectedMenuId(e.target.value);
                      setSelectedMenuSize("");
                    }}
                    className="flex-1 rounded-lg border border-white/10 bg-[#FCFAF2] p-3 outline-none"
                  >
                    <option value="">Select menu item</option>
                    {menuItems.map((item) => (
                      <option key={item.id} value={item.id}>
                        {menuItemOptionLabel(item)}
                      </option>
                    ))}
                  </select>

                  {selectedOrderSizeOptions.length > 1 && (
                    <select
                      value={selectedMenuSize}
                      onChange={(e) => setSelectedMenuSize(e.target.value)}
                      className="w-full rounded-lg border border-white/10 bg-[#FCFAF2] p-3 outline-none md:w-36"
                    >
                      <option value="">Choose size</option>
                      {selectedOrderSizeOptions.map((size) => (
                        <option key={size.label} value={size.label}>
                          {size.label} - Rs. {size.price.toLocaleString()}
                        </option>
                      ))}
                    </select>
                  )}

                  <input
                    type="number"
                    min="1"
                    value={selectedQuantity}
                    onChange={(e) => setSelectedQuantity(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-[#FCFAF2] p-3 outline-none md:w-24"
                  />

                  <button
                    onClick={addItemToCart}
                    className="rounded-lg bg-[#596333] px-5 py-3 font-semibold hover:bg-[#99A269]"
                  >
                    Add Item
                  </button>
                </div>
              )}

              {cart.length > 0 && (
                <div className="mt-5 space-y-3">
                  {cart.map((item) => (
                    <div
                      key={`${item.deal_id ? `deal-${item.deal_id}` : item.menu_item_id}-${item.size || "standard"}`}
                      className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3 text-sm"
                    >
                      <div>
                        <p className="font-semibold">{item.item_name}</p>
                        <p className="text-[#6A695A]">
                          {item.quantity} ×
                        </p>
                      </div>

                      <div className="flex items-center gap-4">
                        <span className="font-semibold">
                          Rs. {(item.quantity * item.unit_price).toLocaleString()}
                        </span>
                        <button
                          onClick={() => removeCartItem(item.menu_item_id, item.size, item.deal_id)}
                          className="text-red-300 hover:text-red-800"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}

                  <div className="pt-2 text-right text-lg font-bold">
                    Total: Rs. {subtotal.toLocaleString()}
                  </div>
                </div>
              )}
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-3">
              <button
                onClick={resetForm}
                className="rounded-xl border border-white/10 px-5 py-3 text-sm text-[#6A695A] hover:bg-white/5"
              >
                Cancel
              </button>

              <button
                onClick={createOrder}
                disabled={saving || cart.length === 0}
                className="rounded-xl bg-[#99A269] px-6 py-3 text-sm font-semibold text-white hover:bg-[#596333] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? "Saving Order..." : "Save Order"}
              </button>
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-white/10 bg-[#FCFAF2] p-4 sm:p-5 lg:p-6">
          <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-xl font-bold">All Orders</h2>
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setVisibleOrderLimit(orderPageSize);
              }}
              placeholder="Search order or customer..."
              className="w-full rounded-xl border border-white/10 bg-[#F7F3E8] px-4 py-3 text-sm outline-none focus:border-[#99A269] md:max-w-xs"
            />
          </div>

          <div className="mb-6 flex flex-wrap items-center gap-2">
            {statuses.map((status) => (
              <button
                key={status}
                onClick={() => {
                  setFilter(status);
                  setVisibleOrderLimit(15);
                }}
                className={`ros-hover-shine rounded-xl px-4 py-2 text-sm font-medium transition ${
                  filter === status
                    ? "bg-[#99A269] text-white"
                    : "bg-[#F7F3E8] text-[#6A695A] hover:bg-[#E5DFC9]"
                }`}
              >
                {status} ({count(status)})
              </button>
            ))}
          
    <label className="ml-auto flex items-center gap-2 text-sm font-medium text-[#414923]">
      <span>Show</span>
      <select
        value={orderPageSize}
        onChange={(e) => {
          const size = Number(e.target.value);
          setOrderPageSize(size);
          setVisibleOrderLimit(size);
        }}
        className="rounded-xl border border-[#748044]/35 bg-[#F7F3E8] px-3 py-2 text-sm text-[#414923]"
      >
        {[15, 25, 30, 40, 50, 75, 100].map((size) => (
          <option key={size} value={size}>{size}</option>
        ))}
      </select>
    </label>
</div>

          {loading ? (
            <p className="py-10 text-center text-[#6A695A]">
              Loading orders from Supabase...
            </p>
          ) : isAdmin || isCashier || isWaiter || isKitchen ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {displayedOrders.map((order) => (
                <article key={order.id} className="ros-hover-shine group min-w-0 rounded-2xl border border-[#596333]/20 bg-[#F7F3E8] p-3 shadow-sm transition duration-200 hover:-translate-y-1 hover:border-[#748044]/50 hover:shadow-xl">
                  <header className="flex items-start justify-between gap-3 border-b border-[#596333]/15 pb-3">
                    <div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#6A695A]">Order</p><h3 className="mt-1 break-all text-base font-black text-[#28291F]">#{order.order_number}</h3><p className="mt-1 text-xs text-[#6A695A]">{new Date(order.time).toLocaleString()}</p></div>
                    <div className="flex shrink-0 flex-col items-end gap-2"><span className={`rounded-full px-3 py-1 text-xs font-bold ${statusColors[order.status] || ""}`}>{order.status}</span>{canViewPaymentDetails && <button type="button" onClick={() => printReceipt(order)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#596333]/25 bg-[#FCFAF2] px-2.5 py-2 text-xs font-bold text-[#414923] transition hover:bg-[#EEE8D8]"><FontAwesomeIcon icon={faPrint} aria-hidden="true" />Print receipt</button>}</div>
                  </header>

                  <div className="mt-4 grid grid-cols-2 gap-3 text-sm"><div><p className="text-[10px] font-bold uppercase tracking-wide text-[#6A695A]">Customer</p><p className="mt-1 truncate font-semibold">{order.customer || "Walk-in Customer"}</p></div><div><p className="text-[10px] font-bold uppercase tracking-wide text-[#6A695A]">Order type</p><p className="mt-1 font-semibold">{order.type}{order.type === "Dine In" && order.tableNumber ? ` · ${orderTableLabel(order.tableNumber)}` : ""}</p></div></div>

                  <section className="mt-4 rounded-xl border border-[#596333]/15 bg-[#FCFAF2] p-3"><div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[#596333]"><FontAwesomeIcon icon={faReceipt} aria-hidden="true" />Items · {order.lines.reduce((sum, line) => sum + line.quantity, 0)}</div>{order.lines.length ? <OrderLinesByRound lines={order.lines} showPrice /> : <p className="text-sm text-[#514F42]">{order.items}</p>}<div className="mt-3 flex justify-between border-t border-[#596333]/15 pt-3 text-base font-black"><span>Total</span><span>Rs {order.total.toLocaleString("en-PK", { minimumFractionDigits: 2 })}</span></div></section>

                  <div className="mt-4 grid gap-3 sm:grid-cols-2">{canViewPaymentDetails ? (<>
                    <label className="text-[10px] font-bold uppercase tracking-wide text-[#6A695A]">Payment method<select value={order.paymentMethod} onChange={(event) => void updatePaymentMethod(order.id, event.target.value)} className={`mt-1.5 w-full rounded-lg border px-2.5 py-2.5 text-xs font-semibold normal-case outline-none focus:border-[#748044] border-[#596333]/25 bg-[#FCFAF2] text-[#28291F]`}><option value="">Select method</option><option value="Cash">Cash</option><option value="Card">Card</option><option value="Online">Online</option></select></label>
                    <label className="text-[10px] font-bold uppercase tracking-wide text-[#6A695A]">Payment status<select value={order.paymentStatus} onChange={(event) => void updatePaymentStatus(order.id, event.target.value)} className={`mt-1.5 w-full rounded-lg border px-2.5 py-2.5 text-xs font-semibold normal-case outline-none focus:border-[#748044] ${
  order.paymentStatus === "Unpaid"
    ? "border-red-700 bg-red-600 text-white shadow-[0_0_10px_rgba(239,68,68,0.75),0_0_24px_rgba(239,68,68,0.5)] focus:border-red-500"
    : "border-[#596333]/25 bg-[#FCFAF2] text-[#28291F]"
}`}><option value="Unpaid">Unpaid</option><option value="Paid">Paid</option></select></label></>) : (<><div className="text-[10px] font-bold uppercase tracking-wide text-[#6A695A]">Payment method<p className="mt-1.5 text-xs font-semibold normal-case text-[#28291F]">{order.paymentMethod || "Not recorded"}</p></div><div className="text-[10px] font-bold uppercase tracking-wide text-[#6A695A]">Payment status<p className={`mt-1.5 inline-block rounded-full px-2.5 py-1 text-xs font-semibold normal-case ${order.paymentStatus === "Unpaid" ? "bg-red-600 text-white" : "bg-[#F7F3E8] text-[#28291F]"}`}>{order.paymentStatus}</p></div></>)}
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-3 border-t border-[#596333]/15 pt-3"><div><span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${statusColors[order.status] || ""}`}>{order.status}</span><div className="mt-2 flex w-28 gap-1" role="img" aria-label={`Progress: ${order.status}`}>{workflowStages.map((stage, index) => <span key={stage} title={stage} className={`h-1.5 flex-1 rounded-full ${index <= workflowStages.indexOf(order.status) ? "bg-[#99A269]" : "bg-[#596333]/15"}`} />)}</div></div><div className="flex flex-wrap justify-end gap-2">
                    {(isAdmin || isWaiter) && order.isQrOrder && order.status === "Pending" && <button onClick={() => void updateStatus(order.id, "Preparing")} className="rounded-lg bg-[#596333] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#414923]">Approve QR</button>}{isWaiter && order.isQrOrder && order.status === "Pending" && <button type="button" onClick={() => setPendingCancel(order)} className="rounded-lg border border-red-700/20 px-3 py-2 text-xs font-bold text-red-800 transition hover:bg-red-100">Cancel</button>}
                    {isAdmin && <select value={order.status} onChange={(event) => void updateStatus(order.id, event.target.value as OrderStatus)} className="max-w-32 rounded-lg border border-[#596333]/25 bg-[#FCFAF2] px-2 py-2 text-xs font-semibold text-[#28291F] outline-none"><option value={order.status}>{order.status}</option>{statuses.slice(1).filter((status) => status !== order.status).map((status) => <option key={status} value={status}>{status}</option>)}</select>}{isKitchen && <select value={order.status} onChange={(event) => void updateStatus(order.id, event.target.value as OrderStatus)} className="max-w-32 rounded-lg border border-[#596333]/25 bg-[#FCFAF2] px-2 py-2 text-xs font-semibold text-[#28291F] outline-none">{["Preparing", "Ready", "Completed"].map((status) => <option key={status} value={status}>{status}</option>)}</select>}
                    {isAdmin && <button type="button" onClick={() => setPendingDelete(order)} className="rounded-lg border border-red-700/20 px-3 py-2 text-xs font-bold text-red-800 transition hover:bg-red-100">Delete</button>}
                  </div></div>

                  {isAdmin && <div className="mt-3 flex flex-wrap items-center gap-2">{order.status === "Cancelled" ? <span className="rounded-full bg-red-100 px-2.5 py-1 text-[10px] font-bold text-red-800">{order.inventoryDeducted ? "Stock returned" : "Cancelled"}</span> : order.inventoryDeducted ? <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[10px] font-bold text-emerald-900">Stock deducted</span> : order.recipeTargets.filter((item) => !item.hasRecipe && item.menuItemId != null).map((item) => <Link key={`${item.menuItemId}-${item.variant}`} href={`/recipes?menuItemId=${item.menuItemId}&variant=${encodeURIComponent(item.variant)}&orderId=${order.id}&orderNumber=${encodeURIComponent(order.order_number)}`} className="rounded-lg border border-amber-700/20 bg-amber-100 px-3 py-2 text-xs font-bold text-amber-900">Add Recipe · {item.itemName}</Link>)}</div>}
                </article>
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[850px] text-left text-sm">
                <thead>
                  <tr className="border-b border-white/10 text-[#6A695A]">
                    <th className="p-4">Order ID</th>
                    {!isKitchen && <th className="p-4">Customer</th>}
                    <th className="p-4">Items</th>
                    {!isKitchen && <th className="p-4">Total</th>}
                    <th className="p-4">Type</th>
                    {canViewPaymentDetails && <th className="p-4">Payment Method</th>}
                    {canViewPaymentDetails && <th className="p-4">Payment Status</th>}
                    {canViewPaymentDetails && <th className="p-4">Payment Update</th>}
                    <th className="p-4">Status</th>
                    {isAdmin && <th className="p-4">Inventory</th>}
                    {(isAdmin || isKitchen || isWaiter) && <th className="p-4">Update</th>}
                    {isAdmin && <th className="p-4">Delete</th>}
                  </tr>
                </thead>

                <tbody>
                  {displayedOrders.map((order) => (
                    <tr
                      key={order.id}
                      className="border-b border-white/5 hover:bg-white/[0.03]"
                    >
                      <td className="p-4 font-semibold">
                        #{order.order_number}
                      </td>
                      {!isKitchen && <td className="p-4">{order.customer}</td>}
                      <td className="max-w-48 p-4 text-[#6A695A]">
                        {order.lines.some((line) => (line.round ?? 0) > 0)
                          ? <OrderLinesByRound lines={order.lines} showPrice={false} />
                          : order.items}
                      </td>
                      {!isKitchen && <td className="p-4 font-semibold">
                        Rs. {order.total.toLocaleString()}
                      </td>}
                      <td className="p-4">{order.type}{order.type === "Dine In" && order.tableNumber ? ` · ${orderTableLabel(order.tableNumber)}` : ""}</td>
                      {canViewPaymentDetails && <td className="p-4">
                        {(isAdmin || isCashier) ? <select
                          value={order.paymentMethod}
                          onChange={(event) => updatePaymentMethod(order.id, event.target.value)}
                          className={`rounded-lg border px-2 py-2 text-xs outline-none border-white/10 bg-[#F7F3E8] text-[#28291F]`}
                        >
                          <option value="">Select method</option>
                          <option value="Cash">Cash</option>
                          <option value="Card">Card</option>
                          <option value="Online">Online</option>
                        </select> : <span>{order.paymentMethod || "Not recorded"}</span>}
                      </td>}
                      {canViewPaymentDetails && <td className="p-4">
                        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${
                          order.paymentStatus === "Paid"
                            ? "bg-green-500/15 text-green-300"
                            : "bg-yellow-500/15 text-yellow-800"
                        }`}>
                          {order.paymentStatus}
                        </span>
                      </td>}
                      {canViewPaymentDetails && <td className="p-4">
                        <select
                          value={order.paymentStatus}
                          onChange={(e) =>
                            updatePaymentStatus(order.id, e.target.value)
                          }
                          className={`rounded-lg border px-2 py-2 text-xs outline-none ${
  order.paymentStatus === "Unpaid"
    ? "border-red-700 bg-red-600 text-white shadow-[0_0_10px_rgba(239,68,68,0.75),0_0_24px_rgba(239,68,68,0.5)]"
    : "border-white/10 bg-[#F7F3E8] text-[#28291F]"
}`}
                        >
                          <option value="Unpaid">Unpaid</option>
                          <option value="Paid">Paid</option>
                        </select>
                      </td>}
                      <td className="p-4">
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-semibold ${statusColors[order.status] || ""}`}
                        >
                          {order.status}
                        </span>
                        {order.status === "Cancelled" ? (
                          <span className="mt-2 block text-[10px] text-red-800/70">Order cancelled</span>
                        ) : (
                          <>
                            <div className="mt-2 flex w-28 gap-1" role="img" aria-label={`Progress: ${order.status}`}>
                              {workflowStages.map((stage, index) => (
                                <span key={stage} title={stage} className={`h-1.5 flex-1 rounded-full ${index <= workflowStages.indexOf(order.status) ? "bg-[#99A269]" : "bg-white/10"}`} />
                              ))}
                            </div>
                            <span className="mt-1 block text-[10px] text-[#6A695A]/75">
                              {order.status === "Completed" ? "Order complete" : `Next: ${workflowStages[workflowStages.indexOf(order.status) + 1]}`}
                            </span>
                          </>
                        )}
                      </td>
                      {isAdmin && <td className="p-4">
                        {order.status === "Cancelled" ? (
                          <span className="rounded-full bg-[#F7F3E8] px-3 py-1 text-xs font-semibold text-[#6E6B58]/70">
                            {order.inventoryDeducted ? "Stock returned" : "Cancelled"}
                          </span>
                        ) : order.inventoryDeducted ? (
                          <span className="rounded-full bg-green-500/15 px-3 py-1 text-xs font-semibold text-green-300">Deducted</span>
                        ) : (
                          <div className="flex min-w-32 flex-col items-start gap-2">
                            {order.recipeTargets.filter((item) => !item.hasRecipe && item.menuItemId != null).map((item) => (
                              <Link
                                key={`${item.menuItemId}-${item.variant}`}
                                href={`/recipes?menuItemId=${item.menuItemId}&variant=${encodeURIComponent(item.variant)}&orderId=${order.id}&orderNumber=${encodeURIComponent(order.order_number)}`}
                                className="rounded-lg border border-amber-300/25 bg-amber-300/10 px-3 py-2 text-left text-xs font-semibold text-amber-100 hover:bg-amber-300/20"
                                aria-label={`Add recipe for ${item.itemName}`}
                                title={`Add recipe for ${item.itemName}`}
                              >
                                Add Recipe
                              </Link>
                            ))}
                            {!order.recipeTargets.some((item) => !item.hasRecipe && item.menuItemId != null) && (
                              <span className="rounded-full bg-[#F7F3E8] px-3 py-1 text-xs font-semibold text-[#6E6B58]/70">
                                {order.status === "Ready" || order.status === "Completed" ? "Recipe saved" : "When Ready or Completed"}
                              </span>
                            )}
                          </div>
                        )}
                      </td>}
                      {(isAdmin || isKitchen) && <td className="p-4"><div className="flex min-w-40 flex-col items-start gap-2">
                        {isAdmin && order.isQrOrder && order.status === "Pending" && <button onClick={() => void updateStatus(order.id, "Preparing")} className="rounded-xl bg-[#748044] px-4 py-2 text-xs font-bold text-white">Approve &amp; send to kitchen</button>}
                        <select value={order.status} onChange={(e) => updateStatus(order.id, e.target.value as OrderStatus)} className={`rounded-lg border px-2 py-2 text-xs outline-none border-white/10 bg-[#F7F3E8] text-[#28291F]`}>{order.status === "Pending" && <option value="Pending" disabled>Pending review</option>}{(isKitchen ? ["Preparing", "Ready", "Completed"] : statuses.slice(1)).map((status) => <option key={status} value={status}>{status}</option>)}</select>
                      </div></td>}
                      {isWaiter && <td className="p-3 sm:p-4">{order.isQrOrder && order.status === "Pending" ? <div className="min-w-48 rounded-xl border border-[#748044]/30 bg-[#EEE8D8] p-2.5"><p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-[#596333]">Guest order · awaiting review</p><button onClick={() => void updateStatus(order.id, "Preparing")} className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#414923] bg-gradient-to-r from-[#596333] to-[#748044] px-3 py-3 text-xs font-extrabold text-white shadow-lg shadow-[#596333]/20 transition hover:-translate-y-0.5 hover:shadow-xl"><FontAwesomeIcon icon={faCircleCheck} aria-hidden="true" className="h-4 w-4" />Approve &amp; send to kitchen</button><button type="button" onClick={() => setPendingCancel(order)} className="mt-2 w-full rounded-lg border border-red-700/25 bg-red-50 px-3 py-2.5 text-xs font-bold text-red-800 transition hover:bg-red-100">Cancel guest order</button></div> : <span className="text-xs text-[#6A695A]">{order.isQrOrder ? "Sent" : "Kitchen updates this order"}</span>}</td>}
                      {isAdmin && <td className="p-4">
                        <button
                          onClick={() => setPendingDelete(order)}
                          className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300 hover:bg-red-500/20"
                        >
                          Delete
                        </button>
                      </td>}
                    </tr>
                  ))}
                </tbody>
              </table>

              {filteredOrders.length === 0 && (
                <p className="py-10 text-center text-[#6A695A]">
                  No orders found.
                </p>
              )}
            </div>
          )}
          {!loading && remainingOrderCount > 0 && (
            <div className="mt-5 flex flex-col items-center gap-2 border-t border-[#596333]/15 pt-5">
              <p className="text-xs text-[#6A695A]">Showing {displayedOrders.length} of {filteredOrders.length} orders</p>
              <button
                type="button"
                onClick={() => setVisibleOrderLimit((limit) => limit + 15)}
                className="rounded-xl border border-[#748044]/35 bg-[#F7F3E8] px-5 py-2.5 text-sm font-bold text-[#414923] hover:bg-[#E5DFC9]"
              >
                See more orders ({remainingOrderCount} remaining)
              </button>
            </div>
          )}
        </div>
      </div>
      {pendingDelete && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && deletingOrderId === null) setPendingDelete(null);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-order-title"
            className="w-full max-w-sm rounded-2xl border border-[#748044]/40 bg-[#EEE8D8] p-6 shadow-2xl shadow-black/40"
          >
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-red-500/10 text-red-300">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5">
                <path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <h2 id="delete-order-title" className="text-lg font-bold text-white">Do you really want to delete it?</h2>
            <p className="mt-2 text-sm text-[#6A695A]">Order #{pendingDelete.order_number} will be removed.</p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                disabled={deletingOrderId !== null}
                onClick={() => setPendingDelete(null)}
                className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-[#41412F] hover:bg-white/5 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingOrderId !== null}
                onClick={() => void deleteOrder(pendingDelete.id)}
                className="rounded-xl bg-red-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-400 disabled:cursor-wait disabled:opacity-60"
              >
                {deletingOrderId === pendingDelete.id ? "Deleting…" : "Delete"}
              </button>
            </div>
          </section>
        </div>,
        document.body
      )}
      {pendingCancel && (
        createPortal(<div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget && cancellingOrderId === null) setPendingCancel(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="cancel-order-title" className="w-full max-w-sm rounded-2xl border border-[#748044]/40 bg-[#EEE8D8] p-6 shadow-2xl shadow-black/40">
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-amber-400/10 text-amber-800"><span aria-hidden="true" className="text-xl">!</span></div>
            <h2 id="cancel-order-title" className="text-lg font-bold text-white">Cancel this order?</h2>
            <p className="mt-2 text-sm text-[#6A695A]">{isWaiter && pendingCancel.isQrOrder && pendingCancel.status === "Pending" ? `Guest order #${pendingCancel.order_number} will be cancelled before it reaches the kitchen. No ingredients have been deducted.` : `Order #${pendingCancel.order_number} will be cancelled. Any ingredients already deducted will be returned to inventory.`}</p>
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" disabled={cancellingOrderId !== null} onClick={() => setPendingCancel(null)} className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-[#41412F] hover:bg-white/5 disabled:opacity-50">Keep order</button>
              <button type="button" disabled={cancellingOrderId !== null} onClick={() => void updateStatus(pendingCancel.id, "Cancelled", true)} className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-[#F7F3E8] transition hover:bg-amber-400 disabled:cursor-wait disabled:opacity-60">{cancellingOrderId === pendingCancel.id ? "Cancelling…" : "Cancel order"}</button>
            </div>
          </section>
        </div>, document.body)
      )}
    </main>
  );
}
