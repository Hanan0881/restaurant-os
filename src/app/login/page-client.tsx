"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faUtensils } from "@fortawesome/free-solid-svg-icons";
import { createClient } from "../../lib/supabase-browser";
import { LOGIN_REVEAL_STORAGE_KEY } from "../../components/login-reveal";
import { useRestaurantBranding } from "@/components/restaurant-branding-context";

export default function LoginPage() {
  const router = useRouter();
  const supabase = createClient();
  const { restaurantName } = useRestaurantBranding();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError("");

    let timeoutId: number | undefined;

    try {
      const timeout = new Promise<never>((_, reject) => {
        timeoutId = window.setTimeout(
          () => reject(new Error("Sign-in is taking longer than expected. Check your internet connection and try again.")),
          12000
        );
      });

      const { error } = await Promise.race([
        supabase.auth.signInWithPassword({ email, password }),
        timeout,
      ]);

      if (error) {
        setError(error.message);
        return;
      }

      try {
        window.sessionStorage.setItem(LOGIN_REVEAL_STORAGE_KEY, "1");
      } catch {
        // Ignore storage errors if blocked by browser privacy settings.
      }
      router.replace("/");
    } catch (loginError) {
      setError(
        loginError instanceof Error
          ? loginError.message
          : "Could not complete sign-in. Please try again."
      );
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-5 py-10 text-[#240c16]">
      <section className="ros-glass-card w-full max-w-md rounded-3xl p-8 shadow-2xl">
        <div className="mb-8 text-center">
          <div className="ros-pulse-logo mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-[#e84c7a] to-[#9f1d48] text-2xl text-white shadow-lg shadow-[#9f1d48]/35">
            <FontAwesomeIcon icon={faUtensils} aria-hidden="true" />
          </div>

          <h1 className="text-3xl font-bold tracking-tight text-[#240c16]">
            {restaurantName}
          </h1>

          <p className="mt-2 text-sm text-[#240c16]/65">
            Sign in to manage your restaurant
          </p>
        </div>

        <form onSubmit={handleLogin} className="space-y-5">
          <div>
            <label className="mb-2 block text-sm font-semibold text-[#240c16]/80">
              Email Address
            </label>

            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@restaurant.com"
              required
              className="w-full rounded-xl border border-white/85 bg-white/65 px-4 py-3 text-sm text-[#240c16] outline-none backdrop-blur-md transition placeholder:text-[#240c16]/45 focus:border-[#d93b6b]/70 focus:bg-white/85"
            />
          </div>

          <div>
            <label className="mb-2 block text-sm font-semibold text-[#240c16]/80">
              Password
            </label>

            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              required
              className="w-full rounded-xl border border-white/85 bg-white/65 px-4 py-3 text-sm text-[#240c16] outline-none backdrop-blur-md transition placeholder:text-[#240c16]/45 focus:border-[#d93b6b]/70 focus:bg-white/85"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-[#c82848]/35 bg-[#c82848]/15 px-4 py-3 text-sm font-medium text-[#7a1134]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-gradient-to-r from-[#e84c7a] to-[#9f1d48] px-4 py-3.5 text-sm font-semibold text-white shadow-lg shadow-[#9f1d48]/35 transition hover:-translate-y-0.5 hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? "Signing in..." : "Sign In"}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-[#240c16]/55">
          Secure restaurant management system
        </p>
      </section>
    </main>
  );
}
