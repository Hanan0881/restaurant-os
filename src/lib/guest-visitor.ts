import type { NextResponse } from "next/server";

// A random id stored in an httpOnly cookie identifies one guest phone/browser.
// It is not a login: it only lets a visit tell "devices already inside" from "a new scanner".
export const GUEST_VISITOR_COOKIE = "ros_guest_visitor";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readGuestVisitor(request: Request) {
  const cookieHeader = request.headers.get("cookie") || "";
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === GUEST_VISITOR_COOKIE) {
      const value = decodeURIComponent(rest.join("="));
      if (UUID_PATTERN.test(value)) return value.toLowerCase();
    }
  }
  return null;
}

export function ensureGuestVisitor(request: Request) {
  const existing = readGuestVisitor(request);
  return { visitor: existing || crypto.randomUUID(), isNew: !existing };
}

export function attachGuestVisitorCookie(response: NextResponse, request: Request, visitor: string, isNew: boolean) {
  if (!isNew) return response;
  response.cookies.set(GUEST_VISITOR_COOKIE, visitor, {
    httpOnly: true,
    // Secure cookies are dropped on plain-http LAN testing, so only require them over https.
    secure: new URL(request.url).protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return response;
}

export const GUEST_TOKEN_PATTERN = UUID_PATTERN;
