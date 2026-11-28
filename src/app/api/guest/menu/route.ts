import { createClient } from "@supabase/supabase-js";

function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Server Supabase access is not configured.");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  if (!token || !/^[0-9a-f-]{36}$/i.test(token)) return Response.json({ error: "Invalid table link." }, { status: 400 });
  try {
    const supabase = serviceClient();
    const [{ data, error }, { data: settings, error: settingsError }] = await Promise.all([
      supabase.rpc("guest_menu_for_qr", { p_qr_token: token }),
      supabase.from("restaurant_settings").select("latitude, longitude").eq("id", 1).maybeSingle(),
    ]);
    if (error) return Response.json({ error: error.message }, { status: 404 });
    // Keep the public menu available even if the settings read is temporarily
    // unavailable. In that case, require coordinates; the order RPC remains
    // the authoritative geofence check before any order can be created.
    const locationRequired = settingsError || (settings?.latitude != null && settings?.longitude != null);
    return Response.json({ ...data, location_required: Boolean(locationRequired) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not load the menu." }, { status: 503 });
  }
}
