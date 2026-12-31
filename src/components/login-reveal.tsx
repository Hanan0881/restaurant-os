"use client";

import { useEffect } from "react";

export const LOGIN_REVEAL_STORAGE_KEY = "ros-login-reveal";
export const LOGIN_EXPAND_ID = "ros-login-expand";

export default function LoginReveal({ active }: { active: boolean }) {
  useEffect(() => {
    if (!active) return;
    let shouldReveal = false;
    try {
      shouldReveal = window.sessionStorage.getItem(LOGIN_REVEAL_STORAGE_KEY) === "1";
      if (shouldReveal) {
        window.sessionStorage.removeItem(LOGIN_REVEAL_STORAGE_KEY);
      }
    } catch {
      shouldReveal = false;
    }
    if (!shouldReveal) return;

    const el = document.getElementById(LOGIN_EXPAND_ID);
    if (!el) return;

    const root = document.documentElement;
    const started = Number(el.dataset.start || 0);
    let finished = false;

    // Theme lagne ke baad hi fade karo, taake gole ka rang sahi ho chuka ho.
    const hide = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener("ros-theme-applied", onApplied);
      const wait = Math.max(0, 700 - (Date.now() - started)) + 150;
      window.setTimeout(() => { el.style.opacity = "0"; }, wait);
      window.setTimeout(() => el.remove(), wait + 600);
    };
    const onApplied = () => { if (root.dataset.themeReady === "1") hide(); };

    if (root.dataset.themeReady === "1") hide();
    else {
      window.addEventListener("ros-theme-applied", onApplied);
      window.setTimeout(hide, 4000);
    }
  }, [active]);

  return null;
}