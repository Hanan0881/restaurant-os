import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { attachGuestVisitorCookie, ensureGuestVisitor } from "@/lib/guest-visitor";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  const preview = url.searchParams.get("preview") === "1";
  if (!token || !/^[0-9a-f-]{36}$/i.test(token)) {
    return NextResponse.redirect(new URL("/", request.url), 307);
  }

  const { visitor, isNew } = ensureGuestVisitor(request);
  const redirectTo = (destination: URL) => attachGuestVisitorCookie(NextResponse.redirect(destination, 307), request, visitor, isNew);

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !key) {
    const failedUrl = new URL(`/guest/${token}`, request.url);
    failedUrl.searchParams.set("session_error", "Table visits are not configured yet.");
    return redirectTo(failedUrl);
  }

  const supabase = createClient(supabaseUrl, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await supabase.rpc("start_guest_table_session_for_visitor", { p_qr_token: token, p_visitor_token: visitor })
    .abortSignal(AbortSignal.timeout(20000));
  const visit = data?.[0]?.session_token;
  if (error || typeof visit !== "string") {
    const failedUrl = new URL(`/guest/${token}`, request.url);
    // A recognizable code (never a session token) lets the page show the "Table occupied" PIN screen.
    failedUrl.searchParams.set("session_error", error && /TABLE_OCCUPIED/.test(error.message) ? "table_occupied" : error?.message || "Could not start this table visit.");
    if (preview) failedUrl.searchParams.set("preview", "1");
    return redirectTo(failedUrl);
  }

  const destination = new URL(`/guest/${token}`, request.url);
  destination.searchParams.set("visit", visit);
  if (preview) destination.searchParams.set("preview", "1");
  return redirectTo(destination);
}
