import { NextResponse, type NextRequest } from "next/server";

// Authentication is checked in the client-side app shell so Supabase's browser
// session can be used directly without a conflicting server-side redirect.
export function proxy(request: NextRequest) {
  return NextResponse.next({ request });
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
