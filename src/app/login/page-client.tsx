"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faEye, faEyeSlash } from "@fortawesome/free-solid-svg-icons";
import { createClient } from "../../lib/supabase-browser";
import { LOGIN_EXPAND_ID, LOGIN_REVEAL_STORAGE_KEY } from "../../components/login-reveal";
import { useRestaurantBranding } from "@/components/restaurant-branding-context";
import PandaLogo, { BambooSide, type PandaMood } from "@/components/panda-logo";

const GREEN = "#2A6342";
const THEME_CACHE = "ros-login-theme-v1:";
// Theme ka rang kitna rahe, baaki safed. 65 se bada = gehra, chhota = halka.
const TINT = 65;

type ThemeColors = { button: string; buttonText: string };

const tint = (color: string) => `color-mix(in srgb, ${color} ${TINT}%, white)`;

function cachedTheme(key: string | undefined): ThemeColors | null {
  if (!key) return null;
  try {
    const raw = localStorage.getItem(THEME_CACHE + key);
    const value = raw ? JSON.parse(raw) : null;
    return value && typeof value.button === "string" && typeof value.buttonText === "string" ? value : null;
  } catch {
    return null;
  }
}

function expandFrom(button: HTMLElement | null, cached: ThemeColors | null) {
  const r = button?.getBoundingClientRect();
  const x = r ? r.left + r.width / 2 : window.innerWidth / 2;
  const y = r ? r.top + r.height / 2 : window.innerHeight / 2;
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const size = 56;
  const startColor = button ? getComputedStyle(button).backgroundColor : GREEN;

  const wrap = document.createElement("div");
  wrap.id = LOGIN_EXPAND_ID;
  wrap.dataset.start = String(Date.now());
  wrap.setAttribute("aria-hidden", "true");
  wrap.style.cssText = "position:fixed;inset:0;z-index:2147483000;pointer-events:none;transition:opacity 500ms ease;";

  const dot = document.createElement("div");
  dot.style.cssText = `position:absolute;left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px;border-radius:50%;background-color:${startColor};transition:transform 650ms cubic-bezier(0.65,0,0.35,1),background-color 650ms ease;`;

  const spin = document.createElement("div");
  spin.style.cssText = "position:absolute;left:50%;top:50%;width:34px;height:34px;margin:-17px 0 0 -17px;border:4px solid #ffffff;border-top-color:transparent;border-radius:50%;opacity:0;transition:opacity 300ms ease,border-color 300ms ease;animation:pos-spin 0.8s linear infinite;";

  const apply = (c: ThemeColors) => {
    dot.style.backgroundColor = tint(c.button);
    spin.style.borderColor = c.button;
    spin.style.borderTopColor = "transparent";
  };

  wrap.append(dot, spin);
  document.body.appendChild(wrap);
  void dot.offsetWidth;
  dot.style.transform = `scale(${(radius * 2) / size + 2})`;
  if (cached) apply(cached);

  const onApplied = () => {
    if (!document.getElementById(LOGIN_EXPAND_ID)) { window.removeEventListener("ros-theme-applied", onApplied); return; }
    const root = document.documentElement;
    if (root.dataset.themeReady !== "1") return;
    const cs = getComputedStyle(root);
    const buttonColor = cs.getPropertyValue("--theme-button").trim();
    if (buttonColor) apply({ button: buttonColor, buttonText: cs.getPropertyValue("--theme-button-text").trim() || "#ffffff" });
  };
  window.addEventListener("ros-theme-applied", onApplied);

  window.setTimeout(() => { spin.style.opacity = "1"; }, 1500);
  window.setTimeout(() => { window.removeEventListener("ros-theme-applied", onApplied); wrap.remove(); }, 8000);
}

export default function LoginPage() {
  const router = useRouter();
  const supabase = createClient();
  const { restaurantName } = useRestaurantBranding();
  const buttonRef = useRef<HTMLButtonElement>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [focus, setFocus] = useState<"none" | "email" | "password">("none");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    router.prefetch("/");
  }, [router]);

  const mood: PandaMood = loading
    ? "happy"
    : focus === "password"
      ? showPassword ? "peek" : "hide"
      : focus === "email" ? "look" : "idle";
  const look = Math.max(-1, Math.min(1, (Math.min(email.length, 24) / 24) * 2 - 1));

  async function handleLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError("");

    let timeoutId: number | undefined;
    let ok = false;

    try {
      const timeout = new Promise<never>((_, reject) => {
        timeoutId = window.setTimeout(
          () => reject(new Error("Sign-in is taking longer than expected. Check your internet connection and try again.")),
          12000
        );
      });

      const { data: signInData, error } = await Promise.race([
        supabase.auth.signInWithPassword({ email, password }),
        timeout,
      ]);

      if (error) {
        setError(error.message);
        return;
      }

      ok = true;
      try {
        window.sessionStorage.setItem(LOGIN_REVEAL_STORAGE_KEY, "1");
      } catch {
        // Ignore storage errors if blocked by browser privacy settings.
      }
      expandFrom(buttonRef.current, cachedTheme(signInData?.user?.id) ?? cachedTheme("last"));
      router.replace("/");
    } catch (loginError) {
      setError(
        loginError instanceof Error
          ? loginError.message
          : "Could not complete sign-in. Please try again."
      );
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      if (!ok) setLoading(false);
    }
  }

  const field =
    "block rounded-2xl border-2 border-transparent bg-[#F0F0E8] px-4 pb-2 pt-2 transition focus-within:border-[#2A6342] focus-within:bg-white";
  const bare =
    "w-full bg-transparent text-base font-semibold text-[#28291F] outline-none placeholder:font-normal placeholder:text-[#28291F]/35";

  return (
    <main
      className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden text-[#28291F]"
      style={{ background: "linear-gradient(#E1F1CF, #C9E3B4)" }}
    >
      <BambooSide side="left" />
      <BambooSide side="right" />

      <div className="relative z-10 flex w-full max-w-md flex-col items-center px-4 py-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-0 h-[min(80vw,380px)] w-[min(80vw,380px)] -translate-x-1/2 rounded-full bg-white/40"
        />
        <div className="relative z-[1]">
          <PandaLogo mood={mood} look={look} />
        </div>

        <section className="relative z-10 w-full rounded-[34px] bg-[#FBFAF5] px-7 pb-8 pt-7 shadow-[0_18px_50px_rgba(30,60,30,0.18)]">
          <h1 className="mb-5 text-[26px] font-extrabold tracking-tight text-[#28291F]">{restaurantName}</h1>

          <form onSubmit={handleLogin} className="space-y-3.5">
            <div className={field}>
              <span className="block text-[11px] font-semibold text-[#28291F]/55">Email</span>
              <input
                type="email"
                aria-label="Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onFocus={() => setFocus("email")}
                onBlur={() => setFocus("none")}
                placeholder="admin@restaurant.com"
                required
                className={bare}
              />
            </div>

            <div className={`${field} relative`}>
              <span className="block text-[11px] font-semibold text-[#28291F]/55">Password</span>
              <input
                type={showPassword ? "text" : "password"}
                aria-label="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onFocus={() => setFocus("password")}
                onBlur={() => setFocus("none")}
                placeholder="Enter your password"
                required
                className={`${bare} pr-10`}
              />
              <button
                type="button"
                aria-label={showPassword ? "Hide password" : "Show password"}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-[#28291F]/55 transition hover:text-[#28291F]"
              >
                <FontAwesomeIcon icon={showPassword ? faEyeSlash : faEye} aria-hidden="true" />
              </button>
            </div>

            {error && (
              <div className="rounded-xl border border-[#c82848]/35 bg-[#c82848]/15 px-4 py-3 text-sm font-medium text-[#7a1134]">
                {error}
              </div>
            )}

            <div className="flex justify-center pb-1.5 pt-2">
              <button
                ref={buttonRef}
                type="submit"
                disabled={loading}
                style={{
                  background: "var(--theme-primary, #2A6342)",
                  color: "var(--theme-button-text, #fff)",
                  width: loading ? 56 : "100%",
                  height: 56,
                  borderRadius: loading ? 28 : 16,
                  opacity: 1,
                  boxShadow: loading ? "0 6px 16px rgba(0,0,0,0.25)" : "0 5px 0 color-mix(in srgb, var(--theme-primary, #2A6342) 65%, #000)",
                  transition: "width 0.35s cubic-bezier(0.65,0,0.35,1), border-radius 0.35s ease, box-shadow 0.2s ease, transform 0.1s ease",
                }}
                className="flex items-center justify-center text-base font-bold active:translate-y-[3px] disabled:cursor-progress"
              >
                {loading ? (
                  <span
                    aria-hidden="true"
                    className="inline-block h-6 w-6 rounded-full border-[3px] border-current border-t-transparent"
                    style={{ animation: "pos-spin 0.7s linear infinite" }}
                  />
                ) : (
                  "Login"
                )}
              </button>
            </div>
          </form>

          <p className="mt-4 text-center text-xs text-[#28291F]/55">Secure restaurant management system</p>
        </section>
      </div>
    </main>
  );
}