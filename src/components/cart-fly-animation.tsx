"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";

type CartFlight = {
  id: number;
  startX: number;
  startY: number;
  midX: number;
  midY: number;
  endX: number;
  endY: number;
  imageUrl: string | null;
  label: string;
};

function CartFlyLayer({ flights, durationMs }: { flights: CartFlight[]; durationMs: number }) {
  if (typeof document === "undefined" || flights.length === 0) return null;

  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-[120] overflow-hidden" aria-hidden="true">
      {flights.map((flight) => <div
        key={flight.id}
        className="cart-fly-arc absolute flex h-12 w-12 items-center justify-center overflow-hidden rounded-xl border-2 border-white bg-[#FCFAF2] shadow-xl"
        style={{
          left: flight.startX,
          top: flight.startY,
          "--cart-fly-mid-x": `${flight.midX}px`,
          "--cart-fly-mid-y": `${flight.midY}px`,
          "--cart-fly-end-x": `${flight.endX}px`,
          "--cart-fly-end-y": `${flight.endY}px`,
          "--cart-fly-duration": `${durationMs}ms`,
        } as CSSProperties}
      >
        {flight.imageUrl
          ? <img src={flight.imageUrl} alt="" className="h-full w-full object-cover" />
          : <span className="text-2xl">🍽️</span>}
        <span className="sr-only">Adding {flight.label} to cart</span>
      </div>)}
    </div>,
    document.body
  );
}

export function useCartFlyAnimation(targetRef: RefObject<HTMLElement | null>, durationMs = 720) {
  const [flights, setFlights] = useState<CartFlight[]>([]);
  const nextIdRef = useRef(0);
  const timersRef = useRef<number[]>([]);

  useEffect(() => () => timersRef.current.forEach(window.clearTimeout), []);

  const flyToCart = useCallback((source: HTMLElement | null, imageUrl: string | null, label: string) => {
    const target = targetRef.current;
    if (!source || !target || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const from = source.getBoundingClientRect();
    const to = target.getBoundingClientRect();
    if (!from.width || !from.height || !to.width || !to.height) return;

    const startX = from.left + from.width / 2 - 24;
    const startY = from.top + from.height / 2 - 24;
    const endX = to.left + to.width / 2 - startX - 24;
    const endY = to.top + to.height / 2 - startY - 24;
    const id = ++nextIdRef.current;
    setFlights((current) => [...current, {
      id,
      startX,
      startY,
      midX: endX * 0.52,
      midY: endY * 0.52 - Math.min(110, window.innerHeight * 0.16),
      endX,
      endY,
      imageUrl,
      label,
    }]);
    const timer = window.setTimeout(() => {
      setFlights((current) => current.filter((flight) => flight.id !== id));
      timersRef.current = timersRef.current.filter((timerId) => timerId !== timer);
    }, durationMs + 40);
    timersRef.current.push(timer);
  }, [durationMs, targetRef]);

  return { flyToCart, cartFlyLayer: <CartFlyLayer flights={flights} durationMs={durationMs} /> };
}
