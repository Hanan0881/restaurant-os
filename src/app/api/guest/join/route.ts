import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { attachGuestVisitorCookie, ensureGuestVisitor, GUEST_TOKEN_PATTERN } from "@/lib/guest-visitor";

// Joins an already-active table visit with its 4-digit PIN.
export async function POST(request: Request) {
  const { visitor, isNew } = ensureGuestVisitor(request);
  const reply = (body: object, status = 200) => attachGuestVisitorCookie(
    NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } }),
    request, visitor, isNew,
  );

  let body: { token?: unknown; pin?: unknown } = {};
  try { body = await request.json(); } catch { return reply({ error: "Invalid request." }, 400); }
  const token = typeof body.token === "string" ? body.token : "";
  const pin = typeof body.pin === "string" ? body.pin.trim() : "";
  if (!GUEST_TOKEN_PATTERN.test(token)) return reply({ error: "Invalid table code." }, 400);
  if (!/^[0-9]{4}$/.test(pin)) return reply({ error: "Enter the 4-digit table PIN.", code: "BAD_PIN_FORMAT" }, 400);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return reply({ error: "Table visits are not configured yet." }, 503);

  const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await supabase.rpc("join_guest_table_session", { p_qr_token: token, p_visitor_token: visitor, p_pin: pin })
    .abortSignal(AbortSignal.timeout(20000));
  const row = data?.[0];
  if (error || !row) return reply({ error: "Could not join this table. Please ask a staff member for help." }, 500);

  if (row.status === "joined" && typeof row.session_token === "string") return reply({ ok: true, visit: row.session_token });
  if (row.status === "locked") {
    const minutes = Math.max(1, Math.ceil(Number(row.retry_after_seconds || 600) / 60));
    return reply({ error: `Too many wrong PINs. Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}, or ask a staff member.`, code: "PIN_LOCKED", retryAfterSeconds: Number(row.retry_after_seconds || 600) }, 429);
  }
  if (row.status === "wrong_pin") {
    return reply({ error: `Wrong PIN. ${Number(row.attempts_left)} ${Number(row.attempts_left) === 1 ? "try" : "tries"} left.`, code: "WRONG_PIN", attemptsLeft: Number(row.attempts_left) }, 401);
  }
  return reply({ error: "This table has no active visit right now. Scan the table QR code again.", code: "NO_VISIT" }, 404);
}
