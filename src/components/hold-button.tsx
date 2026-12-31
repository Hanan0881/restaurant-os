"use client";

import { useEffect, useRef, useState, type ButtonHTMLAttributes } from "react";

const HOLD_MS = 1000;

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick"> & { onComplete: () => unknown };

export default function HoldButton({ onComplete, children, style, disabled, ...rest }: Props) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const action = useRef(onComplete);

  useEffect(() => { action.current = onComplete; }, [onComplete]);

  function cancel() {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    setHolding(false);
  }

  function start() {
    if (disabled || timer.current !== undefined) return;
    setHolding(true);
    timer.current = window.setTimeout(() => {
      setHolding(false);
      navigator.vibrate?.(30);
      action.current();
    }, HOLD_MS);
  }

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => { if (disabled) cancel(); }, [disabled]);

  return (
    <button
      {...rest}
      type="button"
      disabled={disabled}
      style={{ ...style, position: "relative", overflow: "hidden", userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none", touchAction: "manipulation" }}
      onPointerDown={(e) => { if (e.button === 0) start(); }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) cancel();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          if (!e.repeat) start();
        }
      }}
      onKeyUp={(e) => { e.preventDefault(); cancel(); }}
      onBlur={cancel}
      onContextMenu={(e) => e.preventDefault()}
      // Screen reader ka click (bina mouse/keyboard ke) seedha chalta hai.
      onClick={(e) => { if (e.detail === 0) action.current(); }}
    >
      <span
        aria-hidden="true"
        style={{
          position: "absolute", inset: 0, background: "currentColor", opacity: 0.28, pointerEvents: "none",
          transformOrigin: "left", transform: `scaleX(${holding ? 1 : 0})`,
          transition: holding ? `transform ${HOLD_MS}ms linear` : "transform 180ms ease-out",
        }}
      />
      {children}
    </button>
  );
}