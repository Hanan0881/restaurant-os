import type { ReactNode } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faUtensils } from "@fortawesome/free-solid-svg-icons";

type PageHeadingProps = {
  title: string;
  subtitle: string;
  action?: ReactNode;
  compact?: boolean;
};

export default function PageHeading({ title, subtitle, action, compact = false }: PageHeadingProps) {
  return (
    <div className={`relative ${compact ? "mb-0" : "mb-8"} flex flex-wrap items-center justify-between gap-4 overflow-hidden rounded-2xl border border-[#748044]/35 bg-gradient-to-r from-[#FCFAF2] via-[#EEE8D8] to-[#E5DDC8] shadow-lg shadow-black/10 ${compact ? "px-4 py-3" : "px-5 py-5 sm:px-6"}`}>
      <div aria-hidden="true" className="heading-glow pointer-events-none absolute -right-10 -top-16 h-44 w-56 rounded-full bg-[#99A269]/10 blur-3xl" />
      <div className="relative flex min-w-0 flex-1 items-center gap-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#6E6B58]/20 bg-[#596333]/35 text-[#6C7541] shadow-inner">
          <FontAwesomeIcon icon={faUtensils} aria-hidden="true" className="h-6 w-6" />
        </div>
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#6E6B58]/75">Restaurant OS <span className="px-1 text-[#99A269]">·</span> Workspace</p>
          <h1 className={`${compact ? "mt-0.5 text-lg" : "mt-1 text-2xl sm:text-3xl"} font-bold leading-tight text-[#28291F]`}>{title}</h1>
          <p className="mt-1 text-xs text-[#6A695A] sm:text-sm">{subtitle}</p>
        </div>
      </div>
      {action && <div className="relative flex w-full max-w-full flex-wrap items-center gap-3 sm:w-auto">{action}</div>}
    </div>
  );
}
