"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import { faArrowRightFromBracket, faBookOpen, faBoxesStacked, faChartLine, faClockRotateLeft, faGaugeHigh, faReceipt, faTable, faUsers, faUserGear, faUtensils, faBars, faXmark, faGear } from "@fortawesome/free-solid-svg-icons";
import { faCashRegister } from "@fortawesome/free-solid-svg-icons";
import { createClient } from "@/lib/supabase-browser";
import { canAccessPath, roleLabels, type AppRole } from "@/lib/app-roles";

export type IconName =
  | "dashboard"
  | "orders"
  | "pos"
  | "menu"
  | "recipes"
  | "inventory"
  | "tables"
  | "customers"
  | "analytics"
  | "staff"
  | "activity"
  | "settings";

const navigation: { name: string; path: string; icon: IconName }[] = [
  { name: "Dashboard", path: "/", icon: "dashboard" },
  { name: "Orders", path: "/orders", icon: "orders" },
  { name: "POS System", path: "/pos", icon: "pos" },
  { name: "Menu", path: "/menu", icon: "menu" },
  { name: "Recipes", path: "/recipes", icon: "recipes" },
  { name: "Inventory", path: "/inventory", icon: "inventory" },
  { name: "Tables", path: "/tables", icon: "tables" },
  { name: "Kitchen Display", path: "/kitchen", icon: "pos" },
  { name: "Customers", path: "/customers", icon: "customers" },
  { name: "Analytics", path: "/analytics", icon: "analytics" },
  { name: "Staff Access", path: "/staff", icon: "staff" },
  { name: "Staff Activity", path: "/activity", icon: "activity" },
  { name: "Settings", path: "/settings", icon: "settings" },
];

const navigationIcons: Record<IconName, IconDefinition> = {
  dashboard: faGaugeHigh,
  orders: faReceipt,
  pos: faCashRegister,
  menu: faUtensils,
  recipes: faBookOpen,
  inventory: faBoxesStacked,
  tables: faTable,
  customers: faUsers,
  analytics: faChartLine,
  staff: faUserGear,
  activity: faClockRotateLeft,
  settings: faGear,
};

export function NavIcon({ name }: { name: IconName }) {
  return <FontAwesomeIcon icon={navigationIcons[name]} aria-hidden="true" className="h-5 w-5 shrink-0" />;
}

export default function AppSidebar({ role, email, displayName }: { role: AppRole; email: string; displayName: string | null }) {
  const pathname = usePathname();
  const supabase = createClient();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const accountTitle = role === "admin" ? "Restaurant Owner" : displayName?.trim() || email;
  const accountRole = role === "admin" ? "Administrator" : roleLabels[role];

  async function handleLogout() {
    try {
      const { error } = await supabase.auth.signOut({ scope: "local" });

      if (error) {
        alert("Logout failed: " + error.message);
        return;
      }

      const { data } = await supabase.auth.getSession();

      if (data.session) {
        alert("A session is still active. Logout did not complete.");
        return;
      }

      alert("Logout successful! Redirecting to login.");
      window.location.replace("/login");
    } catch (error) {
      alert("Logout error: " + String(error));
    }
  }

  return (
    <>
    <div className="sticky top-0 z-40 flex items-center justify-between border-b border-white/10 bg-[#65703A] px-4 py-3 text-white backdrop-blur lg:hidden">
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#929B58] to-[#414923] text-sm font-bold text-white">R</div>
        <div>
            <p className="text-sm font-bold text-white">Restaurant OS</p>
          <p className="text-[11px] text-[#F3F0E4]/75">{roleLabels[role]}</p>
        </div>
      </div>
      <button type="button" aria-label={mobileMenuOpen ? "Close navigation" : "Open navigation"} aria-expanded={mobileMenuOpen} onClick={() => setMobileMenuOpen((open) => !open)} className="rounded-xl border border-white/20 bg-[#505A2B] p-2.5 text-white">
        <FontAwesomeIcon icon={mobileMenuOpen ? faXmark : faBars} aria-hidden="true" className="h-5 w-5" />
      </button>
    </div>
    {mobileMenuOpen && <>
      <button type="button" aria-label="Close navigation" onClick={() => setMobileMenuOpen(false)} className="fixed inset-0 z-40 bg-black/60 lg:hidden" />
      <aside className="fixed inset-y-0 left-0 z-50 flex w-[min(19rem,86vw)] flex-col overflow-hidden border-r border-white/10 bg-[#65703A] p-5 text-white shadow-2xl lg:hidden">
        <div className="mb-7 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#929B58] to-[#414923] text-sm font-bold">R</div>
            <div><p className="font-bold">Restaurant OS</p><p className="text-xs text-[#F3F0E4]/75">{roleLabels[role]}</p></div>
          </div>
          <button type="button" onClick={() => setMobileMenuOpen(false)} aria-label="Close navigation" className="rounded-lg px-2 py-1 text-xl text-[#F3F0E4]"><FontAwesomeIcon icon={faXmark} aria-hidden="true" /></button>
        </div>
        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto">
          {navigation.filter((item) => canAccessPath(role, item.path)).map((item) => (
            <Link key={item.path} href={item.path} onClick={() => setMobileMenuOpen(false)} className={`flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium ${pathname === item.path ? "active-nav-item bg-[#F1EAD5] text-[#3C4524]" : "text-[#F3F0E4]/85 hover:bg-[#505A2B] hover:text-white"}`}>
              <NavIcon name={item.icon} /><span>{item.name}</span>
            </Link>
          ))}
        </nav>
        <div className="mt-4 border-t border-white/15 pt-4">
          <p className="truncate text-sm font-semibold text-white">{accountTitle}</p>
          <p className="truncate text-xs text-[#F3F0E4]/75">{accountRole}</p>
          <button onClick={handleLogout} className="mt-3 w-full rounded-xl border border-red-500/20 px-4 py-3 text-left text-sm font-medium text-red-300">Log out</button>
        </div>
      </aside>
    </>}
    <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col overflow-hidden border-r border-[#414923]/30 bg-[#65703A] p-5 text-white lg:flex">
      <div className="mb-10 flex items-center gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#929B58] to-[#414923] shadow-lg shadow-[#414923]/25">
          <FontAwesomeIcon icon={faUtensils} className="h-6 w-6 text-[#28291F]" aria-hidden="true" />
        </div>

        <div className="min-w-0">
          <h1 className="text-lg font-bold tracking-tight text-[#28291F]">
            Restaurant OS
          </h1>
          <p className="text-xs text-[#F3F0E4]/75">
            Management System
          </p>
        </div>
      </div>

      <p className="mb-4 px-3 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#F3F0E4]/70">
        Workspace
      </p>

      <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto">
        {navigation.filter((item) => canAccessPath(role, item.path)).map((item) => {
          const active = pathname === item.path;

          return (
            <Link
              key={item.path}
              href={item.path}
              className={`flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition-all duration-200 ${
                active
                  ? "active-nav-item bg-[#F1EAD5] text-[#3C4524] shadow-lg shadow-black/10"
                  : "text-[#F3F0E4]/85 hover:bg-[#505A2B] hover:text-white"
              }`}
            >
              <NavIcon name={item.icon} />
              <span>{item.name}</span>
            </Link>
          );
        })}
      </nav>

      <div className="shrink-0 space-y-4 border-t border-white/15 pt-5">
        <div className="flex items-center gap-3 rounded-xl border border-white/15 bg-[#505A2B] p-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F1EAD5] font-bold text-[#3C4524]">
            {(accountTitle.charAt(0) || "U").toUpperCase()}
          </div>

          <div className="min-w-0">
            <p className="text-sm font-semibold text-white">
              {accountTitle}
            </p>
            <p className="truncate text-xs text-[#F3F0E4]/75">{accountRole}</p>
          </div>
        </div>

        <button
          onClick={handleLogout}
          className="flex w-full items-center gap-3 rounded-xl border border-red-500/20 px-4 py-3 text-left text-sm font-medium text-red-300 transition hover:bg-red-500/10"
        >
          <FontAwesomeIcon icon={faArrowRightFromBracket} className="h-5 w-5" aria-hidden="true" />
          Logout
        </button>
      </div>
    </aside>
    </>
  );
}
