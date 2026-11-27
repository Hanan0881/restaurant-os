
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faSackDollar, faCartShopping, faChartPie, faUsers, faUtensils, faMagnifyingGlass, faGear, faArrowRightFromBracket, faBars } from "@fortawesome/free-solid-svg-icons";
import { createClient } from "@/lib/supabase-browser";
import { NavIcon, type IconName } from "@/components/app-sidebar";
type Period = "This Week" | "This Month" | "This Year";
type OrderRow = { id: number; order_number: string; customer_name: string; customer_phone: string | null; customer_id: number | null; total_amount: number | string; payment_status: string; status: string; created_at: string };
type OrderItemRow = { order_id: number; item_name: string; quantity: number; unit_price: number | string };
type DashboardOrder = { id: string; name: string; date: string; items: number; amount: string; status: string };
type PopularProduct = { name: string; sold: number; price: string; icon: string; imageUrl: string | null };

const money = (amount: number) => `Rs. ${amount.toLocaleString("en-PK", { maximumFractionDigits: 0 })}`;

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
  if (period === "This Year") return Array.from({ length: 12 }, (_, month) => new Date(now.getFullYear(), month, 1).toLocaleDateString("en", { month: "short" }));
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
  const [lowStockItems, setLowStockItems] = useState<{ id: number; item_name: string; unit: string; quantity: number; minimum_quantity: number }[]>([]);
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
        .select("id, order_number, customer_name, customer_phone, customer_id, total_amount, payment_status, status, created_at")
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
        setLowStockItems((stockData || []).filter((item) => Number(item.quantity) <= Number(item.minimum_quantity)) as typeof lowStockItems);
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
      const uniqueCustomers = new Set(orderRows.filter((order) => order.status !== "Cancelled").map((order) =>
        order.customer_id ? `id:${order.customer_id}` : order.customer_phone?.trim() ? `phone:${order.customer_phone.trim()}` : order.customer_name.trim().toLowerCase()
      ).filter((key) => key !== "walk-in customer"));
      const metricCards = [
        { title: "Total Revenue", value: money(revenue), icon: faSackDollar, note: `paid · ${period.toLowerCase()}` },
        { title: "Total Orders", value: String(orderRows.length), icon: faCartShopping, note: period },
        { title: "Average Order", value: money(paidOrders.length ? revenue / paidOrders.length : 0), icon: faChartPie, note: "paid orders" },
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
        .map(([name, item]) => ({ name, sold: item.quantity, price: money(item.quantity ? item.value / item.quantity : 0), icon: name.toLowerCase().includes("pizza") ? "🍕" : name.toLowerCase().includes("chicken") ? "🍗" : "🍽️", imageUrl: null as string | null }))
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
    return () => { active = false; };
  }, [period]);

  const filteredOrders = orders.filter((order) =>
    `${order.id} ${order.name}`.toLowerCase().includes(search.toLowerCase())
  ).slice(0, 5);
  const maxSales = Math.max(1, ...sales.map((item) => item.amount));
  const salesChartPoints = sales.map((item, index) => ({
    x: sales.length > 1 ? 24 + (index * 652) / (sales.length - 1) : 350,
    y: 178 - (item.amount / maxSales) * 140,
    ...item,
  }));
  const salesLine = salesChartPoints.map((point, index) => `${index === 0 ? "M" : "L"}${point.x},${point.y}`).join(" ");
  const salesArea = salesChartPoints.length
    ? `${salesLine} L${salesChartPoints[salesChartPoints.length - 1].x},188 L${salesChartPoints[0].x},188 Z`
    : "";
  const maxSummaryCount = Math.max(1, ...Object.values(summary));

  return (
    <div className="min-h-screen bg-[#F7F3E8] text-[#28291F] lg:flex">

      {/* Mobile overlay */}
      {mobileMenu && (
        <div
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={() => setMobileMenu(false)}
        />
      )}

      {/* Sidebar */}
      <aside className={`fixed inset-y-0 left-0 z-50 flex w-[min(16rem,86vw)] flex-col overflow-hidden border-r border-[#414923]/30 bg-[#65703A] p-5 text-white transition-transform duration-300 lg:translate-x-0 ${
        mobileMenu ? "translate-x-0" : "-translate-x-full"
      } lg:sticky lg:top-0 lg:h-screen`}>

        <div className="mb-10 flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#929B58] to-[#414923] text-white shadow-lg shadow-[#414923]/25">
            <FontAwesomeIcon icon={faUtensils} aria-hidden="true" className="h-6 w-6 text-[#28291F]" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-[#28291F]">Restaurant OS</h1>
            <p className="text-xs text-[#F3F0E4]/75">Management System</p>
          </div>
          <button
            className="ml-auto text-[#F3F0E4] lg:hidden"
            onClick={() => setMobileMenu(false)}
          >
            ✕
          </button>
        </div>

        <p className="mb-4 px-3 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#F3F0E4]/70">
          Workspace
        </p>

        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto">
          {navigation.map((item) => (
            <button
              key={item.name}
              onClick={() => {
   if (item.name === "POS System") {
    router.push("/pos");
    setMobileMenu(false);
    return;
  }

  if (item.name === "Orders") {
    router.push("/orders");
    setMobileMenu(false);
    return;
  }

  if (item.name === "Menu") {
  router.push("/menu");
  setMobileMenu(false);
  return;
  }

  if (item.name === "Inventory") {
  router.push("/inventory");
  setMobileMenu(false);
  return;
  }
  
  if (item.name === "Tables") {
  router.push("/tables");
  setMobileMenu(false);
  return;
  }
  
  if (item.name === "Customers") {
  router.push("/customers");
  setMobileMenu(false);
  return;
  }

  if (item.name === "Analytics") {
  router.push("/analytics");
  setMobileMenu(false);
  return;
  }

  if (item.name === "Staff Access") {
  router.push("/staff");
  setMobileMenu(false);
  return;
  }
  if (item.name === "Staff Activity") {
  router.push("/activity");
  setMobileMenu(false);
  return;
  }
  setActivePage(item.name);
  setMobileMenu(false);
}}
              className={`flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition-all ${
                activePage === item.name
                  ? "active-nav-item bg-[#F1EAD5] text-[#3C4524] shadow-lg shadow-black/10"
                  : "text-[#F3F0E4]/85 hover:bg-[#505A2B] hover:text-white"
              }`}
            >
              <NavIcon name={item.icon} />
              {item.name}
              {item.name === "Orders" && (
                <span className="ml-auto rounded-full bg-white/15 px-2 py-0.5 text-[10px] text-[#F3F0E4]">
                  {loading ? "…" : summary.Pending || 0}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="shrink-0 space-y-4 border-t border-white/15 pt-5">
          <button
  onClick={() => setActivePage("Settings")}
  className={`flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition-all ${
    activePage === "Settings"
      ? "active-nav-item bg-[#F1EAD5] text-[#3C4524] shadow-lg shadow-black/10"
      : "text-[#F3F0E4]/85 hover:bg-[#505A2B] hover:text-white"
  }`}
>
              <FontAwesomeIcon icon={faGear} aria-hidden="true" className="h-5 w-5" />
  Settings
</button>

          <div className="flex items-center gap-3 rounded-xl border border-white/15 bg-[#505A2B] p-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F1EAD5] font-bold text-[#3C4524]">
              A
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white">Administrator</p>
              <p className="text-xs text-[#F3F0E4]/75">Restaurant Owner</p>
            </div>
            <span className="ml-auto text-[#F3F0E4]/70">&#8942;</span>
          </div>

          <button
            onClick={handleLogout}
            className="w-full rounded-xl border border-red-500/20 px-4 py-3 text-left text-sm font-medium text-red-300 transition hover:bg-red-500/10"
          >
            <FontAwesomeIcon icon={faArrowRightFromBracket} aria-hidden="true" className="mr-2 h-4 w-4" />Logout
          </button>
        </div>
      </aside>

      {/* Main */}
      <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">

        {/* Header */}
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileMenu(true)}
              className="rounded-xl border border-[#596333]/30 bg-[#FCFAF2] p-3 lg:hidden"
            >
              <FontAwesomeIcon icon={faBars} aria-hidden="true" className="h-4 w-4" />
            </button>
            <div>
              <p className="mb-1 text-sm text-[#6E6B58]/65">Workspace / Overview</p>
              <h2 className="text-2xl font-bold tracking-tight text-[#28291F] sm:text-3xl">
                Dashboard
              </h2>
              <p className="mt-1 text-sm text-[#6E6B58]/75">
                Welcome back! Here's what's happening today.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden items-center gap-2 rounded-xl border border-[#596333]/30 bg-[#FCFAF2] px-3 py-2.5 sm:flex">
              <FontAwesomeIcon icon={faMagnifyingGlass} aria-hidden="true" className="h-4 w-4 text-[#6E6B58]" />
              <input
                placeholder="Search orders..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-36 bg-transparent text-sm text-[#28291F] outline-none placeholder:text-[#6E6B58]/50"
              />
            </div>
            <button
              onClick={() => alert("No new notifications")}
              className="relative rounded-xl border border-[#596333]/30 bg-[#FCFAF2] p-3 hover:bg-[#596333]/40"
            >
              {"\uD83D\uDD14"}
              <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[#99A269]" />
            </button>
            <div className="hidden rounded-xl border border-[#596333]/30 bg-[#FCFAF2] px-4 py-2.5 text-sm text-[#28291F] sm:block">
              {"\uD83D\uDCC5"} Today
            </div>
          </div>
        </header>

        {error && <p role="alert" className="mb-5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-800">Could not load dashboard data: {error}</p>}

        {lowStockItems.length > 0 && <section className="mb-6 rounded-2xl border border-amber-300/25 bg-amber-300/[0.08] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold text-amber-800">Low-stock alert · {lowStockItems.length} {lowStockItems.length === 1 ? "item" : "items"}</h3>
              <p className="mt-1 text-sm text-[#E7D8C1]">{lowStockItems.slice(0, 5).map((item) => `${item.item_name} (${item.quantity} ${item.unit} left)`).join(" · ")}{lowStockItems.length > 5 ? ` · +${lowStockItems.length - 5} more` : ""}</p>
            </div>
            <button onClick={() => router.push("/inventory")} className="rounded-lg border border-amber-200/20 px-4 py-2 text-sm font-semibold text-amber-100 hover:bg-amber-100/10">Open Inventory</button>
          </div>
        </section>}

        {/* Statistics */}
        <section className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {stats.map((stat) => (
            <div
              key={stat.title}
              className="group rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 transition hover:-translate-y-1 hover:border-[#99A269]/50"
            >
              <div className="flex items-center justify-between">
                <p className="text-sm text-[#6E6B58]/80">{stat.title}</p>
                <div className={`flex h-11 w-11 items-center justify-center rounded-xl text-xl ${
                  stat.title === "Total Revenue"
                    ? "bg-gradient-to-br from-[#E9BC63] to-[#C87942] text-[#FCFAF2] shadow-md shadow-[#C87942]/20"
                    : stat.title === "Total Orders"
                    ? "bg-gradient-to-br from-[#79B9D0] to-[#477E96] text-[#FCFAF2] shadow-md shadow-[#477E96]/20"
                    : stat.title === "Average Order"
                    ? "bg-gradient-to-br from-[#B49AD7] to-[#8065A5] text-[#FCFAF2] shadow-md shadow-[#8065A5]/20"
                    : "bg-gradient-to-br from-[#8DBA84] to-[#54875A] text-[#FCFAF2] shadow-md shadow-[#54875A]/20"
                }`}>
                  <FontAwesomeIcon icon={stat.icon} aria-hidden="true" />
                </div>
              </div>
              <h3 className="mt-5 text-2xl font-bold tracking-tight text-[#28291F] sm:text-3xl">
                {loading ? "Loading…" : stat.value}
              </h3>
              <div className="mt-3 flex items-center gap-2 text-xs">
                <span className="text-[#6E6B58]/60">{stat.note}</span>
              </div>
            </div>
          ))}
        </section>

        {/* Sales and Summary */}
        <section className="mb-8 grid grid-cols-1 gap-5 xl:grid-cols-3">

          {/* Sales chart */}
          <div className="rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 sm:p-6 xl:col-span-2">
            <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-[#28291F]">Sales Overview</h3>
                <p className="mt-1 text-sm text-[#6E6B58]/65">
                  Track your restaurant's performance
                </p>
              </div>
              <select
                value={period}
                onChange={(e) => setPeriod(e.target.value as Period)}
                className="rounded-lg border border-[#596333]/30 bg-[#F7F3E8] px-3 py-2 text-sm text-[#28291F] outline-none"
              >
                <option>This Week</option>
                <option>This Month</option>
                <option>This Year</option>
              </select>
            </div>

            <div className="overflow-hidden rounded-2xl bg-gradient-to-b from-[#F4E7C7]/45 via-[#EEF0DF]/35 to-transparent px-1 pt-2">
              <svg viewBox="0 0 700 200" preserveAspectRatio="none" role="img" aria-label={`Paid revenue line chart for ${period.toLowerCase()}`} className="h-52 w-full overflow-visible">
                <defs>
                  <linearGradient id="sales-line-gradient" x1="0" x2="1" y1="0" y2="0">
                    <stop offset="0%" stopColor="#D39445" />
                    <stop offset="55%" stopColor="#8F9958" />
                    <stop offset="100%" stopColor="#477E70" />
                  </linearGradient>
                  <linearGradient id="sales-area-gradient" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor="#D39445" stopOpacity=".28" />
                    <stop offset="100%" stopColor="#8F9958" stopOpacity=".015" />
                  </linearGradient>
                </defs>
                {[38, 88, 138, 188].map((y) => <line key={y} x1="24" x2="676" y1={y} y2={y} stroke="#596333" strokeOpacity=".12" strokeDasharray="4 6" />)}
                {salesArea && <path d={salesArea} fill="url(#sales-area-gradient)" />}
                {salesLine && <path d={salesLine} fill="none" stroke="url(#sales-line-gradient)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
                {salesChartPoints.map((point) => <circle key={point.day} cx={point.x} cy={point.y} r="4.5" fill="#FCFAF2" stroke="#71814A" strokeWidth="2.5" vectorEffect="non-scaling-stroke"><title>{`${point.day}: ${money(point.amount)}`}</title></circle>)}
              </svg>
              <div className="-mt-1 flex justify-between gap-1 px-1">
                {sales.map((item) => <span key={item.day} className="min-w-0 flex-1 truncate text-center text-[10px] font-medium text-[#6E6B58]/75 sm:text-xs">{item.day}</span>)}
              </div>
            </div>

            <div className="mt-6 border-t border-[#596333]/20 pt-5">
              <p className="text-xs text-[#6E6B58]/65">
                <span className="mr-2 inline-block h-2 w-2 rounded-full bg-[#99A269]" />
                Paid order revenue for {period.toLowerCase()}
              </p>
            </div>
          </div>

          {/* Quick summary */}
          <div className="rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 sm:p-6">
            <h3 className="text-lg font-bold text-[#28291F]">Order Summary</h3>
            <p className="mt-1 text-sm text-[#6E6B58]/65">{period} order status</p>

            <div className="mt-8 space-y-7">
              {[
                { name: "Completed", color: "bg-emerald-400" },
                { name: "Preparing", color: "bg-[#99A269]" },
                { name: "Pending", color: "bg-yellow-400" },
              ].map((item) => (
                <div key={item.name}>
                  <div className="mb-2 flex justify-between text-sm">
                    <span className="text-[#6E6B58]">{item.name}</span>
                    <span className="font-semibold text-[#28291F]">{loading ? "—" : summary[item.name] || 0}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-[#F7F3E8]">
                    <div
                      className={`h-full rounded-full ${item.color}`}
                      style={{ width: `${loading ? 0 : ((summary[item.name] || 0) / maxSummaryCount) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-9 rounded-xl border border-[#99A269]/25 bg-[#596333]/20 p-4">
              <p className="text-sm font-semibold text-[#6E6B58]">
                {period} Performance
              </p>
              <p className="mt-2 text-2xl font-bold text-[#28291F]">{loading ? "Loading…" : `${orders.length} Orders`}</p>
              <p className="mt-1 text-xs text-[#6E6B58]/65">
                Orders saved in this period
              </p>
            </div>
          </div>
        </section>

        {/* Recent Orders */}
        <section className="mb-8 overflow-hidden rounded-2xl border border-[#596333]/20 bg-[#FCFAF2]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#596333]/20 p-5 sm:p-6">
            <div>
              <h3 className="text-lg font-bold text-[#28291F]">Recent Orders</h3>
              <p className="mt-1 text-sm text-[#6E6B58]/65">
                Monitor your latest customer orders
              </p>
            </div>
            <button
              onClick={() => router.push("/orders")}
              className="rounded-lg bg-[#596333]/30 px-4 py-2 text-sm font-semibold text-[#6E6B58] transition hover:bg-[#596333] hover:text-white"
            >
              View All {"\u2192"}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[650px] text-left text-sm">
              <thead className="bg-[#F7F3E8]/60 text-xs uppercase tracking-wider text-[#6E6B58]/60">
                <tr>
                  <th className="px-6 py-4">Order ID</th>
                  <th className="px-6 py-4">Customer</th>
                  <th className="px-6 py-4">Date</th>
                  <th className="px-6 py-4">Items</th>
                  <th className="px-6 py-4">Amount</th>
                  <th className="px-6 py-4">Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredOrders.map((order) => (
                  <tr key={order.id} className="border-t border-[#596333]/15 transition hover:bg-[#596333]/10">
                    <td className="px-6 py-5 font-semibold text-[#99A269]">{order.id}</td>
                    <td className="px-6 py-5 font-medium text-[#28291F]">{order.name}</td>
                    <td className="px-6 py-5 text-[#6E6B58]/70">{order.date}</td>
                    <td className="px-6 py-5 text-[#6E6B58]/70">{order.items}</td>
                    <td className="px-6 py-5 font-semibold text-[#28291F]">{order.amount}</td>
                    <td className="px-6 py-5">
                      <span className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                        order.status === "Completed"
                          ? "bg-emerald-500/10 text-emerald-400"
                          : order.status === "Preparing"
                          ? "bg-[#99A269]/15 text-[#6E6B58]"
                          : "bg-yellow-500/10 text-yellow-400"
                      }`}>
                        {order.status}
                      </span>
                    </td>
                  </tr>
                ))}
                {loading && (
                  <tr><td colSpan={6} className="px-6 py-10 text-center text-[#6E6B58]/60">Loading recent orders…</td></tr>
                )}
                {!loading && filteredOrders.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-6 py-10 text-center text-[#6E6B58]/60">
                      No matching orders found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Popular Products */}
        <section className="rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 sm:p-6">
          <div className="mb-6">
            <h3 className="text-lg font-bold text-[#28291F]">Popular Menu Items</h3>
            <p className="mt-1 text-sm text-[#6E6B58]/65">
              Your best-selling restaurant products
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {products.map((product) => (
              <div
                key={product.name}
                className="flex items-center gap-3 rounded-xl border border-[#596333]/20 bg-[#F7F3E8] p-4 transition hover:border-[#99A269]/50"
              >
                <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#596333]/15 text-2xl">
                  {product.imageUrl ? (
                    <img src={product.imageUrl} alt={product.name} loading="lazy" className="h-full w-full object-cover" />
                  ) : product.icon}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#28291F]">{product.name}</p>
                  <p className="mt-1 text-xs text-[#6E6B58]/60">{product.sold} sold</p>
                  <p className="mt-1 text-xs font-semibold text-[#6E6B58]">{product.price}</p>
                </div>
              </div>
            ))}
            {!loading && products.length === 0 && <p className="text-sm text-[#6E6B58]/65">No menu items sold in this period.</p>}
            {loading && <p className="text-sm text-[#6E6B58]/65">Loading popular items…</p>}
          </div>
        </section>

        <footer className="py-8 text-center text-xs text-[#6E6B58]/45">
          Restaurant OS &#169; 2026 &#183; Management Dashboard
        </footer>

      </main>
    </div>
  );
}












