import GuestMenuDesignStudio from "@/components/guest-menu-design-studio";
import "@/app/next-age-agency-menu.css";
import { requireSuperAdminDesignPage } from "@/lib/super-admin-design-server";
import { Suspense } from "react";
import { connection } from "next/server";

export const instant = false;

export default function GuestMenuDesignStudioPage() {
  return <Suspense fallback={<main className="min-h-screen px-4 py-6 text-[var(--foreground)]" role="status">Loading Guest Menu Design Studio…</main>}>
    <AuthorizedGuestMenuDesignStudio />
  </Suspense>;
}

async function AuthorizedGuestMenuDesignStudio() {
  await connection();
  await requireSuperAdminDesignPage();
  return <GuestMenuDesignStudio />;
}
