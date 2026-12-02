"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faSackDollar,
  faCartShopping,
  faChartPie,
  faUsers,
  faUtensils,
  faMagnifyingGlass,
  faGear,
  faArrowRightFromBracket,
  faBars,
  faXmark,
} from "@fortawesome/free-solid-svg-icons";
import { createClient } from "@/lib/supabase-browser";
import { NavIcon, type IconName } from "@/components/app-sidebar";

function useCountUp(target: number | string, duration = 800) {
  const numericTarget =
    typeof target === "string" ? Number(target.replace(/^Rs\.?\s*/, "").replace(/,/g, "")) : target;
  const [display, setDisplay] = useState(0);
  const rafRef = useRef<number>(0);
  const startRef = useRef<number | null>(null);

  useEffect(() => {
    startRef.current = null;
    window.cancelAnimationFrame(rafRef.current);
    if (!numericTarget || isNaN(numericTarget)) { setDisplay(0); return; }

    const step = (now: number) => {
      if (!startRef.current) startRef.current = now;
      const p = Math.min((now - startRef.current) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 3); // easeOutCubic
      setDisplay(Math.round(numericTarget * eased));
      if (p < 1) rafRef.current = window.requestAnimationFrame(step);
    };
    rafRef.current = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafRef.current);
  }, [numericTarget, duration]);

  if (typeof target === "string" && target.includes("Rs.")) {
    return `Rs. ${display.toLocaleString("en-PK")}`;
  }
  return String(display);
}

function AnimatedStat({ value, loading }: { value: string | number; loading: boolean }) {
  const animatedValue = useCountUp(loading ? 0 : value);
  return (
    <span key={loading ? "loading" : "ready"} className="ros-num-pop">
      {loading ? "Loading…" : animatedValue}
    </span>
  );
}

type Period = "This Week" | "This Month" | "This Year";
type OrderRow = {
  id: number;
  order_number: string;
  customer_name: string;
  customer_phone: string | null;
  customer_id: number | null;
  total_amount: number | string;
  payment_status: string;
  status: string;
  created_at: string;
};
type OrderItemRow = { order_id: number; item_name: string; quantity: number; unit_price: number | string };
type DashboardOrder = { id: string; name: string; date: string; items: number; amount: string; status: string };
type PopularProduct = { name: string; sold: number; price: string; icon: string; imageUrl: string | null };

const money = (amount: number) => `Rs. ${amount.toLocaleString("en-PK", { maximumFractionDigits: 0 })}`;

function fmtY(value: number) {
  if (value >= 100000) return `${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) return `${(value / 1000).toFixed(0)}k`;
  return String(Math.round(value));
}

function smoothPath(points: { x: number; y: number }[]) {
  if (points.length === 0) return "";
  if (points.length === 1) return `M${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}`;
  let d = `M${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const cx = (p1.x - p0.x) * 0.42;
    d += ` C${(p0.x + cx).toFixed(1)},${p0.y.toFixed(1)} ${(p1.x - cx).toFixed(1)},${p1.y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`;
  }
  return d;
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function periodRange(period: Period, now: Date) {
  const start = startOfDay(now);
  if (period === "This Week") start.setDate(start.getDate() - 6);
  if (period === "This Month") start.setDate(1);
  if (period === "This Year") start.setMonth(0, 1);
  const end = startOfDay(now);
  end.setDate(end.getDate() + 1);
  return { start, end };
}

function salesLabels(period: Period, now: Date) {
  if (period === "This Year") {
    return Array.from({ length: 12 }, (_, month) =>
      new Date(now.getFullYear(), month, 1).toLocaleDateString("en", { month: "short" })
    );
  }
  const count = period === "This Week" ? 7 : new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return Array.from({ length: count }, (_, index) => {
    const day = period === "This Week" ? now.getDate() - 6 + index : index + 1;
    const date = new Date(now.getFullYear(), now.getMonth(), day);
    return period === "This Week" ? date.toLocaleDateString("en", { weekday: "short" }) : String(date.getDate());
  });
}

const navigation: { name: string; icon: IconName }[] = [
  { name: "Dashboard", icon: "dashboard" },
  { name: "Orders", icon: "orders" },
  { name: "POS System", icon: "pos" },
  { name: "Menu", icon: "menu" },
  { name: "Inventory", icon: "inventory" },
  { name: "Tables", icon: "tables" },
  { name: "Customers", icon: "customers" },
  { name: "Analytics", icon: "analytics" },
  { name: "Staff Access", icon: "staff" },
  { name: "Staff Activity", icon: "activity" },
];

export default function Dashboard() {
  const router = useRouter();
  const supabase = createClient();

  async function handleLogout() {
    const { error } = await supabase.auth.signOut({ scope: "local" });

    if (error) {
      alert("Logout failed: " + error.message);
      return;
    }

    window.location.replace("/login");
  }

  const [activePage, setActivePage] = useState("Dashboard");
  const [period, setPeriod] = useState<Period>("This Week");
  const [search, setSearch] = useState("");
  const [mobileMenu, setMobileMenu] = useState(false);
  const [orders, setOrders] = useState<DashboardOrder[]>([]);
  const [products, setProducts] = useState<PopularProduct[]>([]);
  const [sales, setSales] = useState<{ day: string; amount: number }[]>([]);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [lowStockItems, setLowStockItems] = useState<
    { id: number; item_name: string; unit: string; quantity: number; minimum_quantity: number }[]
  >([]);
  const [stats, setStats] = useState([
    { title: "Total Revenue", value: "—", icon: faSackDollar, note: "" },
    { title: "Total Orders", value: "—", icon: faCartShopping, note: "" },
    { title: "Average Order", value: "—", icon: faChartPie, note: "" },
    { title: "Total Customers", value: "—", icon: faUsers, note: "" },
  ]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;

    async function loadDashboard() {
      setLoading(true);
      setError("");
      const now = new Date();
      const { start, end } = periodRange(period, now);
      const { data, error: orderError } = await supabase
        .from("orders")
        .select(
          "id, order_number, customer_name, customer_phone, customer_id, total_amount, payment_status, status, created_at"
        )
        .gte("created_at", start.toISOString())
        .lt("created_at", end.toISOString())
        .order("created_at", { ascending: false });

      if (!active) return;
      if (orderError) {
        setError(orderError.message);
        setOrders([]);
        setProducts([]);
        setSales(salesLabels(period, now).map((day) => ({ day, amount: 0 })));
        setLoading(false);
        return;
      }

      const orderRows = (data || []) as OrderRow[];
      const { data: stockData, error: stockError } = await supabase
        .from("inventory")
        .select("id, item_name, unit, quantity, minimum_quantity")
        .order("item_name");
      if (!active) return;
      if (stockError) {
        setLowStockItems([]);
        setError(`Could not load low-stock alerts: ${stockError.message}`);
      } else {
        setLowStockItems(
          (stockData || []).filter((item) => Number(item.quantity) <= Number(item.minimum_quantity)) as typeof lowStockItems
        );
      }
      const orderIds = orderRows.map((order) => order.id);
      let itemRows: OrderItemRow[] = [];

      if (orderIds.length) {
        const { data: itemData, error: itemError } = await supabase
          .from("order_items")
          .select("order_id, item_name, quantity, unit_price")
          .in("order_id", orderIds);
        if (!active) return;
        if (itemError) setError(itemError.message);
        else itemRows = (itemData || []) as OrderItemRow[];
      }

      const itemCounts = new Map<number, number>();
      const popular = new Map<string, { quantity: number; value: number }>();
      itemRows.forEach((item) => {
        const quantity = Number(item.quantity || 0);
        itemCounts.set(item.order_id, (itemCounts.get(item.order_id) || 0) + quantity);
        const current = popular.get(item.item_name) || { quantity: 0, value: 0 };
        current.quantity += quantity;
        current.value += Number(item.unit_price || 0) * quantity;
        popular.set(item.item_name, current);
      });

      const dashboardOrders = orderRows.map((order) => ({
        id: order.order_number,
        name: order.customer_name,
        date: new Date(order.created_at).toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" }),
        items: itemCounts.get(order.id) || 0,
        amount: money(Number(order.total_amount || 0)),
        status: order.status,
      }));
      const paidOrders = orderRows.filter((order) => order.payment_status === "Paid" && order.status !== "Cancelled");
      const revenue = paidOrders.reduce((sum, order) => sum + Number(order.total_amount || 0), 0);
      const uniqueCustomers = new Set(
        orderRows
          .filter((order) => order.status !== "Cancelled")
          .map((order) =>
            order.customer_id
              ? `id:${order.customer_id}`
              : order.customer_phone?.trim()
                ? `phone:${order.customer_phone.trim()}`
                : order.customer_name.trim().toLowerCase()
          )
          .filter((key) => key !== "walk-in customer")
      );
      const metricCards = [
        { title: "Total Revenue", value: money(revenue), icon: faSackDollar, note: `paid · ${period.toLowerCase()}` },
        { title: "Total Orders", value: String(orderRows.length), icon: faCartShopping, note: period },
        {
          title: "Average Order",
          value: money(paidOrders.length ? revenue / paidOrders.length : 0),
          icon: faChartPie,
          note: "paid orders",
        },
        { title: "Total Customers", value: String(uniqueCustomers.size), icon: faUsers, note: period },
      ];
      const points = salesLabels(period, now).map((day) => ({ day, amount: 0 }));
      orderRows.forEach((order) => {
        if (order.payment_status !== "Paid" || order.status === "Cancelled") return;
        const orderDate = new Date(order.created_at);
        let index: number;
        if (period === "This Year") index = orderDate.getMonth();
        else if (period === "This Month") index = orderDate.getDate() - 1;
        else index = Math.round((startOfDay(orderDate).getTime() - startOfDay(now).getTime()) / 86_400_000) + 6;
        if (points[index]) points[index].amount += Number(order.total_amount || 0);
      });
      const popularProducts = Array.from(popular.entries())
        .map(([name, item]) => ({
          name,
          sold: item.quantity,
          price: money(item.quantity ? item.value / item.quantity : 0),
          icon: name.toLowerCase().includes("pizza") ? "🍕" : name.toLowerCase().includes("chicken") ? "🍗" : "🍽️",
          imageUrl: null as string | null,
        }))
        .sort((a, b) => b.sold - a.sold)
        .slice(0, 4);
      if (popularProducts.length) {
        const { data: menuData } = await supabase.from("menu_items").select("name, image_url");
        if (!active) return;
        const menuRows = (menuData || []) as { name: string; image_url: string | null }[];
        for (const product of popularProducts) {
          const productName = product.name.trim().toLowerCase();
          const match = menuRows
            .filter((menuItem) => {
              const menuName = menuItem.name.trim().toLowerCase();
              return productName === menuName || productName.startsWith(`${menuName} (`);
            })
            .sort((a, b) => b.name.length - a.name.length)[0];
          product.imageUrl = match?.image_url || null;
        }
      }
      const statusSummary = ["Completed", "Preparing", "Pending"].reduce<Record<string, number>>((result, status) => {
        result[status] = orderRows.filter((order) => order.status === status).length;
        return result;
      }, {});

      setOrders(dashboardOrders);
      setProducts(popularProducts);
      setSales(points);
      setStats(metricCards);
      setSummary(statusSummary);
      setLoading(false);
    }

    void loadDashboard();
    return () => {
      active = false;
    };
  }, [period, supabase]);

  const filteredOrders = orders
    .filter((order) => `${order.id} ${order.name}`.toLowerCase().includes(search.toLowerCase()))
    .slice(0, 5);
  const maxSales = Math.max(1, ...sales.map((item) => item.amount));
  const salesChartPoints = sales.map((item, index) => ({
    x: sales.length > 1 ? 14 + (index * 632) / (sales.length - 1) : 330,
    y: 182 - (item.amount / maxSales) * 138,
    ...item,
  }));
  const salesLine = smoothPath(salesChartPoints);
  const salesArea = salesChartPoints.length
    ? `${salesLine} L${salesChartPoints[salesChartPoints.length - 1].x.toFixed(1)},185 L${salesChartPoints[0].x.toFixed(1)},185 Z`
    : "";
  const maxSummaryCount = Math.max(1, ...(Object.values(summary).length ? Object.values(summary) : [1]));
  const totalSummaryOrders = (summary.Completed || 0) + (summary.Preparing || 0) + (summary.Pending || 0);
  const labelStep = sales.length <= 12 ? 1 : sales.length <= 20 ? 2 : 4;

  function navigateTo(name: string) {
    const routes: Record<string, string> = {
      "POS System": "/pos",
      Orders: "/orders",
      Menu: "/menu",
      Inventory: "/inventory",
      Tables: "/tables",
      Customers: "/customers",
      Analytics: "/analytics",
      "Staff Access": "/staff",
      "Staff Activity": "/activity",
    };
    if (routes[name]) {
      router.push(routes[name]);
      setMobileMenu(false);
      return;
    }
    setActivePage(name);
    setMobileMenu(false);
  }

  return (
    <div className="min-h-screen text-[#240c16] lg:flex">
      {/* Mobile overlay */}
      {mobileMenu && (
        <div
          className="fixed inset-0 z-40 bg-[#3c0818]/40 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileMenu(false)}
        />
      )}

      {/* Hover-Expand Frosted Glass Sidebar */}
      <aside
        className={`group/sidebar ros-glass-sidebar fixed inset-y-0 left-0 z-50 flex w-[220px] flex-col overflow-hidden px-2 py-5 text-[#240c16] transition-[transform,width] duration-300 ease-[cubic-bezier(.22,1,.36,1)] lg:sticky lg:top-0 lg:h-screen lg:w-[64px] lg:translate-x-0 lg:hover:w-[224px] ${
          mobileMenu ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="mb-7 flex items-center gap-3 overflow-hidden whitespace-nowrap px-0.5 lg:justify-center lg:gap-0 lg:px-0 lg:transition-all lg:duration-300 lg:group-hover/sidebar:justify-start lg:group-hover/sidebar:gap-3 lg:group-hover/sidebar:px-0.5">
          <div className="ros-pulse-logo flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#e84c7a] to-[#9f1d48] text-white">
            <FontAwesomeIcon icon={faUtensils} aria-hidden="true" className="h-4 w-4" />
          </div>
          <span className="text-sm font-bold tracking-tight text-[#240c16] transition-all duration-200 lg:w-0 lg:overflow-hidden lg:opacity-0 lg:group-hover/sidebar:w-auto lg:group-hover/sidebar:opacity-100">
            Restaurant OS
          </span>
          <button
            className="ml-auto rounded-lg px-2 py-1 text-[#240c16]/75 lg:hidden"
            onClick={() => setMobileMenu(false)}
            aria-label="Close navigation"
          >
            <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
          </button>
        </div>

        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto overflow-x-hidden">
          {navigation.map((item) => {
            const isActive = activePage === item.name;
            return (
              <button
                key={item.name}
                onClick={() => navigateTo(item.name)}
                className={`flex w-full items-center gap-3 overflow-hidden whitespace-nowrap rounded-xl border px-3 py-2.5 text-left text-sm font-medium transition-all duration-200 lg:justify-center lg:gap-0 lg:px-0 lg:duration-300 lg:group-hover/sidebar:justify-start lg:group-hover/sidebar:gap-3 lg:group-hover/sidebar:px-3 ${
                  isActive
                    ? "active-nav-item font-semibold"
                    : "border-transparent text-[#240c16]/65 hover:translate-x-0.5 hover:bg-white/50 hover:text-[#9f1d48]"
                }`}
              >
                <NavIcon name={item.icon} />
                <span className="transition-all duration-200 lg:w-0 lg:overflow-hidden lg:opacity-0 lg:group-hover/sidebar:w-auto lg:group-hover/sidebar:opacity-100">
                  {item.name}
                </span>
                {item.name === "Orders" && (
                  <span className="ml-auto flex h-4 min-w-[18px] shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#e84c7a] to-[#9f1d48] px-1.5 text-[10px] font-bold text-white transition-all duration-200 lg:ml-0 lg:w-0 lg:min-w-0 lg:overflow-hidden lg:px-0 lg:opacity-0 lg:group-hover/sidebar:ml-auto lg:group-hover/sidebar:w-auto lg:group-hover/sidebar:min-w-[18px] lg:group-hover/sidebar:px-1.5 lg:group-hover/sidebar:opacity-100">
                    {loading ? "…" : summary.Pending || 0}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="mt-3 shrink-0 space-y-1.5 border-t border-[#9f1d48]/15 pt-3.5">
          <button
            onClick={() => router.push("/settings")}
            className={`flex w-full items-center gap-3 overflow-hidden whitespace-nowrap rounded-xl border px-3 py-2.5 text-left text-sm font-medium transition-all lg:justify-center lg:gap-0 lg:px-0 lg:duration-300 lg:group-hover/sidebar:justify-start lg:group-hover/sidebar:gap-3 lg:group-hover/sidebar:px-3 ${
              activePage === "Settings"
                ? "active-nav-item font-semibold"
                : "border-transparent text-[#240c16]/65 hover:bg-white/50 hover:text-[#9f1d48]"
            }`}
          >
            <FontAwesomeIcon icon={faGear} aria-hidden="true" className="h-5 w-5 shrink-0" />
            <span className="transition-all duration-200 lg:w-0 lg:overflow-hidden lg:opacity-0 lg:group-hover/sidebar:w-auto lg:group-hover/sidebar:opacity-100">
              Settings
            </span>
          </button>

          <button
            onClick={handleLogout}
            className="flex w-full items-center gap-3 overflow-hidden whitespace-nowrap rounded-xl border border-transparent px-3 py-2.5 text-left text-sm font-semibold text-[#c82848] transition lg:justify-center lg:gap-0 lg:px-0 lg:duration-300 lg:group-hover/sidebar:justify-start lg:group-hover/sidebar:gap-3 lg:group-hover/sidebar:px-3 hover:bg-white/45"
          >
            <FontAwesomeIcon icon={faArrowRightFromBracket} aria-hidden="true" className="h-5 w-5 shrink-0" />
            <span className="transition-all duration-200 lg:w-0 lg:overflow-hidden lg:opacity-0 lg:group-hover/sidebar:w-auto lg:group-hover/sidebar:opacity-100">
              Logout
            </span>
          </button>

          <div className="flex items-center gap-3 overflow-hidden whitespace-nowrap px-2 py-1.5 lg:justify-center lg:gap-0 lg:px-0 lg:transition-all lg:duration-300 lg:group-hover/sidebar:justify-start lg:group-hover/sidebar:gap-3 lg:group-hover/sidebar:px-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#e84c7a] to-[#9f1d48] text-xs font-bold text-white shadow-md shadow-[#9f1d48]/35">
              R
            </div>
            <div className="min-w-0 transition-all duration-200 lg:w-0 lg:overflow-hidden lg:opacity-0 lg:group-hover/sidebar:w-auto lg:group-hover/sidebar:opacity-100">
              <p className="truncate text-xs font-semibold text-[#240c16]">Restaurant Owner</p>
              <p className="truncate text-[11px] text-[#240c16]/60">Administrator</p>
            </div>
          </div>
        </div>
      </aside>

      {/* Main */}
      <main className="min-w-0 flex-1 p-5 sm:p-6 lg:px-8 lg:py-7">
        {/* Header */}
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileMenu(true)}
              className="ros-glass-pill flex h-10 w-10 items-center justify-center rounded-xl text-[#240c16] lg:hidden"
              aria-label="Open menu"
            >
              <FontAwesomeIcon icon={faBars} aria-hidden="true" className="h-4 w-4" />
            </button>
            <div>
              <p className="mb-0.5 text-xs font-medium text-[#240c16]/60">Workspace / Overview</p>
              <h2 className="text-2xl font-bold tracking-tight text-[#240c16] sm:text-3xl">Dashboard</h2>
              <p className="mt-0.5 text-xs text-[#240c16]/65 sm:text-sm">
                Welcome back! Here&apos;s what&apos;s happening today.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="ros-glass-pill hidden items-center gap-2 rounded-full px-4 py-2 sm:flex">
              <FontAwesomeIcon icon={faMagnifyingGlass} aria-hidden="true" className="h-3.5 w-3.5 text-[#240c16]/55" />
              <input
                placeholder="Search orders…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-36 bg-transparent text-sm text-[#240c16] outline-none placeholder:text-[#240c16]/50"
              />
            </div>
            <button
              onClick={() => alert("No new notifications")}
              className="ros-glass-pill relative flex h-10 w-10 items-center justify-center rounded-full text-sm transition hover:-translate-y-0.5"
              aria-label="Notifications"
            >
              {"\uD83D\uDD14"}
              <span className="ros-ping-dot absolute right-2 top-2 h-2 w-2 rounded-full bg-[#d93b6b]" />
            </button>
            <div className="ros-glass-pill hidden rounded-full px-4 py-2 text-sm font-medium text-[#240c16] sm:block">
              {"\uD83D\uDCC5"} Today
            </div>
          </div>
        </header>

        {error && (
          <p role="alert" className="mb-5 rounded-2xl border border-[#c82848]/35 bg-[#c82848]/15 p-4 text-sm font-medium text-[#7a1134] backdrop-blur-md">
            Could not load dashboard data: {error}
          </p>
        )}

        {lowStockItems.length > 0 && (
          <section className="ros-glass-card mb-5 rounded-2xl border border-amber-400/40 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-semibold text-[#7a1134]">
                  Low-stock alert · {lowStockItems.length} {lowStockItems.length === 1 ? "item" : "items"}
                </h3>
                <p className="mt-1 text-sm text-[#240c16]/75">
                  {lowStockItems
                    .slice(0, 5)
                    .map((item) => `${item.item_name} (${item.quantity} ${item.unit} left)`)
                    .join(" · ")}
                  {lowStockItems.length > 5 ? ` · +${lowStockItems.length - 5} more` : ""}
                </p>
              </div>
              <button
                onClick={() => router.push("/inventory")}
                className="rounded-full bg-gradient-to-r from-[#e84c7a] to-[#9f1d48] px-4 py-2 text-sm font-semibold text-white shadow-md shadow-[#9f1d48]/25 hover:brightness-110"
              >
                Open Inventory
              </button>
            </div>
          </section>
        )}

        {/* Statistics */}
        <section className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {stats.map((stat, idx) => {
            const iconGradient =
              idx === 0
                ? "from-[#f06292] to-[#9f1d48] shadow-[#9f1d48]/35"
                : idx === 1
                  ? "from-[#e57373] to-[#b71c3a] shadow-[#b71c3a]/35"
                  : idx === 2
                    ? "from-[#f48fb1] to-[#ad1457] shadow-[#ad1457]/35"
                    : "from-[#ef9a9a] to-[#8e1438] shadow-[#8e1438]/30";
            return (
              <div
                key={stat.title}
                className="ros-glass-card ros-glass-stat group rounded-[22px] p-5"
              >
                <div className="mb-3.5 flex items-center justify-between">
                  <p className="text-xs font-medium text-[#240c16]/60">{stat.title}</p>
                  <div
                    className={`flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br ${iconGradient} text-base text-white shadow-md transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-110`}
                  >
                    <FontAwesomeIcon icon={stat.icon} aria-hidden="true" />
                  </div>
                </div>
                <h3 className="text-2xl font-bold tracking-tight text-[#240c16] tabular-nums sm:text-[1.75rem]">
                  <AnimatedStat value={stat.value} loading={loading} />
                </h3>
                <p className="mt-1.5 text-xs text-[#240c16]/55">{stat.note}</p>
              </div>
            );
          })}
        </section>

        {/* Sales + Summary */}
        <section className="mb-5 grid grid-cols-1 gap-4 xl:grid-cols-3">
          {/* Sales Overview Chart */}
          <div className="ros-glass-card rounded-[22px] p-5 sm:p-6 xl:col-span-2">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold tracking-tight text-[#240c16]">Sales Overview</h3>
                <p className="mt-0.5 text-xs text-[#240c16]/60">Track your restaurant&apos;s revenue</p>
              </div>
              <select
                value={period}
                onChange={(e) => setPeriod(e.target.value as Period)}
                className="rounded-full border border-white/90 bg-[#ffeef5]/80 px-3.5 py-1.5 text-xs font-semibold text-[#240c16] shadow-sm outline-none transition hover:bg-white"
              >
                <option>This Week</option>
                <option>This Month</option>
                <option>This Year</option>
              </select>
            </div>

            <div className="flex rounded-2xl border border-white/70 bg-white/30 px-2 pb-1 pt-2.5 shadow-inner">
              <div className="flex min-w-[40px] flex-col justify-between pb-5 pr-2 pt-1 text-right text-[10px] font-semibold text-[#240c16]/55 tabular-nums">
                <span>{fmtY(maxSales)}</span>
                <span>{fmtY(maxSales * 0.67)}</span>
                <span>{fmtY(maxSales * 0.33)}</span>
                <span>0</span>
              </div>
              <div className="min-w-0 flex-1">
                <svg
                  viewBox="0 0 660 190"
                  preserveAspectRatio="none"
                  role="img"
                  aria-label={`Paid revenue line chart for ${period.toLowerCase()}`}
                  className="block h-48 w-full overflow-visible"
                >
                  <defs>
                    <linearGradient id="sales-line-gradient" x1="0" x2="1" y1="0" y2="0">
                      <stop offset="0%" stopColor="#e84c7a" />
                      <stop offset="100%" stopColor="#9f1d48" />
                    </linearGradient>
                    <linearGradient id="sales-area-gradient" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor="#e84c7a" stopOpacity=".32" />
                      <stop offset="100%" stopColor="#e84c7a" stopOpacity=".01" />
                    </linearGradient>
                  </defs>
                  {[40, 90, 140].map((y) => (
                    <line
                      key={y}
                      x1="0"
                      x2="660"
                      y1={y}
                      y2={y}
                      stroke="rgba(159,29,72,.12)"
                      strokeDasharray="4 5"
                    />
                  ))}
                  <line x1="0" x2="660" y1="185" y2="185" stroke="rgba(159,29,72,.16)" />
                  {salesArea && <path d={salesArea} fill="url(#sales-area-gradient)" className="ros-area-fade" />}
                  {salesLine && (
                    <path
                      d={salesLine}
                      fill="none"
                      stroke="url(#sales-line-gradient)"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                      className="ros-chart-draw"
                    />
                  )}
                  {salesChartPoints.map((point, index) => (
                    <circle
                      key={point.day}
                      cx={point.x}
                      cy={point.y}
                      r="4"
                      fill="#ffffff"
                      stroke="#c82d62"
                      strokeWidth="2.5"
                      vectorEffect="non-scaling-stroke"
                      className="ros-point-pop cursor-pointer drop-shadow"
                      style={{ animationDelay: `${0.5 + index * 0.04}s` }}
                    >
                      <title>{`${point.day}: ${money(point.amount)}`}</title>
                    </circle>
                  ))}
                </svg>
                <div className="flex justify-between gap-1 px-1 pt-1.5">
                  {sales.map((item, idx) => (
                    <span
                      key={item.day}
                      className="min-w-0 flex-1 truncate text-center text-[10px] font-medium text-[#240c16]/60"
                    >
                      {idx % labelStep === 0 || idx === sales.length - 1 ? item.day : ""}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-4 border-t border-[#9f1d48]/12 pt-3.5">
              <p className="text-xs text-[#240c16]/60">
                <span className="mr-2 inline-block h-2 w-2 rounded-full bg-[#d93b6b]" />
                Paid revenue · {period.toLowerCase()}
              </p>
            </div>
          </div>

          {/* Order Summary */}
          <div className="ros-glass-card flex flex-col justify-between rounded-[22px] p-5 sm:p-6">
            <div>
              <h3 className="text-base font-bold tracking-tight text-[#240c16]">Order Summary</h3>
              <p className="mt-0.5 text-xs text-[#240c16]/60">{period} order status</p>

              <div className="mt-6 space-y-5">
                {[
                  { name: "Completed", gradient: "from-[#4ade80] to-[#16a34a]" },
                  { name: "Preparing", gradient: "from-[#fbbf24] to-[#d97706]" },
                  { name: "Pending", gradient: "from-[#e84c7a] to-[#9f1d48]" },
                ].map((item) => (
                  <div key={item.name}>
                    <div className="mb-1.5 flex justify-between text-xs font-medium">
                      <span className="text-[#240c16]/65">{item.name}</span>
                      <span className="font-bold text-[#240c16] tabular-nums">
                        {loading ? "—" : summary[item.name] || 0}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-[#9f1d48]/12">
                      <div
                        className={`h-full rounded-full bg-gradient-to-r ${item.gradient} transition-all duration-700 ease-out`}
                        style={{
                          width: `${loading ? 0 : ((summary[item.name] || 0) / maxSummaryCount) * 100}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="ros-crimson-box mt-6 rounded-2xl p-4 transition-transform duration-300 hover:-translate-y-1">
              <p className="text-xs font-medium text-[#ffe4ec]/80">{period} Performance</p>
              <p className="mt-1.5 text-2xl font-bold text-white tabular-nums">
                {loading ? "Loading…" : `${totalSummaryOrders || orders.length} Orders`}
              </p>
              <p className="mt-1 text-[11px] text-[#ffe4ec]/70">Orders saved in this period</p>
            </div>
          </div>
        </section>

        {/* Recent Orders */}
        <section className="ros-glass-card mb-5 overflow-hidden rounded-[22px]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#9f1d48]/10 px-5 py-4 sm:px-6">
            <div>
              <h3 className="text-base font-bold tracking-tight text-[#240c16]">Recent Orders</h3>
              <p className="mt-0.5 text-xs text-[#240c16]/60">Monitor your latest customer orders</p>
            </div>
            <button
              onClick={() => router.push("/orders")}
              className="rounded-full border border-[#d93b6b]/25 bg-white/70 px-4 py-1.5 text-xs font-semibold text-[#9f1d48] transition hover:-translate-y-0.5 hover:bg-[#9f1d48] hover:text-white"
            >
              View All {"\u2192"}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="bg-[#9f1d48]/5 text-[11px] font-bold uppercase tracking-wider text-[#240c16]/45">
                <tr>
                  <th className="px-5 py-3">Order ID</th>
                  <th className="px-5 py-3">Customer</th>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3">Items</th>
                  <th className="px-5 py-3">Amount</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredOrders.map((order) => (
                  <tr
                    key={order.id}
                    className="border-t border-[#9f1d48]/10 transition hover:bg-white/45"
                  >
                    <td className="px-5 py-3.5 font-bold text-[#9f1d48]">{order.id}</td>
                    <td className="px-5 py-3.5 font-semibold text-[#240c16]">{order.name}</td>
                    <td className="px-5 py-3.5 text-[#240c16]/60">{order.date}</td>
                    <td className="px-5 py-3.5 text-[#240c16]/60">{order.items}</td>
                    <td className="px-5 py-3.5 font-bold text-[#240c16] tabular-nums">{order.amount}</td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                          order.status === "Completed"
                            ? "bg-emerald-600/15 text-emerald-800"
                            : order.status === "Preparing"
                              ? "bg-amber-600/15 text-amber-800"
                              : "bg-[#d93b6b]/15 text-[#9f1d48]"
                        }`}
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-current" />
                        {order.status}
                      </span>
                    </td>
                  </tr>
                ))}
                {loading && (
                  <tr>
                    <td colSpan={6} className="px-6 py-8 text-center text-[#240c16]/60">
                      Loading recent orders…
                    </td>
                  </tr>
                )}
                {!loading && filteredOrders.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-6 py-8 text-center text-[#240c16]/60">
                      No matching orders found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Popular Products */}
        <section className="ros-glass-card rounded-[22px] p-5 sm:p-6">
          <div className="mb-4">
            <h3 className="text-base font-bold tracking-tight text-[#240c16]">Popular Menu Items</h3>
            <p className="mt-0.5 text-xs text-[#240c16]/60">Your best-selling restaurant products</p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {products.map((product) => (
              <div
                key={product.name}
                className="group flex items-center gap-3 rounded-2xl border border-white/85 bg-gradient-to-br from-[#ffe8f2]/70 to-[#ffbad6]/45 p-3.5 shadow-sm transition-all duration-300 hover:-translate-y-1.5 hover:border-white hover:shadow-lg"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#d93b6b]/20 bg-[#d93b6b]/12 text-xl transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-110">
                  {product.imageUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={product.imageUrl}
                      alt={product.name}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    product.icon
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#240c16]">{product.name}</p>
                  <p className="mt-0.5 text-xs text-[#240c16]/60">{product.sold} sold</p>
                  <p className="mt-0.5 text-xs font-bold text-[#9f1d48]">{product.price}</p>
                </div>
              </div>
            ))}
            {!loading && products.length === 0 && (
              <p className="text-sm text-[#240c16]/65">No menu items sold in this period.</p>
            )}
            {loading && <p className="text-sm text-[#240c16]/65">Loading popular items…</p>}
          </div>
        </section>

        <footer className="py-6 text-center text-xs text-white/75">
          Restaurant OS &#169; 2026 &#183; Management Dashboard
        </footer>
      </main>
    </div>
  );
}
