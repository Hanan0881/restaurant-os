import WebsiteThemeStudio from "@/components/website-theme-studio";
import { requireSuperAdminDesignPage } from "@/lib/super-admin-design-server";
import { Suspense } from "react";
import { connection } from "next/server";

export const instant = false;

export default function WebsiteThemeStudioPage() {
  return <Suspense fallback={<main className="min-h-screen px-4 py-6 text-[var(--foreground)]" role="status">Loading Website Theme Studio…</main>}>
    <AuthorizedWebsiteThemeStudio />
  </Suspense>;
}

async function AuthorizedWebsiteThemeStudio() {
  await connection();
  await requireSuperAdminDesignPage();
  return <WebsiteThemeStudio />;
}
