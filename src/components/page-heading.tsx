"use client";

import type { ReactNode } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faUtensils } from "@fortawesome/free-solid-svg-icons";
import { useRestaurantBranding } from "@/components/restaurant-branding-context";

type PageHeadingProps = {
  title: string;
  subtitle: string;
  action?: ReactNode;
  compact?: boolean;
  flush?: boolean;
  artwork?: ReactNode;
};

export default function PageHeading({ title, subtitle, action, compact = false, flush = false, artwork }: PageHeadingProps) {
  const { restaurantName, restaurantLogoUrl, headingImageUrl, headingImageOpacity } = useRestaurantBranding();
  return (
    <div className={`ros-glass-card ${compact ? "page-heading-compact" : ""} relative isolate overflow-hidden ${compact || flush ? "mb-0" : "mb-8"} flex flex-wrap items-center justify-between gap-4 rounded-2xl ${compact ? "px-4 py-3" : "px-5 py-5 sm:px-6"}`}>
      {headingImageUrl && <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 bg-cover bg-center" style={{ backgroundImage: `url("${headingImageUrl.replaceAll('"', "%22")}")`, opacity: headingImageOpacity / 100 }} />}
      <div aria-hidden="true" className="page-heading-theme-overlay pointer-events-none absolute inset-0 z-0" />
      <div aria-hidden="true" className="heading-glow page-heading-theme-glow pointer-events-none absolute -right-10 -top-16 z-0 h-44 w-56 rounded-full blur-3xl" />
      {artwork && <div aria-hidden="true" className="pointer-events-none absolute right-[18%] top-1/2 z-0 -translate-y-1/2 text-[var(--theme-primary)] opacity-[0.09] [&>svg]:h-20 [&>svg]:w-20 sm:[&>svg]:h-24 sm:[&>svg]:w-24">{artwork}</div>}
      <div className="relative z-10 flex min-w-0 flex-1 items-center gap-4">
        <div className={`page-heading-brand-mark ros-pulse-logo flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-[var(--theme-button-text)] shadow-lg ${restaurantLogoUrl ? "theme-logo-backplate overflow-hidden p-1" : ""}`}>
          {restaurantLogoUrl ? <img src={restaurantLogoUrl} alt={`${restaurantName} logo`} className="h-full w-full rounded-lg object-contain" /> : <FontAwesomeIcon icon={faUtensils} aria-hidden="true" className="h-5 w-5" />}
        </div>
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#240c16]/60">
            {restaurantName} <span className="px-1 text-[#d93b6b]">·</span> Workspace
          </p>
          <h1 className={`${compact ? "mt-0.5 text-[clamp(1rem,1.6vw,1.125rem)]" : "mt-1 text-[clamp(1.25rem,2.4vw,1.875rem)]"} font-bold leading-tight text-[#240c16]`}>{title}</h1>
          <p className="mt-1 text-xs text-[#240c16]/65 sm:text-sm">{subtitle}</p>
        </div>
      </div>
      {action && <div className="relative z-10 flex w-full max-w-full flex-wrap items-center gap-3 sm:w-auto">{action}</div>}
    </div>
  );
}
