"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import PageHeading from "@/components/page-heading";
import { RESTAURANT_WORKSPACE_CHANGED_EVENT } from "@/components/restaurant-branding-context";
import { createClient } from "@/lib/supabase-browser";
import RestaurantThemeStudio from "@/components/restaurant-theme-studio";
import { useRestaurantTheme } from "@/components/restaurant-theme-context";

type Restaurant = {
  id: string;
  name: string;
  slug: string;
  is_active: boolean;
  created_at: string;
  owner: { email: string; display_name: string | null } | null;
};

const supabase = createClient();

export default function SuperAdminRestaurants() {
  const router = useRouter();
  const { scope } = useRestaurantTheme();
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [workspaceActionLoading, setWorkspaceActionLoading] = useState(false);
  const [openingRestaurantId, setOpeningRestaurantId] = useState<string | null>(null);

  const loadRestaurants = useCallback(async () => {
    setLoading(true);
    setError("");
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionData.session) {
      setError("Your sign-in session expired. Sign in again as the Super Admin.");
      setLoading(false);
      return;
    }
    const { data: workspaceId } = await supabase.rpc("current_restaurant_id");
    setActiveWorkspaceId(typeof workspaceId === "string" ? workspaceId : null);
    const response = await fetch("/api/super-admin/restaurants", {
      headers: { Authorization: `Bearer ${sessionData.session.access_token}` },
      cache: "no-store",
    });
    const result = await response.json();
    if (!response.ok) setError(result.error || "Could not load restaurants.");
    else setRestaurants(result.restaurants || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadRestaurants(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadRestaurants]);

  async function createRestaurant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionData.session) {
      setError("Your sign-in session expired. Sign in again and retry.");
      setSaving(false);
      return;
    }
    const response = await fetch("/api/super-admin/restaurants", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionData.session.access_token}` },
      body: JSON.stringify({ name, slug, ownerName, ownerEmail, ownerPassword }),
    });
    const result = await response.json();
    setSaving(false);
    if (!response.ok) {
      setError(result.error || "Could not create restaurant.");
      return;
    }
    setRestaurants((current) => [result.restaurant, ...current]);
    setName(""); setSlug(""); setOwnerName(""); setOwnerEmail(""); setOwnerPassword("");
    setNotice(result.auditWarning
      ? "Restaurant and owner login created, but completion could not be recorded in the platform audit log."
      : "Restaurant and owner login created. The owner will be prompted to change the temporary password at first sign-in.");
  }

  async function setRestaurantActive(restaurant: Restaurant) {
    setError("");
    setNotice("");
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionData.session) {
      setError("Your sign-in session expired. Sign in again and retry.");
      return;
    }
    const response = await fetch("/api/super-admin/restaurants", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionData.session.access_token}` },
      body: JSON.stringify({ id: restaurant.id, is_active: !restaurant.is_active }),
    });
    const result = await response.json();
    if (!response.ok) setError(result.error || "Could not update this restaurant.");
    else {
      setRestaurants((current) => current.map((row) => row.id === restaurant.id ? { ...row, ...result.restaurant } : row));
      if (result.auditWarning) setNotice("Restaurant status changed, but the audit log could not record completion.");
    }
  }

  async function openWorkspace(restaurant: Restaurant) {
    setError("");
    setNotice("");
    setOpeningRestaurantId(restaurant.id);
    const { data, error: switchError } = await supabase.rpc("platform_switch_workspace", { p_restaurant_id: restaurant.id });
    if (switchError || data !== restaurant.id) {
      setError(switchError?.message || "Could not open this restaurant workspace.");
      setOpeningRestaurantId(null);
      return;
    }
    window.dispatchEvent(new Event(RESTAURANT_WORKSPACE_CHANGED_EVENT));
    router.push("/");
    router.refresh();
  }

  async function closeWorkspace() {
    setWorkspaceActionLoading(true);
    setError("");
    setNotice("");
    const { error: clearError } = await supabase.rpc("platform_clear_workspace");
    setWorkspaceActionLoading(false);
    if (clearError) {
      setError(clearError.message || "Could not close the selected workspace.");
      return;
    }
    window.dispatchEvent(new Event(RESTAURANT_WORKSPACE_CHANGED_EVENT));
    setActiveWorkspaceId(null);
    setNotice("Workspace access closed. Restaurant data is no longer selected for this sign-in session.");
  }

  return (
    <main className="min-h-screen px-4 py-5 text-[#240c16] sm:px-7 lg:px-10">
      <PageHeading title="Super Admin" subtitle="Create and manage independent restaurant workspaces." />

      {scope?.kind === "platform" && <div className="mt-5"><RestaurantThemeStudio /></div>}

      {error && <p role="alert" className="mt-5 rounded-2xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800">{error}</p>}
      {notice && <p role="status" className="mt-5 rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">{notice}</p>}

      {activeWorkspaceId && <section className="mt-5 flex flex-col gap-3 rounded-2xl border border-[#9f1d48]/20 bg-white/45 p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm font-medium">A restaurant workspace is selected for this sign-in session.</p>
        <button type="button" onClick={() => void closeWorkspace()} disabled={workspaceActionLoading} className="rounded-xl border border-[#9f1d48]/25 bg-white/70 px-4 py-2 text-sm font-semibold text-[#7d1739] disabled:opacity-60">
          {workspaceActionLoading ? "Closing…" : "Close workspace access"}
        </button>
      </section>}

      <section className="mt-6 grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,0.8fr)]">
        <div className="ros-glass-card rounded-3xl p-5 sm:p-7">
          <h2 className="text-lg font-bold">Restaurants</h2>
          <p className="mt-1 text-sm text-[#240c16]/65">Each workspace has separate staff, menu, orders, tables, settings, and inventory.</p>
          {loading ? <p className="mt-5 text-sm">Loading restaurants…</p> : restaurants.length === 0 ? <p className="mt-5 rounded-xl bg-white/45 p-4 text-sm">No restaurant workspaces found.</p> : (
            <ul className="mt-5 space-y-3">
              {restaurants.map((restaurant) => (
                <li key={restaurant.id} className="flex flex-col gap-4 rounded-2xl border border-white/70 bg-white/45 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="truncate font-bold">{restaurant.name}</h3>
                    <p className="mt-0.5 text-xs text-[#240c16]/60">/{restaurant.slug}</p>
                    <p className="mt-2 text-sm">{restaurant.owner?.display_name || "Restaurant Owner"} · {restaurant.owner?.email || "No owner login"}</p>
                    <p className={`mt-1 text-xs font-semibold ${restaurant.is_active ? "text-emerald-800" : "text-rose-800"}`}>{restaurant.is_active ? "Active" : "Paused"}</p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button type="button" onClick={() => void openWorkspace(restaurant)} disabled={openingRestaurantId !== null} className="rounded-xl bg-gradient-to-r from-[#e84c7a] to-[#9f1d48] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">
                      {openingRestaurantId === restaurant.id ? "Opening…" : restaurant.is_active ? "Open workspace" : "Open paused workspace"}
                    </button>
                    <button type="button" onClick={() => void setRestaurantActive(restaurant)} className="rounded-xl border border-[#9f1d48]/25 bg-white/70 px-4 py-2.5 text-sm font-semibold text-[#7d1739] hover:bg-white">
                      {restaurant.is_active ? "Pause restaurant" : "Reactivate"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <form onSubmit={createRestaurant} className="ros-glass-card h-fit rounded-3xl p-5 sm:p-7">
          <h2 className="text-lg font-bold">Add restaurant</h2>
          <p className="mt-1 text-sm text-[#240c16]/65">A separate owner account is created and must change its temporary password at first sign-in.</p>
          <div className="mt-5 space-y-3">
            <label className="block text-sm font-semibold">Restaurant name<input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} className="mt-1.5 w-full rounded-xl border border-[#9f1d48]/20 bg-white/75 px-3 py-2.5 font-normal outline-none focus:border-[#9f1d48]" /></label>
            <label className="block text-sm font-semibold">URL slug <span className="font-normal text-[#240c16]/55">(optional)</span><input value={slug} onChange={(event) => setSlug(event.target.value.toLowerCase())} placeholder="generated-from-name" pattern="[a-z0-9]+(-[a-z0-9]+)*" className="mt-1.5 w-full rounded-xl border border-[#9f1d48]/20 bg-white/75 px-3 py-2.5 font-normal outline-none focus:border-[#9f1d48]" /></label>
            <div className="border-t border-[#9f1d48]/15 pt-4"><p className="text-sm font-bold">Restaurant owner login</p></div>
            <label className="block text-sm font-semibold">Owner name<input value={ownerName} onChange={(event) => setOwnerName(event.target.value)} className="mt-1.5 w-full rounded-xl border border-[#9f1d48]/20 bg-white/75 px-3 py-2.5 font-normal outline-none focus:border-[#9f1d48]" /></label>
            <label className="block text-sm font-semibold">Owner email<input required type="email" value={ownerEmail} onChange={(event) => setOwnerEmail(event.target.value)} className="mt-1.5 w-full rounded-xl border border-[#9f1d48]/20 bg-white/75 px-3 py-2.5 font-normal outline-none focus:border-[#9f1d48]" /></label>
            <label className="block text-sm font-semibold">Temporary password<input required type="password" minLength={10} value={ownerPassword} onChange={(event) => setOwnerPassword(event.target.value)} autoComplete="new-password" className="mt-1.5 w-full rounded-xl border border-[#9f1d48]/20 bg-white/75 px-3 py-2.5 font-normal outline-none focus:border-[#9f1d48]" /><span className="mt-1 block text-xs font-normal text-[#240c16]/55">At least 10 characters. The owner will be asked to replace it.</span></label>
          </div>
          <button disabled={saving} className="mt-5 w-full rounded-xl bg-gradient-to-r from-[#e84c7a] to-[#9f1d48] px-4 py-3 text-sm font-bold text-white disabled:opacity-60">{saving ? "Creating…" : "Create restaurant"}</button>
        </form>
      </section>
    </main>
  );
}
