"use client";

import { useEffect, useState } from "react";

/** Splits a formatted value into prefix + number + suffix so formatting survives the count-up. */
function parseValue(value: number | string) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? { prefix: "", suffix: "", target: value } : null;
  }

  const match = value.match(/^([^\d-]*)(-?[\d,]+(?:\.\d+)?)([^\d]*)$/);
  if (!match) return null;

  const target = Number(match[2].replace(/,/g, ""));
  if (!Number.isFinite(target)) return null;

  return { prefix: match[1], suffix: match[3], target };
}

export default function AnimatedNumber({
  value,
  loading = false,
  duration = 900,
  className,
}: {
  value: number | string;
  loading?: boolean;
  duration?: number;
  className?: string;
}) {
  const parsed = parseValue(value);
  const target = parsed?.target;
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    if (loading || target === undefined) return;
    let frame = 0;
    let startTime = 0;
    const step = (now: number) => {
      if (!startTime) startTime = now;
      const progress = Math.min((now - startTime) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(target * eased));
      if (progress < 1) frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [duration, loading, target]);

  if (loading) return <span className={className}>—</span>;
  if (!parsed) return <span className={className}>{value}</span>;

  return (
    <span className={className}>
      {parsed.prefix}
      {display.toLocaleString("en-PK")}
      {parsed.suffix}
    </span>
  );
}
