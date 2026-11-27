
"use client";

import { useState } from "react";
import Link from "next/link";

type Order = {
  id: string;
  customer: string;
  items: string;
  total: number;
  time: string;
  status: "Pending" | "Preparing" | "Ready" | "Completed";
  type: "Dine In" | "Takeaway" | "Delivery";
};

const initialOrders: Order[] = [
  { id: "#ORD-1001", customer: "Ahmed Khan", items: "2x Zinger Burger, 1x Fries", total: 1250, time: "08:30 AM", status: "Pending", type: "Dine In" },
  { id: "#ORD-1002", customer: "Ali Hassan", items: "1x Pizza, 2x Drinks", total: 1850, time: "08:35 AM", status: "Preparing", type: "Takeaway" },
  { id: "#ORD-1003", customer: "Sara Ahmed", items: "2x Chicken Burger", total: 1100, time: "08:42 AM", status: "Ready", type: "Delivery" },
  { id: "#ORD-1004", customer: "Usman Ali", items: "1x Pasta, 1x Juice", total: 950, time: "08:50 AM", status: "Completed", type: "Dine In" },
  { id: "#ORD-1005", customer: "Fatima Noor", items: "3x Fries, 2x Drinks", total: 750, time: "09:00 AM", status: "Pending", type: "Takeaway" },
];

const statuses = ["All", "Pending", "Preparing", "Ready", "Completed"];

export default function OrdersPage() {
  const [orders, setOrders] = useState(initialOrders);
  const [filter, setFilter] = useState("All");
  const [search, setSearch] = useState("");

  const filteredOrders = orders.filter((order) => {
    const matchesFilter = filter === "All" || order.status === filter;
    const matchesSearch =
      order.id.toLowerCase().includes(search.toLowerCase()) ||
      order.customer.toLowerCase().includes(search.toLowerCase());

    return matchesFilter && matchesSearch;
  });

  function updateStatus(id: string, status: Order["status"]) {
    setOrders((current) =>
      current.map((order) =>
        order.id === id ? { ...order, status } : order
      )
    );
  }

  const count = (status: string) =>
    status === "All"
      ? orders.length
      : orders.filter((order) => order.status === status).length;

  const statusColors: Record<string, string> = {
    Pending: "bg-yellow-500/15 text-yellow-300",
    Preparing: "bg-blue-500/15 text-blue-300",
    Ready: "bg-purple-500/15 text-purple-300",
    Completed: "bg-green-500/15 text-green-300",
  };

  return (
    <main className="min-h-screen bg-[#F7F3E8] p-5 text-[#28291F] md:p-8">
      <div className="mx-auto max-w-7xl">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#596333]/30 bg-[#FCFAF2] text-[#6E6B58] hover:bg-[#596333]"
            >
              ←
            </Link>

            <div>
              <h1 className="text-3xl font-bold">Orders Management</h1>
              <p className="mt-2 text-sm text-[#6A695A]">
                Manage and track your restaurant orders.
              </p>
            </div>
          </div>
        </div>

        <div className="mb-7 grid grid-cols-2 gap-4 md:grid-cols-4">
          {statuses.slice(1).map((status) => (
            <div key={status} className="rounded-2xl border border-white/10 bg-[#FCFAF2] p-5">
              <p className="text-sm text-[#6A695A]">{status}</p>
              <p className="mt-2 text-3xl font-bold">{count(status)}</p>
            </div>
          ))}
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#FCFAF2] p-5 md:p-6">
          <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <h2 className="text-xl font-bold">All Orders</h2>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order or customer..."
              className="w-full rounded-xl border border-white/10 bg-[#F7F3E8] px-4 py-3 text-sm outline-none focus:border-[#99A269] md:max-w-xs"
            />
          </div>

          <div className="mb-6 flex flex-wrap gap-2">
            {statuses.map((status) => (
              <button
                key={status}
                onClick={() => setFilter(status)}
                className={`rounded-xl px-4 py-2 text-sm font-medium transition ${
                  filter === status
                    ? "bg-[#99A269] text-white"
                    : "bg-[#F7F3E8] text-[#6A695A] hover:bg-[#E5DFC9]"
                }`}
              >
                {status} ({count(status)})
              </button>
            ))}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[750px] text-left text-sm">
              <thead>
                <tr className="border-b border-white/10 text-[#6A695A]">
                  <th className="p-4">Order ID</th>
                  <th className="p-4">Customer</th>
                  <th className="p-4">Items</th>
                  <th className="p-4">Total</th>
                  <th className="p-4">Type</th>
                  <th className="p-4">Status</th>
                  <th className="p-4">Update</th>
                </tr>
              </thead>

              <tbody>
                {filteredOrders.map((order) => (
                  <tr key={order.id} className="border-b border-white/5 hover:bg-white/[0.03]">
                    <td className="p-4 font-semibold">{order.id}</td>
                    <td className="p-4">{order.customer}</td>
                    <td className="max-w-48 p-4 text-[#6A695A]">{order.items}</td>
                    <td className="p-4 font-semibold">Rs. {order.total.toLocaleString()}</td>
                    <td className="p-4">{order.type}</td>
                    <td className="p-4">
                      <span className={`rounded-full px-3 py-1 text-xs font-semibold ${statusColors[order.status]}`}>
                        {order.status}
                      </span>
                    </td>
                    <td className="p-4">
                      <select
                        value={order.status}
                        onChange={(e) => updateStatus(order.id, e.target.value as Order["status"])}
                        className="rounded-lg border border-white/10 bg-[#F7F3E8] px-2 py-2 text-xs outline-none"
                      >
                        {statuses.slice(1).map((status) => (
                          <option key={status} value={status}>{status}</option>
                        ))}
                      </select>
                    </td>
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
        </div>
      </div>
    </main>
  );
}
