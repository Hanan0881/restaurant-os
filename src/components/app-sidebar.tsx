"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import {
  faArrowRightFromBracket,
  faBookOpen,
  faBoxesStacked,
  faChartLine,
  faClockRotateLeft,
  faGaugeHigh,
  faReceipt,
  faTable,
  faUsers,
  faUserGear,
  faUtensils,
  faBars,
  faXmark,
  faGear,
  faCashRegister,
  faChevronDown,
} from "@fortawesome/free-solid-svg-icons";
import { createClient } from "@/lib/supabase-browser";
import { canAccessPath, roleLabels, type AppRole } from "@/lib/app-roles";
import { useRestaurantBranding } from "@/components/restaurant-branding-context";

export type IconName =
  | "dashboard"
  | "orders"
  | "pos"
  | "menu"
  | "recipes"
  | "inventory"
  | "suppliers"
  | "purchases"
  | "supplier-payments"
  | "recipe-costing"
  | "tables"
  | "customers"
  | "analytics"
  | "archives"
  | "staff"
  | "activity"
  | "settings";

type NavigationItem = { name: string; path: string; icon: IconName };
type NavigationEntry = NavigationItem & { children?: NavigationItem[] };

const navigation: NavigationEntry[] = [
  { name: "Dashboard", path: "/", icon: "dashboard" },
  { name: "Orders", path: "/orders", icon: "orders" },
  { name: "POS System", path: "/pos", icon: "pos" },
  { name: "Kitchen Display", path: "/kitchen", icon: "pos" },
  { name: "Menu", path: "/menu", icon: "menu" },
  { name: "Tables", path: "/tables", icon: "tables" },
  { name: "Inventory", path: "/inventory", icon: "inventory", children: [
    { name: "Suppliers", path: "/suppliers", icon: "suppliers" },
    { name: "Purchases", path: "/purchases", icon: "purchases" },
    { name: "Supplier Payments", path: "/supplier-payments", icon: "supplier-payments" },
  ] },
  { name: "Recipes", path: "/recipes", icon: "recipes", children: [
    { name: "Recipe Management", path: "/recipes", icon: "recipes" },
    { name: "Recipe Costing", path: "/recipe-costing", icon: "recipe-costing" },
  ] },
  { name: "Customers", path: "/customers", icon: "customers" },
  { name: "Analytics", path: "/analytics", icon: "analytics" },
  { name: "Staff Access", path: "/staff", icon: "staff", children: [
    { name: "Staff Management", path: "/staff", icon: "staff" },
    { name: "Staff Activity", path: "/activity", icon: "activity" },
  ] },
  { name: "Settings", path: "/settings", icon: "settings", children: [
    { name: "Archived Orders", path: "/archived-orders", icon: "archives" },
  ] },
];

const navigationIcons: Record<IconName, IconDefinition> = {
  dashboard: faGaugeHigh,
  orders: faReceipt,
  pos: faCashRegister,
  menu: faUtensils,
  recipes: faBookOpen,
  inventory: faBoxesStacked,
  suppliers: faUsers,
  purchases: faReceipt,
  "supplier-payments": faCashRegister,
  "recipe-costing": faChartLine,
  tables: faTable,
  customers: faUsers,
  analytics: faChartLine,
  archives: faClockRotateLeft,
  staff: faUserGear,
  activity: faClockRotateLeft,
  settings: faGear,
};

export function NavIcon({ name }: { name: IconName }) {
  return <FontAwesomeIcon icon={navigationIcons[name]} aria-hidden="true" className="h-[1.35rem] w-[1.35rem] shrink-0" />;
}

export default function AppSidebar({ role, email, displayName, canManageAdmins, isRestaurantOwner, isSuperAdmin }: { role: AppRole; email: string; displayName: string | null; canManageAdmins: boolean; isRestaurantOwner: boolean; isSuperAdmin: boolean }) {
  const pathname = usePathname();
  const { restaurantName, restaurantLogoUrl } = useRestaurantBranding();
  const supabase = createClient();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => Object.fromEntries(
    navigation.filter((item) => item.children?.some((child) => child.path === pathname)).map((item) => [item.path, true]),
  ));
  const accountTitle = displayName?.trim() || (role === "admin" ? (isRestaurantOwner ? "Restaurant Owner" : "Administrator") : email);
  const accountRole = role === "admin" ? (isRestaurantOwner ? "Restaurant Owner" : canManageAdmins ? "First Administrator" : "Second Administrator") : roleLabels[role];

  useEffect(() => {
    const activeGroup = navigation.find((item) => item.children?.some((child) => child.path === pathname));
    if (activeGroup) setExpandedGroups((current) => ({ ...current, [activeGroup.path]: true }));
  }, [pathname]);

  function canSeePath(path: string) {
    if (path === "/archived-orders") return isRestaurantOwner || isSuperAdmin;
    return canAccessPath(role, path);
  }

  function renderNavigation(isMobile: boolean) {
    const visibleItems = navigation.filter((item) => canSeePath(item.path) || item.children?.some((child) => canSeePath(child.path)));
    const linkBase = isMobile
      ? "flex min-w-0 flex-1 items-center gap-3 rounded-xl border border-transparent px-3 py-2.5 text-[0.94rem] font-medium transition"
      : "flex min-w-0 flex-1 items-center justify-center gap-0 overflow-hidden whitespace-nowrap rounded-xl border border-transparent px-0 py-2.5 text-[0.94rem] font-medium transition-all duration-300 delay-50 group-hover/sidebar:justify-start group-hover/sidebar:gap-3 group-hover/sidebar:px-3";
    const linkText = isMobile
      ? "min-w-0 truncate"
      : "w-0 overflow-hidden opacity-0 transition-opacity duration-150 group-hover/sidebar:w-auto group-hover/sidebar:opacity-100";

    return <>
      {visibleItems.map((item) => {
        const children = item.children?.filter((child) => canSeePath(child.path)) || [];
        const active = pathname === item.path || children.some((child) => pathname === child.path);
        const selectedClass = active ? "active-nav-item font-semibold" : "text-[#240c16]/70 hover:bg-white/50 hover:text-[#9f1d48]";
        const parentLink = `${linkBase} ${selectedClass}`;
        return <div key={item.path} className="space-y-0.5">
          <div className="flex min-w-0 items-center gap-0">
            <Link href={item.path} onClick={isMobile ? () => setMobileMenuOpen(false) : undefined} className={parentLink} aria-current={pathname === item.path ? "page" : undefined}>
              <NavIcon name={item.icon} />
              <span className={linkText}>{item.name}</span>
            </Link>
            {children.length > 0 && <button type="button" aria-label={`${expandedGroups[item.path] ? "Collapse" : "Expand"} ${item.name}`} aria-expanded={Boolean(expandedGroups[item.path])} onClick={() => setExpandedGroups((current) => ({ ...current, [item.path]: !current[item.path] }))} className={isMobile ? "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#240c16]/65 hover:bg-white/50" : "flex h-8 w-0 shrink-0 items-center justify-center overflow-hidden p-0 text-[#240c16]/65 opacity-0 transition-all group-hover/sidebar:w-8 group-hover/sidebar:opacity-100 hover:bg-white/50"}>
              <FontAwesomeIcon icon={faChevronDown} aria-hidden="true" className={`h-3 w-3 transition-transform ${expandedGroups[item.path] ? "rotate-180" : ""}`} />
            </button>}
          </div>
          {children.length > 0 && expandedGroups[item.path] && <div className={isMobile ? "ml-4 space-y-0.5 border-l border-[#9f1d48]/15 pl-2" : "ml-2 space-y-0.5 border-l border-[#9f1d48]/15 pl-1"}>
            {children.map((child) => <Link key={child.path} href={child.path} onClick={isMobile ? () => setMobileMenuOpen(false) : undefined} aria-current={pathname === child.path ? "page" : undefined} className={`${linkBase} ${pathname === child.path ? "active-nav-item font-semibold" : "text-[#240c16]/65 hover:bg-white/50 hover:text-[#9f1d48]"}`}>
              <NavIcon name={child.icon} /><span className={linkText}>{child.name}</span>
            </Link>)}
          </div>}
        </div>;
      })}
      {isSuperAdmin && <Link href="/super-admin" onClick={isMobile ? () => setMobileMenuOpen(false) : undefined} className={`${linkBase} ${pathname === "/super-admin" ? "active-nav-item font-semibold" : "text-[#240c16]/65 hover:bg-white/50 hover:text-[#9f1d48]"}`}><NavIcon name="staff" /><span className={linkText}>Super Admin</span></Link>}
    </>;
  }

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
      <div className="ros-glass-sidebar sticky top-0 z-40 flex items-center justify-between border-b border-white/60 px-4 py-3 text-[#240c16] lg:hidden">
        <div className="flex items-center gap-2.5">
          <div className={`ros-pulse-logo flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white ${restaurantLogoUrl ? "overflow-hidden bg-white p-1" : "bg-gradient-to-br from-[#e84c7a] to-[#9f1d48]"}`}>
            {restaurantLogoUrl ? <img src={restaurantLogoUrl} alt="" className="h-full w-full rounded-lg object-contain" /> : <FontAwesomeIcon icon={faUtensils} aria-hidden="true" className="h-4 w-4" />}
          </div>
          <div className="min-w-0">
            <p className="max-w-[min(55vw,14rem)] truncate text-base font-extrabold tracking-tight text-[#240c16]">{restaurantName}</p>
            <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-[#240c16]/65">Management System</p>
          </div>
        </div>
        <button
          type="button"
          aria-label={mobileMenuOpen ? "Close navigation" : "Open navigation"}
          aria-expanded={mobileMenuOpen}
          onClick={() => setMobileMenuOpen((open) => !open)}
          className="ros-glass-pill rounded-xl p-2.5 text-[#240c16]"
        >
          <FontAwesomeIcon icon={mobileMenuOpen ? faXmark : faBars} aria-hidden="true" className="h-5 w-5" />
        </button>
      </div>

      {mobileMenuOpen && (
        <>
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 z-40 bg-[#3c0818]/40 backdrop-blur-sm lg:hidden"
          />
          <aside className="ros-sidebar-drawer-enter ros-glass-sidebar fixed inset-y-0 left-0 z-50 flex w-[min(19rem,86vw)] flex-col overflow-hidden p-5 text-[#240c16] shadow-2xl lg:hidden">
            <div className="mb-7 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className={`ros-pulse-logo flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white ${restaurantLogoUrl ? "overflow-hidden bg-white p-1" : "bg-gradient-to-br from-[#e84c7a] to-[#9f1d48]"}`}>
                  {restaurantLogoUrl ? <img src={restaurantLogoUrl} alt="" className="h-full w-full rounded-lg object-contain" /> : <FontAwesomeIcon icon={faUtensils} aria-hidden="true" className="h-4 w-4" />}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-lg font-extrabold tracking-tight text-[#240c16]">{restaurantName}</p>
                  <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-[#240c16]/65">Management System</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation"
                className="rounded-lg px-2 py-1 text-xl text-[#240c16]/80"
              >
                <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
              </button>
            </div>
            <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto">
              {renderNavigation(true)}
            </nav>
            <div className="mt-4 border-t border-[#9f1d48]/15 pt-4">
              <p className="truncate text-sm font-semibold text-[#240c16]">{accountTitle}</p>
              <p className="truncate text-xs text-[#240c16]/65">{accountRole}</p>
              <button
                onClick={handleLogout}
                className="mt-3 w-full rounded-xl border border-[#c82848]/25 bg-white/40 px-4 py-3 text-left text-sm font-semibold text-[#c82848] transition hover:bg-[#c82848]/15"
              >
                Log out
              </button>
            </div>
          </aside>
        </>
      )}

      {/* Desktop Hover-Expand Frosted Glass Sidebar */}
      <aside className="group/sidebar ros-glass-sidebar sticky top-0 hidden h-screen w-[64px] shrink-0 flex-col overflow-hidden px-2 py-5 text-[#240c16] transition-[width] duration-300 ease-[cubic-bezier(.22,1,.36,1)] hover:w-[224px] lg:flex">
        <div className="mb-8 flex items-center justify-center gap-0 overflow-hidden whitespace-nowrap transition-all duration-300 group-hover/sidebar:justify-start group-hover/sidebar:gap-3">
          <div className={`ros-pulse-logo flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white ${restaurantLogoUrl ? "overflow-hidden bg-white p-1" : "bg-gradient-to-br from-[#e84c7a] to-[#9f1d48]"}`}>
            {restaurantLogoUrl ? <img src={restaurantLogoUrl} alt="" className="h-full w-full rounded-lg object-contain" /> : <FontAwesomeIcon icon={faUtensils} className="h-5 w-5" aria-hidden="true" />}
          </div>
          <div className="w-0 min-w-0 overflow-hidden opacity-0 transition-opacity duration-150 group-hover/sidebar:w-auto group-hover/sidebar:opacity-100">
            <h1 className="max-w-[150px] truncate text-lg font-extrabold leading-tight tracking-tight text-[#240c16]">{restaurantName}</h1>
            <p className="mt-0.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#240c16]/65">Management System</p>
          </div>
        </div>

        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto overflow-x-hidden">
          {renderNavigation(false)}
        </nav>

        <div className="mt-3 shrink-0 space-y-2 border-t border-[#9f1d48]/15 pt-4">
          <button
            onClick={handleLogout}
            className="flex w-full items-center justify-center gap-0 overflow-hidden whitespace-nowrap rounded-xl border border-transparent px-0 py-2.5 text-left text-sm font-semibold text-[#c82848] transition-all duration-300 group-hover/sidebar:justify-start group-hover/sidebar:gap-3 group-hover/sidebar:px-3 hover:bg-white/45"
          >
            <FontAwesomeIcon icon={faArrowRightFromBracket} className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="w-0 overflow-hidden opacity-0 transition-opacity duration-150 group-hover/sidebar:w-auto group-hover/sidebar:opacity-100">
              Logout
            </span>
          </button>

          <div className="flex items-center justify-center gap-0 overflow-hidden whitespace-nowrap py-1.5 transition-all duration-300 group-hover/sidebar:justify-start group-hover/sidebar:gap-3 group-hover/sidebar:px-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#e84c7a] to-[#9f1d48] text-xs font-bold text-white shadow-md shadow-[#9f1d48]/30">
              {(accountTitle.charAt(0) || "U").toUpperCase()}
            </div>
            <div className="w-0 min-w-0 overflow-hidden opacity-0 transition-opacity duration-150 group-hover/sidebar:w-auto group-hover/sidebar:opacity-100">
              <p className="truncate text-xs font-semibold text-[#240c16]">{accountTitle}</p>
              <p className="truncate text-[11px] text-[#240c16]/60">{accountRole}</p>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
