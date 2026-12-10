"use client";

import { useCallback, useEffect, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faSackDollar, faReceipt, faChartPie, faUsers } from "@fortawesome/free-solid-svg-icons";
import { createClient } from "../../lib/supabase-browser";
import PageHeading from "../../components/page-heading";
import AnimatedNumber from "@/components/animated-number";

type Period = "This Week" | "This Month" | "This Year";
type OrderRow = {
  id: number;
  total_amount: number | string;
  status: string;
  payment_status: string;
  created_at: string;
  customer_id: number | null;
  customer_name: string;
  customer_phone: string | null;
};
type OrderItemRow = {
  order_id: number;
  item_name: string;
  quantity: number;
};
type SalesPoint = { label: string; amount: number };

const supabase = createClient();
const statusColors: Record<string, string> = {
  Completed: "bg-green-500",
  Pending: "bg-yellow-500",
  Preparing: "bg-blue-500",
  Ready: "bg-purple-500",
  Cancelled: "bg-red-500",
};

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function getRange(period: Period, now: Date) {
  const end = startOfDay(now);
  end.setDate(end.getDate() + 1);
  const start = startOfDay(now);

  if (period === "This Week") start.setDate(start.getDate() - 6);
  if (period === "This Month") start.setDate(1);
  if (period === "This Year") {
    start.setMonth(0, 1);
  }

  return { start, end };
}

function createSalesPoints(period: Period, now: Date): SalesPoint[] {
  if (period === "This Year") {
    return Array.from({ length: 12 }, (_, month) => ({
      label: new Date(now.getFullYear(), month, 1).toLocaleDateString("en", { month: "short" }),
      amount: 0,
    }));
  }

  const count = period === "This Week" ? 7 : new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    date.setDate(date.getDate() - (period === "This Week" ? 6 - index : date.getDate() - 1 - index));
    return {
      label: period === "This Week"
        ? date.toLocaleDateString("en", { weekday: "short" })
        : String(date.getDate()),
      amount: 0,
    };
  });
}

function salesPointIndex(period: Period, orderDate: Date) {
  if (period === "This Year") return orderDate.getMonth();
  if (period === "This Month") return orderDate.getDate() - 1;

  const today = startOfDay(new Date());
  const orderDay = startOfDay(orderDate);
  return Math.round((orderDay.getTime() - today.getTime()) / 86_400_000) + 6;
}

const formatMoney = (amount: number) => `Rs. ${amount.toLocaleString("en-PK", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
})}`;

export default function AnalyticsPage() {
  const [period, setPeriod] = useState<Period>("This Week");
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [items, setItems] = useState<OrderItemRow[]>([]);
  const [sales, setSales] = useState<SalesPoint[]>([]);
  const [customerCount, setCustomerCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError("");
    const now = new Date();
    const { start, end } = getRange(period, now);
    const { data, error: orderError } = await supabase
      .from("orders")
      .select("id, total_amount, status, payment_status, created_at, customer_id, customer_name, customer_phone")
      .gte("created_at", start.toISOString())
      .lt("created_at", end.toISOString())
      .order("created_at", { ascending: true });

    if (orderError) {
      setError(orderError.message);
      setOrders([]);
      setItems([]);
      setSales(createSalesPoints(period, now));
      setCustomerCount(0);
      setLoading(false);
      return;
    }

    const currentOrders = (data || []) as OrderRow[];
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session?.access_token) {
      setError("Your sign-in session expired. Sign in again to load archived sales history.");
      setOrders([]); setItems([]); setLoading(false); return;
    }
    const archiveResponse = await fetch(`/api/analytics/archived-orders?from=${encodeURIComponent(start.toISOString())}&to=${encodeURIComponent(end.toISOString())}`, {
      headers: { Authorization: `Bearer ${sessionData.session.access_token}` }, cache: "no-store",
    });
    const archivePayload = await archiveResponse.json().catch(() => ({})) as { orders?: OrderRow[]; items?: OrderItemRow[]; error?: string };
    if (!archiveResponse.ok) {
      setError(archivePayload.error || "Could not load archived sales history.");
      setOrders([]); setItems([]); setLoading(false); return;
    }
    const archivedOrders = (archivePayload.orders || []) as OrderRow[];
    const archivedItems = (archivePayload.items || []) as OrderItemRow[];
    const allOrders = [...currentOrders, ...archivedOrders].sort((a, b) => a.created_at.localeCompare(b.created_at));
    setOrders(allOrders);

    let activeItems: OrderItemRow[] = [];
    if (currentOrders.length) {
      const { data: itemData, error: itemError } = await supabase
        .from("order_items")
        .select("order_id, item_name, quantity")
        .in("order_id", currentOrders.map((order) => order.id));

      if (itemError) {
        setError(itemError.message);
        activeItems = [];
      } else {
        activeItems = (itemData || []) as OrderItemRow[];
      }
    }
    setItems([...activeItems, ...archivedItems]);

    const uniqueCustomers = new Set(
      allOrders
        .filter((order) => order.status !== "Cancelled")
        .map((order) => order.customer_id
          ? `id:${order.customer_id}`
          : order.customer_phone?.trim()
            ? `phone:${order.customer_phone.trim()}`
            : order.customer_name.trim().toLowerCase())
        .filter((key) => key !== "walk-in customer")
    );
    setCustomerCount(uniqueCustomers.size);

    const points = createSalesPoints(period, now);
    allOrders.forEach((order) => {
      if (order.payment_status !== "Paid" || order.status === "Cancelled") return;
      const index = salesPointIndex(period, new Date(order.created_at));
      if (points[index]) points[index].amount += Number(order.total_amount || 0);
    });
    setSales(points);
    setLoading(false);
  }, [period]);

  useEffect(() => {
    void (async () => {
      await loadAnalytics();
    })();
  }, [loadAnalytics]);

  const paidOrders = orders.filter((order) => order.payment_status === "Paid" && order.status !== "Cancelled");
  const revenue = paidOrders.reduce((sum, order) => sum + Number(order.total_amount || 0), 0);
  const averageOrder = paidOrders.length ? revenue / paidOrders.length : 0;
  const maxSales = Math.max(1, ...sales.map((point) => point.amount));
  const salesChartPoints = sales.map((point, index) => ({
    x: sales.length > 1 ? 24 + (index * 652) / (sales.length - 1) : 350,
    y: 180 - (point.amount / maxSales) * 145,
    ...point,
  }));
  const salesLine = salesChartPoints.map((point, index) => `${index === 0 ? "M" : "L"}${point.x},${point.y}`).join(" ");
  const salesArea = salesChartPoints.length
    ? `${salesLine} L${salesChartPoints[salesChartPoints.length - 1].x},192 L${salesChartPoints[0].x},192 Z`
    : "";
  const salesChartKey = `${period}-${sales.map((point) => `${point.label}:${point.amount}`).join("|")}`;
  const statusNames = ["Completed", "Pending", "Preparing", "Ready", "Cancelled"];
  const popularItems = items.reduce<Record<string, number>>((totals, item) => {
    totals[item.item_name] = (totals[item.item_name] || 0) + Number(item.quantity || 0);
    return totals;
  }, {});
  const topItems = Object.entries(popularItems)
    .map(([name, quantity]) => ({ name, quantity }))
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, 5);
  const maxItemQuantity = Math.max(1, ...topItems.map((item) => item.quantity));

  const stats = [
    { title: "Total Revenue", value: formatMoney(revenue), icon: faSackDollar, style: "from-[#f06292] to-[#9f1d48]" },
    { title: "Total Orders", value: String(orders.length), icon: faReceipt, style: "from-[#e57373] to-[#b71c3a]" },
    { title: "Average Paid Order", value: formatMoney(averageOrder), icon: faChartPie, style: "from-[#f48fb1] to-[#ad1457]" },
    { title: "Customers", value: String(customerCount), icon: faUsers, style: "from-[#ef9a9a] to-[#8e1438]" },
  ];

  return (
    <main className="min-h-screen bg-[#F7F3E8] p-4 text-[#28291F] sm:p-6 lg:p-8">
      <div className="mx-auto max-w-7xl">
        <PageHeading title="Analytics" subtitle="Performance based on saved restaurant orders." action={<select value={period} onChange={(event) => setPeriod(event.target.value as Period)} className="rounded-xl border border-[#414923] bg-[#FCFAF2] px-5 py-3 outline-none">
            <option>This Week</option><option>This Month</option><option>This Year</option>
          </select>} />

        {error && <p role="alert" className="mb-5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-800">Could not load analytics: {error}</p>}

        <div className="mb-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {stats.map((stat) => <div key={stat.title} className="ros-hover-shine group rounded-2xl bg-[#FCFAF2] p-4 transition hover:-translate-y-1 hover:shadow-lg sm:p-6"><div className="flex items-center justify-between gap-3"><p className="text-sm text-[#6A695A]">{stat.title}</p><span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${stat.style} text-[#FCFAF2] shadow-md`}><FontAwesomeIcon icon={stat.icon} aria-hidden="true" /></span></div><h2 className="mt-3 text-2xl font-bold tabular-nums"><AnimatedNumber value={stat.value} loading={loading} duration={450} /></h2><p className="mt-3 text-sm text-[#6A695A]">{period}</p></div>)}
        </div>

        <div className="mb-8 rounded-2xl bg-[#FCFAF2] p-4 sm:p-6">
          <h2 className="mb-2 text-xl font-bold">Sales Overview</h2>
          <p className="mb-8 text-sm text-[#6A695A]">Paid orders by {period === "This Year" ? "month" : "day"}; cancelled orders are excluded.</p>
          {loading ? <p className="py-16 text-center text-sm text-[#6A695A]">Loading sales…</p> : (
            <div className="rounded-2xl bg-gradient-to-b from-[#F4E7C7]/45 via-[#EEF0DF]/35 to-transparent px-1 pt-2">
              <svg key={salesChartKey} viewBox="0 0 700 205" preserveAspectRatio="none" role="img" aria-label={`Paid sales line chart for ${period.toLowerCase()}`} className="h-48 w-full sm:h-60">
                <defs>
                  <linearGradient id="analytics-sales-line" x1="0" x2="1" y1="0" y2="0"><stop offset="0%" stopColor="#e84c7a" /><stop offset="100%" stopColor="#9f1d48" /></linearGradient>
                  <linearGradient id="analytics-sales-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#e84c7a" stopOpacity=".30" /><stop offset="100%" stopColor="#e84c7a" stopOpacity=".01" /></linearGradient>
                </defs>
                {[42, 92, 142, 192].map((y) => <line key={y} x1="24" x2="676" y1={y} y2={y} stroke="#9f1d48" strokeOpacity=".12" strokeDasharray="4 6" />)}
                {salesArea && <path d={salesArea} fill="url(#analytics-sales-area)" className="ros-area-fade" />}
                {salesLine && <path d={salesLine} fill="none" stroke="url(#analytics-sales-line)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" pathLength="1" className="ros-chart-draw" />}
                {salesChartPoints.map((point, index) => <circle key={`${point.label}-${index}`} cx={point.x} cy={point.y} r="4.5" fill="#ffffff" stroke="#c82d62" strokeWidth="2.5" vectorEffect="non-scaling-stroke" className="ros-point-pop" style={{ animationDelay: `${0.5 + index * 0.04}s` }}><title>{`${point.label}: ${formatMoney(point.amount)}`}</title></circle>)}
              </svg>
              <div className="-mt-1 flex justify-between gap-1 px-1">
                {sales.map((point, index) => (period !== "This Month" || index % 5 === 0 || index === sales.length - 1) && <span key={`${point.label}-${index}`} className="min-w-0 flex-1 truncate text-center text-[10px] font-medium text-[#6E6B58]/75 sm:text-xs">{point.label}</span>)}
              </div>
            </div>
          )}
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <div className="rounded-2xl bg-[#FCFAF2] p-4 sm:p-6">
            <h2 className="mb-5 text-xl font-bold">Popular Items</h2>
            {loading ? <p className="text-sm text-[#6A695A]">Loading items…</p> : topItems.length === 0 ? <p className="text-sm text-[#6A695A]">No order items in this period.</p> : topItems.map((item) => (
              <div key={item.name} className="mb-5">
                <div className="mb-2 flex justify-between gap-3 text-sm"><span>{item.name}</span><span className="whitespace-nowrap text-[#6E6B58]">{item.quantity} sold</span></div>
                <div className="h-2 rounded-full bg-[#F7F3E8]"><div key={`${period}-${item.name}-${item.quantity}`} className="ros-bar-grow h-2 rounded-full bg-[#99A269]" style={{ width: `${(item.quantity / maxItemQuantity) * 100}%` }} /></div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl bg-[#FCFAF2] p-4 sm:p-6">
            <h2 className="mb-5 text-xl font-bold">Order Summary</h2>
            {loading ? <p className="text-sm text-[#6A695A]">Loading orders…</p> : statusNames.map((name) => (
              <div key={name} className="mb-5 flex items-center justify-between">
                <div className="flex items-center gap-3"><span className={`h-3 w-3 rounded-full ${statusColors[name]}`} /><span>{name}</span></div>
                <span className="font-semibold">{orders.filter((order) => order.status === name).length}</span>
              </div>
            ))}
          </div>
        </div>

        <p className="mt-6 text-xs text-[#6A695A]">Figures come from orders saved in the selected period. Revenue counts paid orders and excludes cancelled orders.</p>
      </div>
    </main>
  );
}
