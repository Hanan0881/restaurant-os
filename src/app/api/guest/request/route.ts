import { createClient } from "@supabase/supabase-js";

export async function POST(request: Request) {
  try {
    const { token, sessionToken, requestType } = await request.json();
    if (typeof token !== "string" || typeof sessionToken !== "string" || typeof requestType !== "string") return Response.json({ error: "Invalid request." }, { status: 400 });
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return Response.json({ error: "Requests are not configured yet." }, { status: 503 });
    const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data, error } = await supabase.rpc("create_guest_request_for_session", { p_qr_token: token, p_session_token: sessionToken, p_request_type: requestType });
    if (error) return Response.json({ error: error.message, code: /visit has ended/i.test(error.message) ? "VISIT_ENDED" : undefined }, { status: /visit has ended/i.test(error.message) ? 410 : 400 });
    return Response.json({ id: data }, { status: 201 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not send your request." }, { status: 400 });
  }
}
