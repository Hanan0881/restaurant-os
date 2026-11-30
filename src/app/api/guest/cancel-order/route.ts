import { createClient } from "@supabase/supabase-js";

export async function POST(request: Request) {
  try {
    const { token, sessionToken, orderNumber } = await request.json();
    if (typeof token !== "string" || typeof sessionToken !== "string" || typeof orderNumber !== "string") {
      return Response.json({ error: "Check the table visit and order." }, { status: 400 });
    }
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return Response.json({ error: "Order cancellation is not configured." }, { status: 503 });
    const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data, error } = await supabase.rpc("cancel_guest_order_for_session", {
      p_qr_token: token,
      p_session_token: sessionToken,
      p_order_number: orderNumber,
    });
    if (error) return Response.json({ error: error.message, code: /visit has ended/i.test(error.message) ? "VISIT_ENDED" : undefined }, { status: /visit has ended/i.test(error.message) ? 410 : 409 });
    return Response.json({ cancelled: data === true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not cancel this order." }, { status: 400 });
  }
}
