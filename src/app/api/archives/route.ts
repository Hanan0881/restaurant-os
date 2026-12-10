import { authorizeArchiveRequest, hasArchiveScope, noStoreJson } from "@/lib/order-archive-server";

export async function GET(request: Request) {
  try {
    const actor = await authorizeArchiveRequest(request);
    if (actor instanceof Response) return actor;
    const query = new URL(request.url).searchParams;
    const requestedRestaurant = query.get("restaurantId");
    if (requestedRestaurant && !actor.isSuperAdmin && requestedRestaurant !== actor.restaurantId) {
      return noStoreJson({ error: "You can only view your own restaurant archives." }, 403);
    }
    const restaurantId = actor.isSuperAdmin ? requestedRestaurant : actor.restaurantId;
    const search = query.get("q")?.trim();
    const from = query.get("from");
    const to = query.get("to");
    const year = Number(query.get("year") || 0);
    const month = Number(query.get("month") || 0);
    const dateStart = (value: string) => new Date(new Date(`${value}T00:00:00.000Z`).getTime() - 5 * 60 * 60 * 1000);
    let lowerBound = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? dateStart(from) : null;
    let upperBound: Date | null = null;
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
      upperBound = dateStart(to);
      upperBound.setUTCDate(upperBound.getUTCDate() + 1);
    }
    if (year >= 2000 && year <= 2200 && month >= 1 && month <= 12) {
      const monthStart = new Date(Date.UTC(year, month - 1, 1) - 5 * 60 * 60 * 1000);
      const monthEnd = new Date(Date.UTC(year, month, 1) - 5 * 60 * 60 * 1000);
      if (!lowerBound || monthStart > lowerBound) lowerBound = monthStart;
      if (!upperBound || monthEnd < upperBound) upperBound = monthEnd;
    } else if (year >= 2000 && year <= 2200) {
      const yearStart = new Date(Date.UTC(year, 0, 1) - 5 * 60 * 60 * 1000);
      const yearEnd = new Date(Date.UTC(year + 1, 0, 1) - 5 * 60 * 60 * 1000);
      if (!lowerBound || yearStart > lowerBound) lowerBound = yearStart;
      if (!upperBound || yearEnd < upperBound) upperBound = yearEnd;
    }
    const offset = Math.max(0, Math.min(1000000, Number(query.get("offset") || 0)));
    const limit = Math.max(1, Math.min(100, Number(query.get("limit") || 50)));
    let ordersQuery = actor.service.from("archived_orders")
      .select("archive_id, restaurant_id, order_id, order_number, order_date, status, total_amount, order_snapshot, order_items_snapshot, archived_at, restored_at, restored_by", { count: "exact" })
      .not("source_removed_at", "is", null).order("order_date", { ascending: false }).range(offset, offset + limit - 1);
    let runsQuery = actor.service.from("order_archive_runs").select("*").order("period_start", { ascending: false }).limit(1000);
    let eventsQuery = actor.service.from("order_archive_events").select("id, archive_id, restaurant_id, actor_user_id, action, details, created_at").order("created_at", { ascending: false }).limit(100);
    if (restaurantId) {
      ordersQuery = ordersQuery.eq("restaurant_id", restaurantId);
      runsQuery = runsQuery.eq("restaurant_id", restaurantId);
      eventsQuery = eventsQuery.eq("restaurant_id", restaurantId);
    }
    if (search) ordersQuery = ordersQuery.ilike("order_number", `%${search.replace(/[%_,]/g, "\\$&")}%`);
    if (lowerBound) ordersQuery = ordersQuery.gte("order_date", lowerBound.toISOString());
    if (upperBound) ordersQuery = ordersQuery.lt("order_date", upperBound.toISOString());
    if (year >= 2000 && year <= 2200) {
      const periodStart = `${year}-${String(month >= 1 && month <= 12 ? month : 1).padStart(2, "0")}-01`;
      const nextPeriod = month >= 1 && month <= 12
        ? new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10)
        : `${year + 1}-01-01`;
      runsQuery = runsQuery.gte("period_start", periodStart).lt("period_start", nextPeriod);
    }
    const [{ data: orders, count, error: ordersError }, { data: runs, error: runsError }, { data: events, error: eventsError }] = await Promise.all([
      ordersQuery, runsQuery, eventsQuery,
    ]);
    if (ordersError || runsError || eventsError) {
      return noStoreJson({ error: ordersError?.message || runsError?.message || eventsError?.message || "Could not load archive records." }, 500);
    }
    let restaurants: { id: string; name: string }[] = [];
    if (actor.isSuperAdmin) {
      const { data, error } = await actor.service.from("restaurants").select("id, name").order("name");
      if (error) return noStoreJson({ error: error.message }, 500);
      restaurants = data || [];
    }
    const actorIds = [...new Set([
      ...(orders || []).map((order) => order.restored_by).filter(Boolean),
      ...(events || []).map((event) => event.actor_user_id).filter(Boolean),
    ].map(String))];
    const { data: staffRows, error: staffError } = actorIds.length
      ? await actor.service.from("staff_members").select("user_id, display_name, email").in("user_id", actorIds)
      : { data: [], error: null };
    if (staffError) return noStoreJson({ error: staffError.message }, 500);
    const actorNames = new Map((staffRows || []).map((staff) => [staff.user_id, staff.display_name || staff.email || "Restaurant user"]));
    return noStoreJson({
      orders: (orders || []).map((order) => ({ ...order, restored_by_name: order.restored_by ? actorNames.get(order.restored_by) || "Former staff account" : null })),
      orderCount: count || 0,
      runs: runs || [],
      events: (events || []).map((event) => ({ ...event, actor_name: event.actor_user_id ? actorNames.get(event.actor_user_id) || "Former staff account" : "Scheduled archive worker" })),
      restaurants,
    });
  } catch (error) {
    return noStoreJson({ error: error instanceof Error ? error.message : "Could not load archived orders." }, 500);
  }
}
