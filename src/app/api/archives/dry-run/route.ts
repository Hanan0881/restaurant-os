import { getDryRunReport } from "@/lib/order-archive-worker";
import { authorizeArchiveRequest, noStoreJson } from "@/lib/order-archive-server";

export async function GET(request: Request) {
  try {
    const actor = await authorizeArchiveRequest(request);
    if (actor instanceof Response) return actor;
    const params = new URL(request.url).searchParams;
    const requestedRestaurant = params.get("restaurantId");
    if (requestedRestaurant && !actor.isSuperAdmin && requestedRestaurant !== actor.restaurantId) {
      return noStoreJson({ error: "You can only dry-run your own restaurant." }, 403);
    }
    const offset = Math.max(0, Math.min(1000000, Number(params.get("offset") || 0)));
    const report = await getDryRunReport(actor.isSuperAdmin ? requestedRestaurant : actor.restaurantId, offset, 500);
    const restaurantIds = [...new Set(report.rows.map((row) => String(row.restaurant_id)))];
    const { data: restaurants, error } = actor.isSuperAdmin && restaurantIds.length
      ? await actor.service.from("restaurants").select("id, name").in("id", restaurantIds)
      : { data: [], error: null };
    if (error) return noStoreJson({ error: error.message }, 500);
    const names = new Map((restaurants || []).map((restaurant) => [restaurant.id, restaurant.name]));
    return noStoreJson({ ...report, rows: report.rows.map((row) => ({ ...row, restaurant_name: names.get(row.restaurant_id) || null })) });
  } catch (error) {
    return noStoreJson({ error: error instanceof Error ? error.message : "Could not create dry-run report." }, 500);
  }
}
