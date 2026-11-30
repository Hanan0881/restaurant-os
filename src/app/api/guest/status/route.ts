import { createClient } from "@supabase/supabase-js";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const token = params.get("token");
  const sessionToken = params.get("visit");
  const orderNumber = params.get("order");
  if (!token || !sessionToken || !orderNumber) return Response.json({ error: "Missing table visit or order." }, { status: 400 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return Response.json({ error: "Order tracking is not configured." }, { status: 503 });
  const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await supabase.rpc("guest_order_status_for_session", { p_qr_token: token, p_session_token: sessionToken, p_order_number: orderNumber });
  if (error) return Response.json({ error: error.message, code: /visit has ended/i.test(error.message) ? "VISIT_ENDED" : undefined }, { status: /visit has ended/i.test(error.message) ? 410 : 404 });
  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
}
