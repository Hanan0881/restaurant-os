"use client";

import { useEffect } from "react";

const SELECTOR = ".pos-page [data-pos-menu-card] .pos-product-details button";
const RANGE = 90;

export default function MagneticAdd() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const offsets = new WeakMap<HTMLElement, { x: number; y: number }>();
    const move = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        document.querySelectorAll<HTMLElement>(SELECTOR).forEach((button) => {
          const old = offsets.get(button) || { x: 0, y: 0 };
          const box = button.getBoundingClientRect();
          const dx = event.clientX - (box.left - old.x + box.width / 2);
          const dy = event.clientY - (box.top - old.y + box.height / 2);
          const pull = Math.max(0, 1 - Math.hypot(dx, dy) / RANGE);
          const next = { x: dx * pull * 0.5, y: dy * pull * 0.5 };
          offsets.set(button, next);
          button.style.translate = pull ? `${next.x}px ${next.y}px` : "";
        });
      });
    };
    window.addEventListener("pointermove", move);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("pointermove", move); };
  }, []);
  return null;
}