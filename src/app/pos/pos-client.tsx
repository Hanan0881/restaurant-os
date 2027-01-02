"use client";

import HoldButton from "@/components/hold-button";

import OfflineBills from "@/components/offline-bills";
import OfflineDineInOrders from "@/components/offline-dinein-orders";
import { printBill, queueBill } from "@/lib/offline-bills";
import { CHANGED_EVENT, cachedUserId, isNetworkError, newRef, placeWaiterOrder, queueOrder, readOrders } from "@/lib/offline-dinein";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faMagnifyingGlass, faBurger, faCartShopping, faBasketShopping, faPaperPlane, faCashRegister } from "@fortawesome/free-solid-svg-icons";
import { createClient } from "../../lib/supabase-browser";
import PageHeading from "../../components/page-heading";
import { useAppRole } from "../../components/app-role-context";
import { priceAfterDiscount } from "@/lib/menu-pricing";
import { useCartFlyAnimation } from "@/components/cart-fly-animation";

const supabase = createClient();

function temporaryOrderNumber(prefix: string) {
  return `${prefix}-${Date.now()}`;
}

type Product = {
  id: number;
  name: string;
  category: string;
  price: number;
  price_medium: number;
  price_large: number;
  price_xl: number;
  discount_percentage: number;
  description: string;
  image_url: string | null;
  dealPrice?: number;
  dealId?: number;
  bundleItems?: { id: number; name: string; quantity: number; price: number }[];
  modifierGroups?: ModifierGroup[];
  soldOut?: boolean;
};
type ModifierGroup = { id: number; name: string; selection_mode: "single" | "multiple"; required: boolean; options: { id: number; name: string; price_delta: number }[] };

type RestaurantTable = {
  id: number;
  table_number: string;
  status: "Available" | "Occupied" | "Reserved";
};

type CartItem = {
  product: Product;
  quantity: number;
  size: string | null;
  unitPrice: number;
  modifierOptionIds: number[];
  modifierSummary: string;
  takeawayQty?: number;
};
type PendingCustomization = { size: string | null; optionIds: number[]; summary: string; price: number; quantity: number };

function sizeOptionsFor(product: Product) {
  return [
    { label: "Small", originalPrice: product.price },
    { label: "Medium", originalPrice: product.price_medium },
    { label: "Large", originalPrice: product.price_large },
    { label: "XL", originalPrice: product.price_xl },
  ].filter((size) => size.originalPrice > 0).map((size) => ({
    ...size,
    price: priceAfterDiscount(size.originalPrice, product.discount_percentage),
  }));
}

function hasSizePrices(product: Product) {
  return sizeOptionsFor(product).length > 1;
}

const money = (amount: number) => `Rs ${amount.toLocaleString("en-PK", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})}`;

function compactPriceRange(prices: number[]) {
  const format = (amount: number) => amount.toLocaleString("en-PK", { maximumFractionDigits: 2 });
  const lowest = Math.min(...prices);
  const highest = Math.max(...prices);
  return lowest === highest ? `Rs ${format(lowest)}` : `Rs ${format(lowest)}–${format(highest)}`;
}


export default function POSPage() {
  const appRole = useAppRole();
  const isWaiter = appRole === "waiter";
  const isCashier = appRole === "cashier";
  const productGridRef = useRef<HTMLDivElement>(null);
  const cartTargetRef = useRef<HTMLButtonElement>(null);
  const { flyToCart, cartFlyLayer } = useCartFlyAnimation(cartTargetRef);
  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedSizeProduct, setSelectedSizeProduct] = useState<Product | null>(null);
  const [selectedModalSize, setSelectedModalSize] = useState("");
  const [modalQuantity, setModalQuantity] = useState(1);
  const [selectedModifiers, setSelectedModifiers] = useState<Record<number, number[]>>({});
  const [pendingCustomizations, setPendingCustomizations] = useState<Record<number, PendingCustomization>>({});
  const [cartOpen, setCartOpen] = useState(false);
  const selectedSizeOptions = selectedSizeProduct ? sizeOptionsFor(selectedSizeProduct) : [];
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [selType, setSelType] = useState("Dine In");
  const setOrderType = setSelType;
  const hasDineItems = cart.some((item) => item.quantity - Math.min(item.takeawayQty ?? 0, item.quantity) > 0);
  const orderType = selType === "Delivery" ? "Delivery" : hasDineItems ? "Dine In" : selType;
  const [restaurantTables, setRestaurantTables] = useState<RestaurantTable[]>([]);
  const [tableId, setTableId] = useState("");
  const [tablesLoading, setTablesLoading] = useState(true);
  const [payment, setPayment] = useState("Cash");
  const [wantReceipt, setWantReceipt] = useState(true);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<{
    id: string;
    total: number;
    offline?: boolean;
  } | null>(null);
  const [pendingTables, setPendingTables] = useState<Set<number>>(new Set());

  useEffect(() => {
    if (!isWaiter) return;
    let alive = true;
    const refresh = () => { void readOrders().then((list) => { if (alive) setPendingTables(new Set(list.map((o) => o.tableId))); }); };
    refresh();
    window.addEventListener(CHANGED_EVENT, refresh);
    return () => { alive = false; window.removeEventListener(CHANGED_EVENT, refresh); };
  }, [isWaiter]);

  useEffect(() => {
    if (cart.length === 0) setCartOpen(false);
  }, [cart.length]);

  useEffect(() => {
    if (!confirmation) return;

    const timer = window.setTimeout(() => {
      setConfirmation(null);
    }, confirmation.offline ? 8000 : 2000);

    return () => window.clearTimeout(timer);
  }, [confirmation]);

  useEffect(() => {
    async function loadMenu() {
      const restoreCachedMenu = () => {
        try {
          const saved = localStorage.getItem("ros-pos-menu-v1");
          if (!saved) return false;
          const parsed = JSON.parse(saved) as Product[];
          if (!Array.isArray(parsed) || !parsed.length) return false;
          setProducts(parsed);
          return true;
        } catch {
          return false;
        }
      };
      const { data, error } = await supabase
        .from("menu_items")
        .select("*")
        .order("name");

      if (error) {
        if (!restoreCachedMenu()) setError(error.message);
      } else {
        const menuProducts: Product[] = (data || []).map((item) => ({
            id: item.id,
            name: item.name,
            category: item.category || "Other",
            price: Number(item.price),
            price_medium: Number(item.price_medium ?? 0),
            price_large: Number(item.price_large ?? 0),
            price_xl: Number(item.price_xl ?? 0),
            discount_percentage: Number(item.discount_percentage || 0), soldOut: item.is_available === false,
            description: item.description || "",
            image_url: item.image_url || (item.name?.toLowerCase() === "pizza" ? "https://qaxsytzaooeygymzgidt.supabase.co/storage/v1/object/public/product-images/Pizza%20.png" : null),
          }));
        const [{ data: dealRows }, { data: dealItemRows }, { data: modifierGroups }, { data: modifierOptions }] = await Promise.all([
          supabase.from("menu_deals").select("id, name, discount_percentage, image_url, is_available").order("name"),
          supabase.from("menu_deal_items").select("deal_id, menu_item_id, quantity"),
          supabase.from("menu_item_modifier_groups").select("id, menu_item_id, name, selection_mode, required, sort_order").order("sort_order"),
          supabase.from("menu_item_modifier_options").select("id, group_id, name, price_delta, sort_order").order("sort_order"),
        ]);
        for (const product of menuProducts) {
          product.modifierGroups = (modifierGroups || []).filter((group) => Number(group.menu_item_id) === product.id).map((group) => ({
            id: Number(group.id), name: group.name, selection_mode: group.selection_mode, required: Boolean(group.required),
            options: (modifierOptions || []).filter((option) => Number(option.group_id) === Number(group.id)).map((option) => ({ id: Number(option.id), name: option.name, price_delta: Number(option.price_delta) })),
          }));
        }
        const menuById = new Map(menuProducts.map((item) => [item.id, item]));
        const deals: Product[] = (dealRows || []).flatMap((deal) => {
          const rows = (dealItemRows || []).filter((row) => Number(row.deal_id) === Number(deal.id));
          const bundleItems = rows.flatMap((row) => {
            const component = menuById.get(Number(row.menu_item_id));
            return component ? [{ id: component.id, name: component.name, quantity: Number(row.quantity), price: component.price }] : [];
          });
          if (!bundleItems.length || bundleItems.length !== rows.length || bundleItems.some((item) => menuById.get(item.id)?.soldOut)) return [];
          const dealPrice = bundleItems.reduce((sum, item) => sum + priceAfterDiscount(item.price, Number(deal.discount_percentage || 0)) * item.quantity, 0);
          return [{
            id: -Number(deal.id), dealId: Number(deal.id), name: deal.name, category: "Deals",
            price: bundleItems.reduce((sum, item) => sum + item.price * item.quantity, 0),
            price_medium: 0, price_large: 0, price_xl: 0,
            discount_percentage: Number(deal.discount_percentage || 0),
            dealPrice,
            description: bundleItems.map((item) => `${item.quantity}× ${item.name}`).join(" · "),
            image_url: deal.image_url || null, bundleItems, soldOut: deal.is_available === false,
          }];
        });
        const allProducts = [...menuProducts, ...deals]; setProducts(allProducts); try { localStorage.setItem("ros-pos-menu-v1", JSON.stringify(allProducts)); } catch {}
      }

      setLoading(false);
    }

    loadMenu();
  }, []);

  useEffect(() => {
    async function loadTables() {
      const { data, error } = await supabase
        .from("restaurant_tables")
        .select("id, table_number, status")
        .in("status", ["Available", "Occupied"])
        .order("table_number");

      if (error) {
        let cachedTables: RestaurantTable[] = [];
        try {
          const parsed = JSON.parse(localStorage.getItem("ros-pos-tables-v1") || "[]");
          if (Array.isArray(parsed)) cachedTables = parsed as RestaurantTable[];
        } catch {}
        if (cachedTables.length) {
          const fallback = cachedTables;
          setRestaurantTables(fallback);
          setTableId((current) => current || String(fallback[0].id));
        } else {
          setError(`Could not load restaurant tables: ${error.message}`);
        }
      } else {
        const availableTables = (data || []) as RestaurantTable[]; try { localStorage.setItem("ros-pos-tables-v1", JSON.stringify(availableTables)); } catch {}
        setRestaurantTables(availableTables);
        setTableId((current) => current && availableTables.some((item) => String(item.id) === current)
          ? current
          : String(availableTables[0]?.id ?? ""));
      }
      setTablesLoading(false);
    }

    void loadTables();
  }, [isWaiter]);

  const categories = [
    "All",
    ...Array.from(new Set(products.map((p) => p.category))),
  ];

  const filteredProducts = products.filter((product) => {
    const matchesCategory =
      category === "All" || product.category === category;
    const matchesSearch = product.name
      .toLowerCase()
      .includes(search.toLowerCase());

    return matchesCategory && matchesSearch;
  }).sort((a, b) => Number(Boolean(a.soldOut)) - Number(Boolean(b.soldOut)));

  useEffect(() => {
    const grid = productGridRef.current;
    if (loading || !grid) return;

    const updateSharedCardHeight = () => {
      const cards = Array.from(grid.querySelectorAll<HTMLElement>("[data-pos-menu-card]"));
      if (cards.length === 0) {
        grid.style.removeProperty("--pos-menu-card-height");
        return;
      }

      // On laptop/desktop, let each CSS grid row size to its own tallest card.
      // Sharing the tallest height across the entire menu creates large blank
      // areas in shorter rows. Keep the previous shared sizing on phone/tablet.
      if (window.matchMedia("(min-width: 1280px)").matches) {
        grid.style.removeProperty("--pos-menu-card-height");
        return;
      }

      // Measure natural row heights first, then let every row use the tallest one.
      grid.style.removeProperty("--pos-menu-card-height");
      const tallestCard = Math.ceil(Math.max(...cards.map((card) => card.getBoundingClientRect().height)));
      grid.style.setProperty("--pos-menu-card-height", `${tallestCard}px`);
    };

    let frame = 0;
    const scheduleUpdate = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(updateSharedCardHeight);
    };
    window.addEventListener("resize", scheduleUpdate);
    updateSharedCardHeight();

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", scheduleUpdate);
      grid.style.removeProperty("--pos-menu-card-height");
    };
  }, [category, loading, products, search]);

  const addToCart = (
    product: Product,
    size: string | null = null,
    unitPrice: number = priceAfterDiscount(product.price, product.discount_percentage),
    sourceElement: HTMLElement | null = null,
    modifierOptionIds: number[] = [],
    modifierSummary = "",
    quantity = 1
  ) => {
    if (product.soldOut) { setError(`${product.name} is sold out.`); return; }
    setError("");
    setConfirmation(null);
    flyToCart(sourceElement, product.image_url, product.name);

    setCart((current) => {
      const selectionKey = [...modifierOptionIds].sort((a, b) => a - b).join(",");
      const existing = current.find((item) => item.product.id === product.id && item.size === size && [...item.modifierOptionIds].sort((a, b) => a - b).join(",") === selectionKey);

      if (existing) {
        return current.map((item) =>
          item.product.id === product.id && item.size === size && [...item.modifierOptionIds].sort((a, b) => a - b).join(",") === selectionKey
            ? { ...item, quantity: item.quantity + quantity, takeawayQty: (item.takeawayQty ?? 0) + (selType === "Takeaway" ? quantity : 0) }
            : item
        );
      }

      return [...current, { product, quantity, size, unitPrice, modifierOptionIds, modifierSummary, takeawayQty: selType === "Takeaway" ? quantity : 0 }];
    });
  };

  const openProductCustomizer = (product: Product) => {
    setSelectedSizeProduct(product);
    setSelectedModalSize("");
    setModalQuantity(1);
    setSelectedModifiers({});
  };

  const selectedModifierIds = selectedSizeProduct
    ? Object.values(selectedModifiers).flat()
    : [];
  const selectedModifierOptions = selectedSizeProduct?.modifierGroups?.flatMap((group) => group.options.filter((option) => selectedModifierIds.includes(option.id))) || [];
  const selectedModifierExtra = selectedModifierOptions.reduce((sum, option) => sum + option.price_delta, 0);
  const selectedModifierSummary = selectedModifierOptions.map((option) => option.name).join(", ");
  const selectedSizePrice = selectedSizeProduct
    ? (sizeOptionsFor(selectedSizeProduct).length > 1
      ? sizeOptionsFor(selectedSizeProduct).find((option) => option.label === selectedModalSize)?.price || 0
      : selectedSizeProduct.dealPrice ?? priceAfterDiscount(selectedSizeProduct.price, selectedSizeProduct.discount_percentage))
    : 0;
  const selectedTotalPrice = Number((selectedSizePrice + selectedModifierExtra).toFixed(2));
  const updateQuantity = (
    id: number,
    size: string | null,
    change: number,
    modifierOptionIds: number[] = []
  ) => {
    const selectionKey = [...modifierOptionIds].sort((a, b) => a - b).join(",");
    setCart((current) =>
      current
        .map((item) =>
          item.product.id === id && item.size === size && [...item.modifierOptionIds].sort((a, b) => a - b).join(",") === selectionKey
            ? (() => {
              const q = item.quantity + change;
              let t = item.takeawayQty ?? 0;
              if (selType !== "Delivery") {
                const dine = item.quantity - t;
                if (change > 0) { if (selType === "Takeaway") t += change; }
                else if (selType === "Takeaway") { if (t > 0) t += change; }
                else if (dine <= 0) t += change;
              }
              return { ...item, quantity: q, takeawayQty: Math.max(0, Math.min(t, q)) };
            })()
            : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  const subtotal = cart.reduce(
    (sum, item) => sum + item.unitPrice * item.quantity,
    0
  );

  const tax = 0;
  const total = subtotal;

  const itemCount = cart.reduce(
    (sum, item) => sum + item.quantity,
    0
  );

  const changeTakeaway = (target: CartItem, delta: number) => {
    const key = (line: CartItem) => `${line.product.id}|${line.size ?? ""}|${[...line.modifierOptionIds].sort((a, b) => a - b).join(",")}`;
    setCart((current) => current.map((line) => key(line) === key(target)
      ? { ...line, takeawayQty: Math.max(0, Math.min(line.quantity, (line.takeawayQty ?? 0) + delta)) }
      : line));
  };

  const completeOrder = async () => {
    if (cart.length === 0 || saving) return;
    const selectedTable = restaurantTables.find((table) => String(table.id) === tableId);
    if (orderType === "Dine In" && (!selectedTable || !["Available", "Occupied"].includes(selectedTable.status))) {
      setError("Select an available or occupied table before placing this dine-in order.");
      return;
    }

    setSaving(true);
    setError("");

    if (isWaiter) {
      const ref = newRef();
      const customer = customerName.trim() || "Walk-in Customer";
      const phone = customerPhone.trim() || null;
      const waiterItems = cart.flatMap((item) => {
        const tq = orderType === "Dine In" ? Math.min(item.takeawayQty ?? 0, item.quantity) : 0;
        return [{ count: item.quantity - tq, takeaway: false }, { count: tq, takeaway: true }]
          .filter((part) => part.count > 0)
          .map((part) => item.product.dealId
            ? { deal_id: item.product.dealId, quantity: part.count, is_takeaway: part.takeaway }
            : { menu_item_id: item.product.id, size: item.size, quantity: part.count, modifier_option_ids: item.modifierOptionIds, is_takeaway: part.takeaway });
      });
      // Wahi ref online call mein bhi jata hai: jawab kho jaye to dobara bhejne par duplicate order nahi banta.
      const result = await placeWaiterOrder(supabase, { ref, tableId: Number(tableId), customerName: customer, customerPhone: phone, items: waiterItems });

      if (result.status === "error") {
        setError(result.message);
        setSaving(false);
        return;
      }

      if (result.status === "network") {
        try {
          const saved = await queueOrder({
            ref, userId: cachedUserId(), tableId: Number(tableId), tableName: selectedTable?.table_number || String(tableId),
            customerName: customer, customerPhone: phone, items: waiterItems,
            summary: cart.map((item) => `${item.quantity}× ${item.product.name}`).join(", "), total,
          });
          setConfirmation({ id: saved.temp, total, offline: true });
          setCart([]);
          setCartOpen(false);
          setCustomerName("");
          setCustomerPhone("");
        } catch {
          setError("Internet nahi hai aur order phone mein save nahi ho saka. Cart mat hatao, kitchen ko zubani batao.");
        }
        setSaving(false);
        return;
      }

      setRestaurantTables((current) => current.map((item) => item.id === Number(tableId) ? { ...item, status: "Occupied" } : item));
      setConfirmation({ id: result.orderNumber, total: result.total });
      setCart([]);
      setCartOpen(false);
      setCustomerName("");
      setCustomerPhone("");
      setSaving(false);
      return;
    }

    const probe = navigator.onLine
      ? await supabase.from("restaurant_tables").select("id").limit(1).abortSignal(AbortSignal.timeout(5000))
      : null;
    if (!probe || (probe.error && isNetworkError(probe.error.message))) {
      if (orderType === "Dine In") {
        setError("Internet nahi hai. Offline sirf Takeaway aur Delivery bill ban sakta hai.");
        setSaving(false);
        return;
      }
      const items = cart.flatMap((item) => item.product.dealId
        ? (item.product.bundleItems || []).map((c) => {
            const unit = priceAfterDiscount(c.price, item.product.discount_percentage);
            const quantity = c.quantity * item.quantity;
            return { menu_item_id: c.id, deal_id: item.product.dealId ?? null, item_name: `${item.product.name} \u00b7 ${c.name}`, quantity, unit_price: unit, total_price: Number((unit * quantity).toFixed(2)), modifier_option_ids: [] as number[] };
          })
        : [{ menu_item_id: item.product.id, deal_id: null, item_name: item.product.name + (item.modifierSummary ? ` \u00b7 ${item.modifierSummary}` : "") + (item.size ? ` (${item.size})` : ""), quantity: item.quantity, unit_price: item.unitPrice, total_price: Number((item.unitPrice * item.quantity).toFixed(2)), modifier_option_ids: item.modifierOptionIds || [] }]);
      const bill = queueBill({ orderType, payment, customerName: customerName.trim() || "Walk-in Customer", customerPhone: customerPhone.trim() || null, items, total });
      if (wantReceipt) printBill(bill);
      setConfirmation({ id: bill.temp, total });
      setCart([]);
      setCartOpen(false);
      setCustomerName("");
      setCustomerPhone("");
      setSaving(false);
      return;
    }

    const orderNumber = temporaryOrderNumber("POS");
    let customerId: number | null = null;

    if (customerPhone.trim() && !isCashier) {
      const { data: customer, error: customerError } = await supabase
        .from("customers")
        .upsert(
          { full_name: customerName.trim() || "Walk-in Customer", phone: customerPhone.trim() },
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

    const { data: order, error: orderError } = await supabase
      .from("orders")
      .insert({
        order_number: orderNumber,
        customer_name: customerName.trim() || "Walk-in Customer",
        customer_phone: customerPhone.trim() || null,
        customer_id: customerId,
        order_type: orderType,
        status: "Preparing",
        payment_method: payment,
        payment_status: "Paid",
        restaurant_table_id: orderType === "Dine In" ? Number(tableId) : null,
        subtotal,
        tax,
        discount: 0,
        total_amount: total,
      })
      .select()
      .single();

    if (orderError) {
      setError(orderError.message);
      setSaving(false);
      return;
    }

    type OrderItemInsert = {
      order_id: number;
      menu_item_id: number;
      deal_id: number | null;
      item_name: string;
      quantity: number;
      unit_price: number;
      total_price: number;
      modifier_option_ids: number[];
      is_takeaway: boolean;
    };
    const orderItems = cart.reduce<OrderItemInsert[]>((rows, item) => {
      const tq = orderType === "Dine In" ? Math.min(item.takeawayQty ?? 0, item.quantity) : 0;
      const parts = [{ count: item.quantity - tq, takeaway: false }, { count: tq, takeaway: true }].filter((part) => part.count > 0);
      for (const part of parts) {
        if (item.product.dealId) {
          rows.push(...(item.product.bundleItems || []).map((component) => {
            const unitPrice = priceAfterDiscount(component.price, item.product.discount_percentage);
            const quantity = component.quantity * part.count;
            return { order_id: order.id, menu_item_id: component.id, deal_id: item.product.dealId!, item_name: `${item.product.name} \u00b7 ${component.name}`, quantity, unit_price: unitPrice, total_price: unitPrice * quantity, modifier_option_ids: [] as number[], is_takeaway: part.takeaway };
          }));
        } else {
          rows.push({
            order_id: order.id,
            menu_item_id: item.product.id,
            deal_id: null,
            item_name: item.product.name + (item.modifierSummary ? ` \u00b7 ${item.modifierSummary}` : "") + (item.size ? ` (${item.size})` : ""),
            quantity: part.count,
            unit_price: item.unitPrice,
            total_price: item.unitPrice * part.count,
            modifier_option_ids: item.modifierOptionIds || [],
            is_takeaway: part.takeaway,
          });
        }
      }
      return rows;
    }, []);

    const { error: itemsError } = await supabase
      .from("order_items")
      .insert(orderItems);

    if (itemsError) {
      await supabase.from("orders").delete().eq("id", order.id);
      setError(`Order items could not be saved: ${itemsError.message}`);
      setSaving(false);
      return;
    }

    if (orderType === "Dine In") {
      setRestaurantTables((current) => current.map((item) => item.id === Number(tableId) ? { ...item, status: "Occupied" } : item));
    }

    if (wantReceipt) printBill({ ref: String(order.id), temp: order.order_number, createdAt: new Date().toISOString(), orderType, payment, customerName: customerName.trim() || "Walk-in Customer", customerPhone: customerPhone.trim() || null, items: orderItems, total });

    setConfirmation({
      id: order.order_number,
      total,
    });

    setCart([]);
    setCartOpen(false);
    setCustomerName("");
    setCustomerPhone("");
    setSaving(false);
  };

  return (
    <main className="pos-page min-h-screen bg-transparent text-[var(--foreground)]">
      {cartFlyLayer}
      {!isWaiter && <OfflineBills client={supabase} />}
      {isWaiter && <OfflineDineInOrders client={supabase} />}
      <header className={`shrink-0 bg-transparent px-4 py-3 sm:px-6`}>
        <div className="w-full">
          <PageHeading compact flush artwork={<FontAwesomeIcon icon={faCashRegister} />} title={isWaiter ? "Waiter Order Entry" : "Point of Sale"} subtitle={isWaiter ? "Choose a table, add menu items, and send the order to the kitchen." : "Create and manage customer orders."} action={
            <button ref={cartTargetRef} type="button" onClick={() => setCartOpen(true)} aria-label={`Open cart, ${itemCount} items`} className="flex items-center gap-3 rounded-2xl border-0 bg-transparent px-5 py-3 text-sm font-semibold text-[var(--foreground)] shadow-none transition hover:-translate-y-0.5 hover:bg-transparent active:bg-transparent">
              <FontAwesomeIcon icon={faCartShopping} aria-hidden="true" className="h-5 w-5 text-[var(--theme-primary)]" />
              <span>Items</span>
              <span className="min-w-7 rounded-full bg-[var(--theme-nav-active-surface)] px-2 py-1 text-center font-extrabold tabular-nums text-[var(--theme-primary)]">{itemCount}</span>
            </button>
          } />
        </div>
      </header>

      <div className="pos-order-layout grid w-full grid-cols-1 gap-4 p-3 pb-24 sm:gap-5 sm:p-5 sm:pb-24 md:grid-cols-[minmax(0,1fr)_320px] md:items-start lg:grid-cols-[minmax(0,1fr)_360px] lg:pb-6 xl:gap-5 xl:p-5">
        <section className="min-w-0">
          {isWaiter && <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#99A269]/25 bg-[#596333]/15 p-4">
            <p className="text-sm text-[#41412F]">Orders stay unpaid until the administrator records the customer’s payment.</p>
            <Link href="/orders" className="rounded-lg border border-[#6E6B58]/20 px-4 py-2 text-sm font-semibold text-[#28291F] hover:bg-white/5">Track my orders</Link>
          </div>}
          <div className="ros-glass-card relative isolate mb-4 flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 sm:mb-5 sm:px-5 sm:py-4">
            <div className="relative z-10">
              <h2 className="text-xl font-bold sm:text-2xl">Create New Order</h2>
              <p className="mt-1 text-xs text-[#6E6B58]/65 sm:text-sm">
                Select products to add them to your order.
              </p>
            </div>
          </div>

          <div className="mb-4 sm:mb-5">
            <div className="flex items-center gap-3 rounded-xl border border-[#596333]/30 bg-[#FCFAF2] px-3 py-2.5 sm:px-4 sm:py-3">
              <FontAwesomeIcon icon={faMagnifyingGlass} aria-hidden="true" className="h-4 w-4 text-[#6E6B58]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search food and drinks..."
                className="w-full bg-transparent text-sm outline-none placeholder:text-[#6E6B58]/45"
              />
              {search && (
                <button type="button" aria-label="Clear search" onClick={() => setSearch("")} className="text-[#6E6B58] text-xl leading-none hover:text-white">&#215;</button>
              )}
            </div>
          </div>

          <div className="pos-category-scroll mb-4 flex flex-nowrap gap-2 overflow-x-auto pb-1 sm:mb-5 lg:flex-wrap lg:overflow-visible">
            {categories.map((item) => (
              <button
                key={item}
                onClick={() => setCategory(item)}
                className={`ros-hover-shine shrink-0 rounded-xl px-3.5 py-2 sm:px-4 sm:py-2.5 text-sm font-medium transition ${
                  category === item
                    ? "bg-[#596333] text-[var(--theme-button-text)] shadow-lg"
                    : "border border-[#596333]/25 bg-[#FCFAF2] text-[#6E6B58]/80 hover:text-white"
                }`}
              >
                {item}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="rounded-2xl border border-[#596333]/25 bg-[#FCFAF2] py-16 text-center">
              Loading menu from database...
            </div>
          ) : (
            <div ref={productGridRef} className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 2xl:grid-cols-4 max-[359px]:grid-cols-1">
              {filteredProducts.map((product) => (
                <article
                  key={product.id}
                  data-pos-menu-card
                  onClick={() => { if (!product.soldOut) openProductCustomizer(product); }}
                  className={`ros-hover-shine group h-full overflow-hidden rounded-2xl border border-[#596333]/25 bg-[#FCFAF2] text-left transition hover:-translate-y-1 hover:border-[#99A269]/60 hover:shadow-xl ${product.soldOut ? "opacity-70" : ""}`}
                  style={{ minHeight: "var(--pos-menu-card-height, auto)" }}
                >
                  <div className="pos-product-image relative -mx-px -mt-px h-28 overflow-hidden bg-gradient-to-br from-[#596333]/35 to-[#F7F3E8] sm:h-32 lg:h-28 2xl:h-32">
                    {product.image_url ? (
                      <img
                        src={product.image_url}
                        alt={product.name}
                        data-pos-product-image={product.id}
                        className="absolute inset-0 block h-full w-full scale-110 object-cover object-center transition duration-300 group-hover:scale-[1.16]"
                      />
                    ) : (
                      <FontAwesomeIcon icon={faBurger} aria-hidden="true" className="h-12 w-12 text-[#6E6B58]" />
                    )}
                    {product.soldOut && (<span className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-[#A8392D] py-1 text-center text-[11px] font-extrabold uppercase tracking-wide text-white">Sold out</span>)}
                    {product.discount_percentage > 0 && (
                      <span className="pointer-events-none absolute left-2 top-2 z-10 rounded-full bg-[#A8392D] px-2.5 py-1 text-[10px] font-extrabold text-white shadow-md sm:text-xs">
                        {product.discount_percentage}% OFF
                      </span>
                    )}
                  </div>

                  <div className="pos-product-details flex min-h-[138px] flex-1 flex-col p-3 sm:min-h-[150px] sm:p-4 xl:min-h-[124px] xl:p-3">
                    <div className="mb-2 flex min-h-9 items-start justify-between gap-1.5 sm:min-h-10 sm:gap-2">
                      <h3 className="min-w-0 flex-1 pr-1 text-sm font-semibold leading-snug sm:text-base">{product.name}</h3>
                      <span className="flex max-w-[55%] shrink-0 flex-col items-end whitespace-nowrap text-right leading-tight text-[#6E6B58]">
                        {hasSizePrices(product) ? (() => {
                          const options = sizeOptionsFor(product);
                          return product.discount_percentage > 0 ? <>
                            <span className="text-[9px] font-normal line-through sm:text-[11px]">{compactPriceRange(options.map((size) => size.originalPrice))}</span>
                            <span className="mt-0.5 text-[9px] font-extrabold sm:text-[11px]">{compactPriceRange(options.map((size) => size.price))}</span>
                          </> : <span className="text-[9px] font-bold sm:text-sm">{compactPriceRange(options.map((size) => size.price))}</span>;
                        })() : product.discount_percentage > 0 ? <>
                          <span className="text-[9px] font-normal line-through sm:text-[11px]">{compactPriceRange([product.price])}</span>
                          <span className="mt-0.5 text-[9px] font-extrabold sm:text-[11px]">{compactPriceRange([product.dealPrice ?? priceAfterDiscount(product.price, product.discount_percentage)])}</span>
                        </> : <span className="text-[9px] font-bold sm:text-sm">{compactPriceRange([product.dealPrice ?? product.price])}</span>}
                      </span>
                    </div>

                    <p className="mb-4 h-8 shrink-0 overflow-hidden line-clamp-2 text-xs text-[#6E6B58]/55 xl:mb-2">
                      {product.description?.trim() || (hasSizePrices(product)
                        ? `${product.name} · Choose your preferred size`
                        : product.name)}
                    </p>

                    <div className="mt-auto flex items-center justify-between">
                      <span className="text-xs text-[#6E6B58]/60">
                        {product.category}
                      </span>
                      <button type="button" disabled={product.soldOut} onClick={(event) => {
                        event.stopPropagation();
                        const pending = pendingCustomizations[product.id];
                        const card = event.currentTarget.closest<HTMLElement>("[data-pos-menu-card]");
                        const source = card?.querySelector<HTMLElement>("img") || card || event.currentTarget;
                        if (!pending) {
                          if (hasSizePrices(product)) {
                            openProductCustomizer(product);
                            return;
                          }
                          addToCart(product, null, product.dealPrice ?? priceAfterDiscount(product.price, product.discount_percentage), source);
                          return;
                        }
                        addToCart(product, pending.size, pending.price, source, pending.optionIds, pending.summary, pending.quantity);
                        setPendingCustomizations((current) => { const next = { ...current }; delete next[product.id]; return next; });
                      }} className="pos-add-button disabled:cursor-not-allowed disabled:opacity-60 rounded-lg px-3 py-1.5 text-xs font-semibold transition group-hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                        {product.soldOut ? "Sold out" : pendingCustomizations[product.id] ? "+ Add selected" : "+ Add"}
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}

          {!loading && filteredProducts.length === 0 && (
            <div className="rounded-2xl border border-[#596333]/25 bg-[#FCFAF2] py-16 text-center">
              <p className="text-2xl font-semibold text-[#6E6B58]">Search</p>
              <p className="mt-4 font-semibold">No products found</p>
              <p className="mt-1 text-sm text-[#6E6B58]/60">
                Add available items to Menu Management first.
              </p>
            </div>
          )}
        </section>

        {cartOpen && <button type="button" aria-label="Close cart" onClick={() => setCartOpen(false)} className="fixed inset-0 z-30 bg-black/65 md:hidden" />}
        <aside className={`${cart.length === 0 && !cartOpen ? "hidden md:block" : cartOpen ? "fixed inset-x-0 bottom-0 z-40 max-h-[88dvh] overflow-y-auto rounded-t-2xl shadow-2xl" : "fixed inset-x-3 bottom-3 z-40 rounded-2xl shadow-xl"} flex flex-col overflow-y-auto border border-[var(--theme-border)] bg-[var(--theme-panel-surface)] md:static md:z-auto md:max-h-none md:overflow-visible md:self-start md:rounded-2xl md:shadow-none`}>
          <button type="button" onClick={() => setCartOpen((open) => !open)} aria-expanded={cartOpen} className="sticky top-0 z-10 flex w-full shrink-0 items-center justify-between border-b border-[var(--theme-border)] bg-[var(--theme-heading-surface)] p-3 text-left sm:p-4 md:static md:pointer-events-none md:p-5">
            <div className="flex min-w-0 items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--theme-nav-active-surface)] text-[var(--theme-primary)]"><FontAwesomeIcon icon={faCartShopping} aria-hidden="true" /></span>
                <span>
                  <h2 className="text-base font-bold tracking-tight sm:text-lg md:text-xl">Current Order</h2>
                  <p className="mt-0.5 text-[11px] text-[var(--muted)] sm:mt-1 sm:text-xs md:hidden">{itemCount ? `${itemCount} item${itemCount === 1 ? "" : "s"} · ${money(total)}` : "Your shopping cart is empty"}</p>
                  <p className="mt-1 hidden text-xs text-[var(--muted)] md:block">Build and review your order</p>
                </span>
              </div>
              <span className="rounded-full bg-[var(--theme-nav-active-surface)] px-3 py-1.5 text-xs font-bold text-[var(--theme-primary)] md:hidden">
                {itemCount} items
              </span>
            </div>
            <div className="ml-3 flex shrink-0 items-center gap-3">
              <span aria-hidden="true" className="text-lg text-[var(--theme-primary)] md:hidden">{cartOpen ? "⌄" : "⌃"}</span>
              <span className="hidden rounded-full bg-[var(--theme-nav-active-surface)] px-3 py-1.5 text-xs font-bold text-[var(--theme-primary)] md:block">{itemCount} items</span>
            </div>
          </button>

          <div className={`${cartOpen ? "" : "hidden md:block"}`}>
          <div>
          <div className="border-b border-[var(--theme-border)] p-3 sm:p-5">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#6E6B58]/60">
              Customer Name (Optional)
            </p>
            <input
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Walk-in Customer"
              className="w-full rounded-lg border border-[#596333]/30 bg-[#F7F3E8] px-3 py-3 text-base outline-none"
            />
            {!isCashier && <input
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="Phone number (optional)"
              className="mt-3 w-full rounded-lg border border-[#596333]/30 bg-[#F7F3E8] px-3 py-3 text-base outline-none"
            />}

            {isWaiter ? (
              <div className="mb-4 mt-5 rounded-xl border border-[#748044]/35 bg-gradient-to-r from-[#596333]/15 to-[#99A269]/10 px-3.5 py-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div><p className="text-[10px] font-extrabold uppercase tracking-[.16em] text-[#596333]">Review this order</p><p className="mt-1 text-sm font-bold text-[#28291F]">Dine in · Payment due later</p></div>
                  <span className="shrink-0 rounded-full border border-[#748044]/30 bg-[#FCFAF2] px-2.5 py-1 text-[10px] font-extrabold text-[#596333]">{restaurantTables.find((table) => String(table.id) === tableId)?.table_number || "Choose a table"}</span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#514F42]">Check the table and items, then confirm to send them to the kitchen.</p>
              </div>
            ) : (
              <>
                <p className="mb-3 mt-5 text-xs font-semibold uppercase tracking-wider text-[#6E6B58]/60">Order Type</p>
                <div className="grid grid-cols-3 gap-2">
                  {["Dine In", "Takeaway", "Delivery"].map((type) => (
                    <button
                      key={type}
                      onClick={() => {
                        setSelType(type);
                        setCart((current) =>
                          current.map((item) => ({
                            ...item,
                            takeawayQty: type === "Takeaway" ? item.quantity : 0,
                          }))
                        );
                      }}
                      className={`ros-hover-shine rounded-lg border px-2 py-3 text-xs font-semibold ${
                        selType === type
                          ? "border-[#99A269] bg-[#596333]/50 text-[var(--theme-button-text)]"
                          : "border-[#596333]/25 bg-[#F7F3E8] text-[#6E6B58]/65"
                      }`}
                    >
                      {type}
                    </button>
                  ))}
                </div>
              </>
            )}

            {orderType === "Dine In" && (
              <div className="mt-4">
                <label className="mb-2 block text-xs text-[#6E6B58]/65">
                  Select Table
                </label>
                <select
                  value={tableId}
                  onChange={(e) => setTableId(e.target.value)}
                  disabled={tablesLoading || restaurantTables.length === 0}
                  className="w-full rounded-lg border border-[#596333]/30 bg-[#F7F3E8] px-3 py-3 text-sm outline-none"
                >
                  {tablesLoading ? <option value="">Loading tables…</option> : restaurantTables.length === 0 ? <option value="">No available or occupied tables</option> : <>
                    <option value="">Choose a table</option>
                    {restaurantTables.map((item) => (
                    <option key={item.id} value={item.id}>{item.table_number} · {item.status}{pendingTables.has(item.id) ? " · Order pending" : ""}</option>
                    ))}
                  </>}
                </select>
                {!tablesLoading && restaurantTables.length === 0 && <p className="mt-2 text-xs text-amber-800">{isWaiter ? "Ask the administrator to add a table, or use Tables to update a table’s status." : "Use Table Management to add a table or mark one as available."}</p>}
              </div>
            )}
          </div>

          <div className="space-y-4 p-5">
            {cart.length === 0 ? (
              <div className="relative isolate overflow-hidden rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-card-surface)] px-4 py-5 text-center sm:py-8" style={{ backgroundImage: "linear-gradient(135deg, var(--theme-nav-active-surface), var(--theme-card-surface))" }}>
                <div aria-hidden="true" className="pointer-events-none absolute -bottom-8 -right-5 text-[var(--theme-primary)] opacity-15">
                  <FontAwesomeIcon icon={faBasketShopping} className="h-32 w-32 sm:h-40 sm:w-40" aria-hidden="true" />
                </div>
                <div aria-hidden="true" className="pointer-events-none absolute -left-8 -top-10 h-32 w-32 rounded-full bg-[#99A269]/10 blur-2xl" />
                <div className="relative z-10">
                  <FontAwesomeIcon icon={faCartShopping} role="img" aria-label="Shopping cart" className="mx-auto h-11 w-11 text-[var(--theme-primary)]" />
                  <p className="mt-4 font-semibold text-[var(--foreground)]">Your cart is empty</p>
                </div>
              </div>
            ) : (
              cart.map((item) => (
                <div
                  key={item.product.id + "-" + (item.size ?? "standard")}
                  className="flex items-center gap-3 border-b border-[#596333]/20 pb-4"
                >
                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-[#596333]/30">
                    {item.product.image_url ? (
                      <img
                        src={item.product.image_url}
                        alt={item.product.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs text-[#6E6B58]">
                        No image
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">
                      {item.product.name}{item.size ? " (" + item.size + ")" : ""}
                    </p>
                    {item.modifierSummary && <p className="mt-0.5 text-xs text-[#6E6B58]">{item.modifierSummary}</p>}
                    <p className="mt-1 text-xs text-[#6E6B58]/65">
                      {money(item.unitPrice)}
                    </p>
                    <div className="mt-2 flex items-center gap-3">
                      <button
                        onClick={() => updateQuantity(item.product.id, item.size, -1, item.modifierOptionIds)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#F7F3E8] text-[#6E6B58]"
                      >
                        -
                      </button>
                      <span className="text-sm font-semibold">{item.quantity}</span>
                      <button
                        onClick={() => updateQuantity(item.product.id, item.size, 1, item.modifierOptionIds)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#F7F3E8] text-[#6E6B58]"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <div className="text-right">
                    <p className="text-sm font-bold text-[#6E6B58]">
                      {money(item.unitPrice * item.quantity)}
                    </p>
                    {orderType === "Dine In" && (
                      <div className="mt-2 flex items-center justify-end gap-1" title="Kitchen ko pack karne wali quantity">
                        <span className="text-[10px] font-bold text-[#6E6B58]">Pack</span>
                        <button type="button" aria-label="Takeaway quantity kam karo" onClick={() => changeTakeaway(item, -1)} className="flex h-6 w-6 items-center justify-center rounded-md bg-[#F7F3E8] text-[#6E6B58]">-</button>
                        <span className="w-4 text-center text-xs font-bold">{Math.min(item.takeawayQty ?? 0, item.quantity)}</span>
                        <button type="button" aria-label="Takeaway quantity barhao" onClick={() => changeTakeaway(item, 1)} className="flex h-6 w-6 items-center justify-center rounded-md bg-[#F7F3E8] text-[#6E6B58]">+</button>
                      </div>
                    )}
                    <button
                      onClick={() =>
                        setCart((current) =>
                          current.filter((entry) => entry.product.id !== item.product.id || entry.size !== item.size)
                        )
                      }
                      className="mt-3 text-xs text-red-400"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
          </div>

          <div className="space-y-4 border-t border-[var(--theme-border)] p-5">
            {!isWaiter && <div>
              <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#6E6B58]/60">
                Payment Method
              </p>
              <div className="grid grid-cols-3 gap-2">
                {["Cash", "Card", "Online"].map((method) => (
                  <button
                    key={method}
                    onClick={() => setPayment(method)}
                    className={`ros-hover-shine rounded-lg border px-3 py-3 text-sm font-semibold ${
                      payment === method
                        ? "border-[#99A269] bg-[#596333]/40 text-[var(--theme-button-text)]"
                        : "border-[#596333]/25 bg-[#F7F3E8] text-[#6E6B58]/65"
                    }`}
                  >
                    {method}
                  </button>
                ))}
              </div>
              <p className="mb-3 mt-4 text-xs font-semibold uppercase tracking-wider text-[#6E6B58]/60">Receipt</p>
              <div className="grid grid-cols-2 gap-2">
                {[true, false].map((choice) => (
                  <button
                    key={String(choice)}
                    type="button"
                    onClick={() => setWantReceipt(choice)}
                    className={`ros-hover-shine rounded-lg border px-3 py-3 text-sm font-semibold ${
                      wantReceipt === choice
                        ? "border-[#99A269] bg-[#596333]/40 text-[var(--theme-button-text)]"
                        : "border-[#596333]/25 bg-[#F7F3E8] text-[#6E6B58]/65"
                    }`}
                  >
                    {choice ? "Yes" : "No"}
                  </button>
                ))}
              </div>
            </div>}

            <div className="space-y-3 border-t border-[#596333]/20 pt-4">
              <div className="flex justify-between text-sm text-[#6E6B58]/70">
                <span>Subtotal</span>
                <span>{money(subtotal)}</span>
              </div>
              <div className="flex justify-between border-t border-[#596333]/20 pt-4">
                <span className="font-semibold">Total Amount</span>
                <span className="text-xl font-bold text-[#6E6B58]">{money(total)}</span>
              </div>
            </div>

            {error && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
                {error}
              </div>
            )}

            {isWaiter && <div className="rounded-xl border border-[#748044]/25 bg-[#EEE8D8] px-3 py-2.5 text-xs text-[#41412F]">
              <span className="font-bold">Ready to send?</span> Confirming sends these items to the kitchen for {restaurantTables.find((table) => String(table.id) === tableId)?.table_number || "the selected table"}.
            </div>}
            <HoldButton onComplete={completeOrder}
              disabled={cart.length === 0 || saving}
              className={`ros-hover-shine w-full rounded-xl py-4 text-sm font-extrabold text-[var(--theme-button-text)] transition disabled:cursor-not-allowed disabled:opacity-40 ${isWaiter ? "border border-[#414923] bg-gradient-to-r from-[#596333] to-[#748044] shadow-xl shadow-[#596333]/25 ring-2 ring-[#99A269]/30 hover:-translate-y-0.5 hover:shadow-2xl" : "bg-[#596333] shadow-lg hover:bg-[#99A269]"}`}
            >
              {isWaiter && <FontAwesomeIcon icon={faPaperPlane} aria-hidden="true" className="mr-2 h-4 w-4" />}
              {saving ? <><span className="pos-loading-bar" aria-hidden="true" /><span className="pos-spinner" aria-hidden="true" />{isWaiter ? "Sending..." : "Completing..."}</> : isWaiter ? "Hold to Send to Kitchen" : "Hold to Complete Order"}
            </HoldButton>

            <button
              onClick={() => {
                setCart([]);
                setConfirmation(null);
                setError("");
              }}
              disabled={cart.length === 0 || saving}
              className="ros-hover-shine w-full rounded-xl border border-[#596333]/25 py-3 text-xs font-semibold text-[#6E6B58]/70 disabled:opacity-30"
            >
              Clear Cart
            </button>

            <p className="text-center text-[10px] text-[#6E6B58]/45">
              Connected checkout - Orders saved to database
            </p>
          </div>
          </div>
        </aside>
      </div>

      {selectedSizeProduct && createPortal(
        <div className="viewport-modal-backdrop fixed inset-0 z-[100] flex items-center justify-center bg-black/75">
          <section role="dialog" aria-modal="true" aria-labelledby="pos-size-title" className="viewport-modal-panel pos-item-modal-panel w-full overflow-y-auto overscroll-contain rounded-2xl border border-[#99A269]/40 bg-[#FCFAF2] p-4 shadow-2xl sm:p-6">
            <div className="mb-5 flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                {selectedSizeProduct.image_url ? <img src={selectedSizeProduct.image_url} alt="" className="h-12 w-12 rounded-xl object-cover" /> : <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#EEE8D8] text-2xl">🍽️</span>}
                <div><h2 id="pos-size-title" className="text-xl font-bold">Customize item</h2><p className="mt-1 text-sm text-[#6E6B58]/65">{selectedSizeProduct.name}</p></div>
              </div>
              <button type="button" onClick={() => setSelectedSizeProduct(null)} className="rounded-lg bg-[#F7F3E8] px-3 py-2 text-[#6E6B58]">Close</button>
            </div>
            {hasSizePrices(selectedSizeProduct) && <fieldset className="mb-4"><legend className="mb-2 text-sm font-bold">Choose a size</legend><div className="grid grid-cols-2 gap-2">{selectedSizeOptions.map((option) => <button type="button" key={option.label} onClick={() => setSelectedModalSize(option.label)} className={`rounded-xl border p-3 text-left ${selectedModalSize === option.label ? "border-[#596333] bg-[#EEE8D8]" : "border-[#596333]/20 bg-[#F7F3E8]"}`}><span className="block font-semibold">{option.label}</span><span className="text-xs">{money(option.price)}</span></button>)}</div></fieldset>}
            <div className="space-y-3">{(selectedSizeProduct.modifierGroups || []).map((group) => <fieldset key={group.id} className="rounded-xl border border-[#596333]/20 bg-[#F7F3E8] p-3"><legend className="px-1 text-sm font-bold">{group.name} · Optional</legend><div className="space-y-2">{group.options.map((option) => { const checked = (selectedModifiers[group.id] || []).includes(option.id); return <label key={option.id} className="flex cursor-pointer items-center justify-between gap-3 rounded-lg bg-white px-3 py-2 text-sm"><span className="flex items-center gap-2"><input type={group.selection_mode === "single" ? "radio" : "checkbox"} name={`modifier-${group.id}`} checked={checked} onChange={(event) => setSelectedModifiers((current) => ({ ...current, [group.id]: group.selection_mode === "single" ? (event.target.checked ? [option.id] : []) : checked ? (current[group.id] || []).filter((id) => id !== option.id) : [...(current[group.id] || []), option.id] }))} />{option.name}</span><span className="font-semibold">{option.price_delta > 0 ? `+ ${money(option.price_delta)}` : "No extra charge"}</span></label>; })}</div></fieldset>)}</div>
            <div className="mt-4 flex items-center justify-between rounded-xl bg-[#F7F3E8] p-3"><span className="font-semibold">Quantity</span><div className="flex items-center gap-3"><button type="button" onClick={() => setModalQuantity((q) => Math.max(1, q - 1))} className="h-8 w-8 rounded-full bg-white">−</button><span className="font-bold">{modalQuantity}</span><button type="button" onClick={() => setModalQuantity((q) => q + 1)} className="h-8 w-8 rounded-full bg-[#596333] text-[var(--theme-button-text)]">+</button></div></div>
            <button type="button" disabled={hasSizePrices(selectedSizeProduct) && !selectedModalSize} onClick={() => { setPendingCustomizations((current) => ({ ...current, [selectedSizeProduct.id]: { size: selectedModalSize || null, optionIds: selectedModifierIds, summary: selectedModifierSummary, price: selectedTotalPrice, quantity: modalQuantity } })); setSelectedSizeProduct(null); }} className="mt-4 w-full rounded-xl bg-[#596333] py-3 font-bold text-[var(--theme-button-text)] disabled:opacity-40">Save selection · {money(selectedTotalPrice * modalQuantity)}</button>
          </section>
        </div>,
        document.body
      )}

      {confirmation && createPortal(
        <div
          role="status"
          aria-live="polite"
          className="fixed right-4 top-4 z-[200] flex w-[calc(100vw-2rem)] max-w-sm items-center gap-3 rounded-xl border border-green-700/25 bg-[#FCFAF2] px-4 py-3 text-[#28291F] shadow-2xl sm:right-5 sm:top-5 sm:w-auto sm:px-5 sm:py-4"
          style={{ top: "max(1rem, env(safe-area-inset-top))", right: "max(1rem, env(safe-area-inset-right))", animation: "toastSlideIn 300ms ease-out" }}
        >
          <div aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-green-700/10 text-green-800">
            <span className="text-xl font-bold">&#10003;</span>
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-[#28291F]">{confirmation.offline ? "Saved on this phone" : isWaiter ? "Order Sent to Kitchen" : "Order Completed"}</h3>
            <p className="mt-1 text-xs text-[#514F42]">
              {confirmation.offline ? `Order ${confirmation.id} phone mein save hai. Kitchen ko zubani batao. Internet aane par apne aap chala jayega.` : isWaiter ? `Order ${confirmation.id} placed. Payment is due later.` : "Order placed successfully."}
            </p>
          </div>
        </div>,
        document.body
      )}
      <style jsx global>{`
        @keyframes toastSlideIn {
          from {
            opacity: 0;
            transform: translateX(30px);
          }
          to {
            opacity: 1;
            transform: translateX(0);
          }
        }
      `}</style>
    </main>
  );
}



