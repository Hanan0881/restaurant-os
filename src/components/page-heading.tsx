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
    <div className={`ros-glass-card relative ${compact ? "mb-0" : "mb-8"} flex flex-wrap items-center justify-between gap-4 rounded-2xl ${compact ? "px-4 py-3" : "px-5 py-5 sm:px-6"}`}>
      <div aria-hidden="true" className="heading-glow pointer-events-none absolute -right-10 -top-16 h-44 w-56 rounded-full bg-[#ffbad2]/35 blur-3xl" />
      <div className="relative flex min-w-0 flex-1 items-center gap-4">
        <div className="ros-pulse-logo flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#e84c7a] to-[#9f1d48] text-white shadow-lg shadow-[#9f1d48]/30">
          <FontAwesomeIcon icon={faUtensils} aria-hidden="true" className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[#240c16]/70">
            Restaurant OS <span className="px-1 text-[#d93b6b]">·</span> Workspace
          </p>
          <h1 className={`${compact ? "mt-0.5 text-lg" : "mt-1 text-2xl sm:text-3xl"} font-bold leading-tight text-[#240c16]`}>{title}</h1>
          <p className="mt-1 text-[12px] leading-5 text-[#240c16]/75 sm:text-[14px]">{subtitle}</p>
        </div>
      </div>
      {action && <div className="relative flex w-full max-w-full flex-wrap items-center gap-3 sm:w-auto">{action}</div>}
    </div>
  );
}
