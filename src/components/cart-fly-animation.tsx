"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useRestaurantBranding } from "@/components/restaurant-branding-context";

const ITEM_SIZE = 90;
const BAG_WIDTH = 150;
const BAG_HEIGHT = 170;
const ITEM_REST_TOP = -26;
const ITEM_REST_CENTER_Y = ITEM_REST_TOP + ITEM_SIZE / 2 - BAG_HEIGHT / 2;

type ItemFlight = {
  id: number;
  startX: number;
  startY: number;
  midX: number;
  midY: number;
  endX: number;
  endY: number;
  s0: number;
  imageUrl: string | null;
  label: string;
};

type Drop = { id: number; imageUrl: string | null };

type BagFlight = {
  id: number;
  x: number;
  y: number;
  midX: number;
  midY: number;
  endX: number;
  endY: number;
  name: string;
  count: number;
  drops: Drop[];
  phase: "load" | "leave";
};

type LoadingBag = {
  id: number;
  centerX: number;
  centerY: number;
  leaveTimer: number;
};

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function BagName({ name }: { name: string }) {
  const nameRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const text = nameRef.current;
    const box = text?.parentElement;
    if (!text || !box) return;
    const fit = () => {
      text.style.fontSize = "20px";
      const available = box.clientWidth;
      const needed = text.offsetWidth;
      if (!available || !needed) return;
      text.style.fontSize = `${Math.max(7, Math.min(30, (20 * available) / needed))}px`;
    };
    fit();
    let cancelled = false;
    document.fonts?.ready.then(() => { if (!cancelled) fit(); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [name]);

  return <span ref={nameRef} className="cart-bag__name">{name}</span>;
}

function Thumb({ imageUrl }: { imageUrl: string | null }) {
  return imageUrl
    ? <img src={imageUrl} alt="" />
    : <span className="cart-thumb-emoji">{"\u{1F37D}\uFE0F"}</span>;
}

function CartFlyLayer({ items, bags, itemMs, dropMs, leaveMs }: { items: ItemFlight[]; bags: BagFlight[]; itemMs: number; dropMs: number; leaveMs: number }) {
  if (typeof document === "undefined" || (items.length === 0 && bags.length === 0)) return null;

  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-[120] overflow-hidden" aria-hidden="true">
      {bags.map((bag) => <div
        key={bag.id}
        className={`cart-bag ${bag.phase === "leave" ? "cart-bag--leave" : "cart-bag--load"}`}
        style={{
          left: bag.x,
          top: bag.y,
          width: BAG_WIDTH,
          height: BAG_HEIGHT,
          "--cart-bag-mid-x": `${bag.midX}px`,
          "--cart-bag-mid-y": `${bag.midY}px`,
          "--cart-bag-end-x": `${bag.endX}px`,
          "--cart-bag-end-y": `${bag.endY}px`,
          "--cart-bag-leave-duration": `${leaveMs}ms`,
          "--cart-bag-bump-delay": `${itemMs + Math.round(dropMs * 0.45)}ms`,
        } as CSSProperties}
      >
        <div className="cart-bag__shell">
          <span className="cart-bag__handle" />
          <span className="cart-bag__back" />
          {bag.drops.map((drop) => <span
            key={drop.id}
            className="cart-bag__item"
            style={{ "--cart-item-drop-ms": `${dropMs}ms` } as CSSProperties}
          >
            <Thumb imageUrl={drop.imageUrl} />
          </span>)}
          <div key={bag.count} className="cart-bag__front">
            {bag.name && <div className="cart-bag__label"><BagName name={bag.name} /></div>}
          </div>
        </div>
      </div>)}
      {items.map((flight) => <div
        key={flight.id}
        className="cart-item-fly"
        style={{
          left: flight.startX,
          top: flight.startY,
          "--cart-item-s0": flight.s0,
          "--cart-item-mid-x": `${flight.midX}px`,
          "--cart-item-mid-y": `${flight.midY}px`,
          "--cart-item-end-x": `${flight.endX}px`,
          "--cart-item-end-y": `${flight.endY}px`,
          "--cart-item-ms": `${itemMs}ms`,
        } as CSSProperties}
      >
        <Thumb imageUrl={flight.imageUrl} />
        <span className="sr-only">Adding {flight.label} to cart</span>
      </div>)}
    </div>,
    document.body
  );
}

export function useCartFlyAnimation(targetRef: RefObject<HTMLElement | null>, durationMs = 2400) {
  const { restaurantName: brandName } = useRestaurantBranding();
  const [items, setItems] = useState<ItemFlight[]>([]);
  const [bags, setBags] = useState<BagFlight[]>([]);
  const nextIdRef = useRef(0);
  const timersRef = useRef<number[]>([]);
  const loadingBagRef = useRef<LoadingBag | null>(null);

  const itemMs = Math.round(durationMs * 0.33);
  const dropMs = Math.round(durationMs * 0.2);
  const holdMs = Math.round(durationMs * 0.17);
  const leaveMs = Math.max(400, durationMs - itemMs - dropMs - holdMs);

  useEffect(() => () => {
    timersRef.current.forEach((timer) => window.clearTimeout(timer));
  }, []);

  const schedule = useCallback((fn: () => void, ms: number) => {
    const timer = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((timerId) => timerId !== timer);
      fn();
    }, ms);
    timersRef.current.push(timer);
    return timer;
  }, []);

  const cancel = useCallback((timer: number) => {
    window.clearTimeout(timer);
    timersRef.current = timersRef.current.filter((timerId) => timerId !== timer);
  }, []);

  const departBag = useCallback((bagId: number) => {
    if (loadingBagRef.current?.id === bagId) loadingBagRef.current = null;
    setBags((current) => current.map((bag) => (bag.id === bagId ? { ...bag, phase: "leave" } : bag)));
    schedule(() => setBags((current) => current.filter((bag) => bag.id !== bagId)), leaveMs + 80);
  }, [leaveMs, schedule]);

  const flyToCart = useCallback((source: HTMLElement | null, imageUrl: string | null, label: string, restaurantName?: string) => {
    const target = targetRef.current;
    if (!source || !target || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const from = source.getBoundingClientRect();
    const to = target.getBoundingClientRect();
    if (!from.width || !from.height || !to.width || !to.height) return;

    const sourceX = from.left + from.width / 2;
    const sourceY = from.top + from.height / 2;
    const targetX = to.left + to.width / 2;
    const targetY = to.top + to.height / 2;
    const name = (restaurantName || brandName || "").trim();
    const holdTotal = itemMs + dropMs + holdMs;

    const loading = loadingBagRef.current;
    let bagId: number;
    let bagCenterX: number;
    let bagCenterY: number;

    if (loading) {
      bagId = loading.id;
      bagCenterX = loading.centerX;
      bagCenterY = loading.centerY;
      cancel(loading.leaveTimer);
      loading.leaveTimer = schedule(() => departBag(bagId), holdTotal);
      setBags((current) => current.map((bag) => (bag.id === bagId ? { ...bag, count: bag.count + 1 } : bag)));
    } else {
      bagCenterX = clamp(window.innerWidth / 2, BAG_WIDTH / 2 + 8, window.innerWidth - BAG_WIDTH / 2 - 8);
      bagCenterY = clamp(window.innerHeight / 2, BAG_HEIGHT / 2 + 8, window.innerHeight - BAG_HEIGHT / 2 - 8);
      const endX = targetX - bagCenterX;
      const endY = targetY - bagCenterY;
      bagId = ++nextIdRef.current;
      const newId = bagId;
      setBags((current) => [...current, {
        id: newId,
        x: bagCenterX - BAG_WIDTH / 2,
        y: bagCenterY - BAG_HEIGHT / 2,
        midX: endX * 0.5,
        midY: endY * 0.5 - Math.min(140, window.innerHeight * 0.18),
        endX,
        endY,
        name,
        count: 1,
        drops: [],
        phase: "load",
      }]);
      loadingBagRef.current = {
        id: newId,
        centerX: bagCenterX,
        centerY: bagCenterY,
        leaveTimer: schedule(() => departBag(newId), holdTotal),
      };
    }

    const itemEndX = bagCenterX - sourceX;
    const itemEndY = bagCenterY + ITEM_REST_CENTER_Y - sourceY;
    const itemId = ++nextIdRef.current;
    const s0 = clamp(Math.min(from.width, from.height) / ITEM_SIZE, 0.45, 1.15);
    const dropBagId = bagId;

    setItems((current) => [...current, {
      id: itemId,
      startX: sourceX - ITEM_SIZE / 2,
      startY: sourceY - ITEM_SIZE / 2,
      midX: itemEndX * 0.5,
      midY: itemEndY * 0.5 - Math.min(120, window.innerHeight * 0.16),
      endX: itemEndX,
      endY: itemEndY,
      s0,
      imageUrl,
      label,
    }]);

    schedule(() => {
      setItems((current) => current.filter((flight) => flight.id !== itemId));
      setBags((current) => current.map((bag) => (
        bag.id === dropBagId && bag.phase === "load"
          ? { ...bag, drops: [...bag.drops, { id: itemId, imageUrl }] }
          : bag
      )));
    }, itemMs);
  }, [brandName, cancel, departBag, dropMs, holdMs, itemMs, schedule, targetRef]);

  return { flyToCart, cartFlyLayer: <CartFlyLayer items={items} bags={bags} itemMs={itemMs} dropMs={dropMs} leaveMs={leaveMs} /> };
}