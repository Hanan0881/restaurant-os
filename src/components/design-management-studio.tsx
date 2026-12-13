"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import PageHeading from "@/components/page-heading";

type StudioKind = "website-theme" | "guest-menu";
type Restaurant = { id: string; name: string; slug: string };
type AssignmentPayload = {
  restaurants: Restaurant[];
  selectedRestaurant?: Restaurant;
  assignments?: {
    dashboardTheme: { id: string; name: string } | null;
    guestTheme: { id: string; name: string } | null;
    guestLayout: { id: string; name: string } | null;
  };
};

const studioCopy: Record<StudioKind, { title: string; description: string; assignmentLabel: string; assignmentDescription: string }> = {
  "website-theme": {
    title: "Website Theme Studio",
    description: "Review the internal Restaurant OS dashboard theme assigned to a restaurant.",
    assignmentLabel: "Dashboard theme assignment",
    assignmentDescription: "This assignment controls the restaurant’s staff dashboard appearance and is independent of the public Guest Menu theme.",
  },
  "guest-menu": {
    title: "Guest Menu Design Studio",
    description: "Review the public QR Guest Menu theme and layout assigned to a restaurant.",
    assignmentLabel: "Guest Menu assignments",
    assignmentDescription: "Guest Menu theme and layout are independent of the internal dashboard theme. Existing ordering and checkout remain shared.",
  },
};

export default function DesignManagementStudio({ kind }: { kind: StudioKind }) {
  const supabase = useMemo(() => createClient(), []);
  const copy = studioCopy[kind];
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [restaurantId, setRestaurantId] = useState("");
  const [assignment, setAssignment] = useState<AssignmentPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (selectedId?: string) => {
    setLoading(true);
    setError("");
    setAssignment(null);
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (sessionError || !accessToken) throw new Error("Sign in with the Super Admin account to continue.");
      const query = selectedId ? `?restaurantId=${encodeURIComponent(selectedId)}` : "";
      const response = await fetch(`/api/super-admin/design-management${query}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });
      const payload = await response.json() as AssignmentPayload & { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not load design assignments.");
      setRestaurants(payload.restaurants || []);
      if (selectedId) setAssignment(payload);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load design management data.");
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => active ? load() : undefined);
    return () => { active = false; };
  }, [load]);

  function selectRestaurant(value: string) {
    setRestaurantId(value);
    if (value) void load(value);
    else setAssignment(null);
  }

  const assignments = assignment?.assignments;
  return (
    <main className="min-h-screen px-4 py-6 text-[var(--foreground)] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-4xl">
        <PageHeading title={copy.title} subtitle={copy.description} />
        <section className="ros-glass-card mt-5 rounded-2xl border border-[var(--theme-border)] p-5 sm:p-7">
          <label className="block text-sm font-semibold text-[var(--foreground)]" htmlFor={`${kind}-restaurant`}>Select a restaurant</label>
          <select id={`${kind}-restaurant`} value={restaurantId} onChange={(event) => selectRestaurant(event.target.value)} disabled={loading && restaurants.length === 0}
            className="mt-2 min-h-11 w-full rounded-xl border border-[var(--theme-border)] bg-[var(--theme-input-surface)] px-3 text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--theme-focus)] sm:max-w-xl">
            <option value="">Choose an active restaurant…</option>
            {restaurants.map((restaurant) => <option key={restaurant.id} value={restaurant.id}>{restaurant.name}</option>)}
          </select>
          {loading && <p role="status" className="mt-4 text-sm text-[var(--muted)]">Loading restaurant assignments…</p>}
          {error && <p role="alert" className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-[var(--foreground)]">{error}</p>}
          {!loading && restaurants.length === 0 && !error && <p className="mt-4 text-sm text-[var(--muted)]">No active restaurants are available.</p>}
        </section>

        <section className="ros-glass-card mt-4 rounded-2xl border border-[var(--theme-border)] p-5 sm:p-7" aria-live="polite">
          <h2 className="text-lg font-bold text-[var(--foreground)]">{copy.assignmentLabel}</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">{copy.assignmentDescription}</p>
          {!restaurantId && <p className="mt-5 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-nested-surface)] p-4 text-sm text-[var(--muted)]">Select a restaurant to view its current assignment.</p>}
          {restaurantId && !loading && assignment && <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <AssignmentCard label="Restaurant" value={assignment.selectedRestaurant?.name || "Selected restaurant"} />
            {kind === "website-theme" ? <AssignmentCard label="Dashboard theme" value={assignments?.dashboardTheme?.name || "Not assigned"} /> : <>
              <AssignmentCard label="Guest Menu theme" value={assignments?.guestTheme?.name || "Not assigned"} />
              <AssignmentCard label="Guest Menu layout" value={assignments?.guestLayout?.name || "Not assigned"} />
            </>}
          </div>}
          <p className="mt-5 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-nested-surface)] p-4 text-sm text-[var(--muted)]">The customization and assignment controls are planned for a later phase. This foundation is read-only.</p>
        </section>
      </div>
    </main>
  );
}

function AssignmentCard({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-card-surface)] p-4">
    <p className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">{label}</p>
    <p className="mt-1 break-words text-base font-bold text-[var(--foreground)]">{value}</p>
  </div>;
}
