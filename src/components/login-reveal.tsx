"use client";

import { useEffect, useState } from "react";

export const LOGIN_REVEAL_STORAGE_KEY = "ros-login-reveal";

export default function LoginReveal({ active }: { active: boolean }) {
  const [visible, setVisible] = useState(false);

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

    const showFrame = window.requestAnimationFrame(() => setVisible(true));
    const timer = window.setTimeout(() => setVisible(false), 1050);

    return () => {
      window.cancelAnimationFrame(showFrame);
      window.clearTimeout(timer);
    };
  }, [active]);

  if (!visible) return null;

  return (
    <div className="ros-login-reveal" aria-hidden="true">
      <div className="ros-login-curtain" />
      <div className="ros-login-sweep" />
      <div className="ros-login-orb" />
    </div>
  );
}
