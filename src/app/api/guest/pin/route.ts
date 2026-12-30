import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { GUEST_TOKEN_PATTERN, readGuestVisitor } from "@/lib/guest-visitor";

// Returns the table PIN only to a device that already belongs to this visit.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const token = params.get("token") || "";
  const visit = params.get("visit") || "";
  const visitor = readGuestVisitor(request);
  const noStore = { "Cache-Control": "no-store" };
  if (!GUEST_TOKEN_PATTERN.test(token) || !GUEST_TOKEN_PATTERN.test(visit) || !visitor) {
    return NextResponse.json({ pin: null }, { headers: noStore });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return NextResponse.json({ pin: null }, { headers: noStore });

  const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await supabase.rpc("guest_table_pin_for_session", { p_qr_token: token, p_session_token: visit, p_visitor_token: visitor })
    .abortSignal(AbortSignal.timeout(15000));
  const pin = !error && typeof data?.[0]?.join_pin === "string" ? data[0].join_pin : null;
  return NextResponse.json({ pin }, { headers: noStore });
}
