"use client";

import { useId, useState, type ReactNode } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronDown } from "@fortawesome/free-solid-svg-icons";

export default function SettingsAccordion({
  title,
  description,
  icon,
  watermark,
  children,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  watermark?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  return (
    <section className="relative isolate mb-4 overflow-hidden rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-panel-surface)] shadow-sm">
      {watermark && <div aria-hidden="true" className="pointer-events-none absolute right-2 top-1 z-0 h-28 w-28 text-[var(--theme-primary)] opacity-[0.055] sm:right-5 sm:top-2 sm:h-36 sm:w-36">{watermark}</div>}
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
          className="relative z-10 flex w-full items-center gap-3 p-4 text-left transition-colors hover:bg-[var(--theme-nav-hover-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--theme-focus)] sm:p-5"
        >
          {icon && <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--theme-nav-active-surface)] text-[var(--theme-primary)]">{icon}</span>}
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{title}</span>
            {description && <span className="mt-0.5 block text-sm font-normal text-[var(--muted)]">{description}</span>}
          </span>
          <FontAwesomeIcon
            icon={faChevronDown}
            aria-hidden="true"
            className={`shrink-0 text-sm text-[var(--theme-primary)] transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
          />
        </button>
      </h2>
      <div
        id={panelId}
        aria-hidden={!open}
        inert={!open}
        className={`grid transition-[grid-template-rows] duration-300 ease-in-out motion-reduce:transition-none ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="relative z-10 border-t border-[var(--theme-border)] bg-[var(--theme-panel-surface)] px-4 py-5 sm:px-5">{children}</div>
        </div>
      </div>
    </section>
  );
}
