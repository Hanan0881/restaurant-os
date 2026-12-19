import { createClient } from "@supabase/supabase-js";

export async function POST(request: Request) {
  try {
    const { token, sessionToken, items, latitude, longitude } = await request.json();
    if (typeof token !== "string" || typeof sessionToken !== "string" || !Array.isArray(items)) return Response.json({ error: "Check your table visit and order." }, { status: 400 });
    const hasLatitude = typeof latitude === "number" && Number.isFinite(latitude) && latitude >= -90 && latitude <= 90;
    const hasLongitude = typeof longitude === "number" && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
    if ((latitude !== null && !hasLatitude) || (longitude !== null && !hasLongitude) || hasLatitude !== hasLongitude) {
      return Response.json({ error: "Allow location access and try placing your order again." }, { status: 400 });
    }
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return Response.json({ error: "Ordering is not configured yet." }, { status: 503 });
    const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
    if (items.some((line: unknown) => !line || typeof line !== "object" ||
      ("guest_description" in line && (typeof line.guest_description !== "string" || line.guest_description.length > 250)))) {
      return Response.json({ error: "Descriptions must be text of at most 250 characters." }, { status: 400 });
    }
    const hasDescriptions = items.some((line: { guest_description?: string }) => Boolean(line.guest_description?.trim()));
    const { data, error } = await supabase.rpc(hasDescriptions ? "place_guest_qr_order_with_descriptions" : "place_guest_qr_order_for_session", {
      p_qr_token: token,
      p_session_token: sessionToken,
      p_items: items,
      p_latitude: latitude,
      p_longitude: longitude,
    });
    if (error) return Response.json({ error: error.message, code: /visit has ended/i.test(error.message) ? "VISIT_ENDED" : undefined }, { status: /visit has ended/i.test(error.message) ? 410 : 400 });
    return Response.json({ order: data?.[0] }, { status: 201 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not send your order." }, { status: 400 });
  }
}
