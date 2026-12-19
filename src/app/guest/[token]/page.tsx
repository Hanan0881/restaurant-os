import GuestMenu from "./guest-menu";
import "@/app/next-age-agency-menu.css";

export const instant = false;

export default async function GuestMenuPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ preview?: string; visit?: string; session_error?: string }> }) {
  const [{ token }, query] = await Promise.all([params, searchParams]);
  return <GuestMenu token={token} sessionToken={query.visit || ""} sessionError={query.session_error || ""} preview={query.preview === "1"} />;
}
