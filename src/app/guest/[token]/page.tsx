import GuestMenu from "./guest-menu";

export const instant = false;

export default async function GuestMenuPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ preview?: string }> }) {
  const [{ token }, query] = await Promise.all([params, searchParams]);
  return <GuestMenu token={token} preview={query.preview === "1"} />;
}
