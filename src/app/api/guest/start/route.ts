import { createClient } from "@supabase/supabase-js";
import { isGuestMenuLayoutId } from "@/lib/guest-menu-layouts";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  const preview = url.searchParams.get("preview") === "1";
  const layout = url.searchParams.get("layout");
  if (!token || !/^[0-9a-f-]{36}$/i.test(token)) {
    return Response.redirect(new URL("/", request.url), 307);
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !key) {
    const failedUrl = new URL(`/guest/${token}`, request.url);
    failedUrl.searchParams.set("session_error", "Table visits are not configured yet.");
    if (isGuestMenuLayoutId(layout)) failedUrl.searchParams.set("layout", layout);
    return Response.redirect(failedUrl, 307);
  }

  const supabase = createClient(supabaseUrl, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await supabase.rpc("start_guest_table_session", { p_qr_token: token });
  const visit = data?.[0]?.session_token;
  if (error || typeof visit !== "string") {
    const failedUrl = new URL(`/guest/${token}`, request.url);
    failedUrl.searchParams.set("session_error", error?.message || "Could not start this table visit.");
    if (preview) failedUrl.searchParams.set("preview", "1");
    if (isGuestMenuLayoutId(layout)) failedUrl.searchParams.set("layout", layout);
    return Response.redirect(failedUrl, 307);
  }

  const destination = new URL(`/guest/${token}`, request.url);
  destination.searchParams.set("visit", visit);
  if (preview) destination.searchParams.set("preview", "1");
  if (isGuestMenuLayoutId(layout)) destination.searchParams.set("layout", layout);
  return Response.redirect(destination, 307);
}
