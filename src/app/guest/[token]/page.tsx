import GuestMenu from "./guest-menu";
import "@/app/next-age-agency-menu.css";
import { resolveInitialGuestMenuLayout } from "@/lib/guest-menu-initial-layout";
import { redirect } from "next/navigation";

export const instant = false;

export default async function GuestMenuPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ preview?: string; visit?: string; session_error?: string }> }) {
  const [{ token }, query] = await Promise.all([params, searchParams]);
  // Direct links without a visit enter through the same session initializer as QR scans.
  if (!query.visit && !query.session_error) {
    redirect(`/api/guest/start?token=${encodeURIComponent(token)}${query.preview === "1" ? "&preview=1" : ""}`);
  }
  const initialLayout = query.session_error ? undefined : await resolveInitialGuestMenuLayout(token);
  return <GuestMenu token={token} initialLayout={initialLayout} sessionToken={query.visit || ""} sessionError={query.session_error || ""} preview={query.preview === "1"} />;
}
