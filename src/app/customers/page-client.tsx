
"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "../../lib/supabase-browser";
import PageHeading from "../../components/page-heading";
import AnimatedNumber from "@/components/animated-number";

const supabase = createClient();

type Customer = {
  id: number;
  full_name: string;
  phone: string | null;
  email: string | null;
  total_orders: number;
  total_spent: number;
};

export default function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState(""); const [visibleCount, setVisibleCount] = useState(20);

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    setError("");
    const { data, error: loadError } = await supabase
      .from("customers")
      .select("id, full_name, phone, email, total_orders, total_spent")
      .order("full_name");
    if (loadError) setError(loadError.message);
    else setCustomers((data || []) as Customer[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void (async () => {
      await loadCustomers();
    })();
  }, [loadCustomers]);

  const filtered = customers.filter((customer) =>
    `${customer.full_name} ${customer.phone || ""} ${customer.email || ""}`
      .toLowerCase()
      .includes(search.toLowerCase())
  );

  async function addCustomer() {
    if (!name.trim()) {
      setError("Please enter the customer's name.");
      return;
    }
    setSaving(true);
    setError("");
    const { error: saveError } = await supabase.from("customers").insert({
      full_name: name.trim(),
      phone: phone.trim() || null,
      email: email.trim() || null,
    });
    if (saveError) {
      setError(saveError.message);
      setSaving(false);
      return;
    }

    setName("");
    setPhone("");
    setEmail("");
    setShowForm(false);
    setSaving(false);
    await loadCustomers();
  }

  async function deleteCustomer(id: number) {
    setError("");
    const { error: deleteError } = await supabase.from("customers").delete().eq("id", id);
    if (deleteError) setError(deleteError.message);
    else await loadCustomers();
  }

  return (
    <main className="min-h-screen bg-[#F7F3E8] p-4 text-[#28291F] sm:p-6 lg:p-8">
      <div className="w-full">

        <PageHeading title="Customers" subtitle="Manage your restaurant customers." action={<button
            onClick={() => setShowForm(!showForm)}
            className="rounded-xl bg-[#596333] px-5 py-3 font-semibold hover:bg-[#748044]"
          >
            + Add Customer
          </button>} />

        {error && <p role="alert" className="mb-5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-800">{error}</p>}

        <div className="mb-6 grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
          <div className="ros-hover-shine group rounded-2xl bg-[#FCFAF2] p-5 transition duration-300 hover:-translate-y-1 hover:shadow-lg">
            <p className="text-sm text-[#6A695A]">Total Customers</p>
            <h2 className="mt-2 text-3xl font-bold tabular-nums"><AnimatedNumber value={customers.length} loading={loading} duration={400} /></h2>
          </div>

          <div className="ros-hover-shine group rounded-2xl bg-[#FCFAF2] p-5 transition duration-300 hover:-translate-y-1 hover:shadow-lg">
            <p className="text-sm text-[#6A695A]">Total Visits</p>
            <h2 className="mt-2 text-3xl font-bold">
              <AnimatedNumber value={customers.reduce((sum, c) => sum + Number(c.total_orders || 0), 0)} loading={loading} duration={400} />
            </h2>
          </div>

          <div className="ros-hover-shine group rounded-2xl bg-[#FCFAF2] p-5 transition duration-300 hover:-translate-y-1 hover:shadow-lg">
            <p className="text-sm text-[#6A695A]">Total Spending</p>
            <h2 className="mt-2 text-3xl font-bold">
              <AnimatedNumber value={`Rs. ${Math.round(customers.reduce((sum, c) => sum + Number(c.total_spent || 0), 0))}`} loading={loading} duration={450} />
            </h2>
          </div>
        </div>

        {showForm && (
          <div className="mb-6 rounded-2xl bg-[#FCFAF2] p-4 sm:p-6">
            <h2 className="mb-4 text-xl font-bold">Add New Customer</h2>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Customer name"
                className="rounded-lg border border-[#414923] bg-[#F7F3E8] p-3 outline-none"
              />

              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Phone number"
                className="rounded-lg border border-[#414923] bg-[#F7F3E8] p-3 outline-none"
              />

              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                className="rounded-lg border border-[#414923] bg-[#F7F3E8] p-3 outline-none"
              />
            </div>

            <div className="mt-4 flex gap-3">
              <button
                onClick={() => void addCustomer()}
                disabled={saving}
                className="rounded-lg bg-[#596333] px-5 py-2 font-semibold"
              >
                {saving ? "Saving…" : "Save Customer"}
              </button>

              <button
                onClick={() => setShowForm(false)}
                className="rounded-lg bg-[#E7E1D0] px-5 py-2"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        <div className="mb-5">
          <input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setVisibleCount(20); }}
            placeholder="Search customers by name, phone or email..."
            className="w-full rounded-xl border border-[#414923] bg-[#FCFAF2] p-4 outline-none"
          />
        </div>

        <div className="overflow-x-auto rounded-2xl bg-[#FCFAF2]">
          <table className="w-full min-w-[700px] text-left">
            <thead className="border-b border-[#414923] text-sm text-[#6E6B58]">
              <tr>
                <th className="p-5">Customer</th>
                <th className="p-5">Phone</th>
                <th className="p-5">Visits</th>
                <th className="p-5">Total Spent</th>
                <th className="p-5">Action</th>
              </tr>
            </thead>

            <tbody>
              {filtered.slice(0, visibleCount).map((customer) => (
                <tr key={customer.id} className="ros-hover-shine-row border-b border-[#414923]/50 transition-colors hover:bg-white/45">
                  <td className="p-5">
                    <p className="font-semibold">{customer.full_name}</p>
                    <p className="text-xs text-[#6A695A]">{customer.email || "—"}</p>
                  </td>

                  <td className="p-5">{customer.phone || "—"}</td>
                  <td className="p-5">{customer.total_orders}</td>
                  <td className="p-5">
                    Rs. {Number(customer.total_spent || 0).toLocaleString()}
                  </td>

                  <td className="p-5">
                    <button
                      onClick={() => deleteCustomer(customer.id)}
                      className="text-red-300 hover:text-red-800"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}

              {!loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-[#6A695A]">
                    No customers found.
                  </td>
                </tr>
              )}
              {loading && <tr><td colSpan={5} className="p-8 text-center text-[#6A695A]">Loading customers…</td></tr>}
            </tbody></table></div>{filtered.length > visibleCount && (<div className="mt-4 text-center"><button type="button" onClick={() => setVisibleCount((count) => count + 20)} className="rounded-xl border border-[#414923] px-5 py-2.5 text-sm font-semibold hover:bg-[#E7E1D0]">See more ({filtered.length - visibleCount} remaining)</button></div>)}
      </div>
    </main>
  );
}
