import { createClient } from "@supabase/supabase-js";
import { createArchiveServiceClient, noStoreJson } from "@/lib/order-archive-server";

export async function GET(request: Request) {
  try {
    const token = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!token) return noStoreJson({ error: "Sign in to load order history." }, 401);
    if (!url || !key) return noStoreJson({ error: "Order history access is not configured." }, 503);
    const userClient = createClient(url, key, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser(token);
    if (userError || !userData.user) return noStoreJson({ error: "Your sign-in session expired." }, 401);
    const [{ data: staff, error: staffError }, { data: isSuperAdmin }] = await Promise.all([
      createArchiveServiceClient().from("staff_members")
        .select("role, restaurant_id, is_super_admin").eq("user_id", userData.user.id).maybeSingle(),
      userClient.rpc("current_staff_is_super_admin"),
    ]);
    if (staffError || !staff || (!staff.is_super_admin && !["admin", "owner"].includes(staff.role))) {
      return noStoreJson({ error: "A restaurant administrator role is required." }, 403);
    }
    const { data: currentRestaurant, error: contextError } = await userClient.rpc("current_restaurant_id");
    if (contextError) return noStoreJson({ error: contextError.message }, 403);
    const restaurantId = staff.is_super_admin && isSuperAdmin === true ? currentRestaurant : staff.restaurant_id;
    if (!restaurantId) return noStoreJson({ orders: [], items: [] });
    const params = new URL(request.url).searchParams;
    const from = params.get("from"); const to = params.get("to");
    const service = createArchiveServiceClient();
    let query = service.from("archived_orders")
      .select("order_id, order_date, status, order_snapshot, order_items_snapshot")
      .eq("restaurant_id", restaurantId).not("source_removed_at", "is", null).is("restored_at", null).order("order_date");
    if (from) query = query.gte("order_date", from);
    if (to) query = query.lt("order_date", to);
    const { data, error } = await query;
    if (error) return noStoreJson({ error: error.message }, 500);
    const archived = data || [];
    return noStoreJson({
      orders: archived.map((row) => row.order_snapshot),
      items: archived.flatMap((row) => row.order_items_snapshot),
    });
  } catch (error) {
    return noStoreJson({ error: error instanceof Error ? error.message : "Could not load archived order history." }, 500);
  }
}
