import { createClient } from "@supabase/supabase-js";

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  if (!token) return Response.json({ error: "Missing table QR code." }, { status: 400 });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return Response.json({ error: "Order tracking is not configured." }, { status: 503 });

  const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await supabase.rpc("guest_active_table_order", { p_qr_token: token });
  if (error) return Response.json({ error: error.message }, { status: 404 });
  return Response.json({ order: data || null }, { headers: { "Cache-Control": "no-store" } });
}
