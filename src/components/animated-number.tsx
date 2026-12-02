"use client";

import { useEffect, useState } from "react";

export default function AnimatedNumber({
  value,
  loading = false,
  duration = 450,
  className,
}: {
  value: number | string;
  loading?: boolean;
  duration?: number;
  className?: string;
}) {
  const numericValue = typeof value === "number"
    ? value
    : Number(value.replace(/,/g, "").replace(/[^\d.-]/g, ""));
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    if (loading || !Number.isFinite(numericValue)) return;
    let frame = 0;
    let startTime = 0;
    const step = (now: number) => {
      if (!startTime) startTime = now;
      const progress = Math.min((now - startTime) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(numericValue * eased));
      if (progress < 1) frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [duration, loading, numericValue]);

  if (loading) return <span className={className}>—</span>;
  if (!Number.isFinite(numericValue)) return <span className={className}>{value}</span>;

  const prefix = typeof value === "string" ? value.match(/^[^\d-]*/)?.[0] || "" : "";
  const suffix = typeof value === "string" ? value.match(/[^\d]*$/)?.[0] || "" : "";
  return <span className={className}>{prefix}{display.toLocaleString("en-PK")}{suffix}</span>;
}
