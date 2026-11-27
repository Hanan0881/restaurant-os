"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "../../lib/supabase-browser";

export default function LoginPage() {
  const router = useRouter();
  const supabase = createClient();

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
    <main className="flex min-h-screen items-center justify-center bg-[#F7F3E8] px-5 py-10 text-[#28291F]">
      <div className="w-full max-w-md rounded-3xl border border-[#596333]/40 bg-[#FCFAF2] p-8 shadow-2xl">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#596333] text-3xl">
            🍽️
          </div>

          <h1 className="text-3xl font-bold tracking-tight">
            Restaurant OS
          </h1>

          <p className="mt-2 text-sm text-[#6E6B58]">
            Sign in to manage your restaurant
          </p>
        </div>

        <form onSubmit={handleLogin} className="space-y-5">
          <div>
            <label className="mb-2 block text-sm font-medium">
              Email Address
            </label>

            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@restaurant.com"
              required
              className="w-full rounded-xl border border-[#596333]/50 bg-[#F7F3E8] px-4 py-3 text-white outline-none transition focus:border-[#99A269] focus:ring-2 focus:ring-[#99A269]/20"
            />
          </div>

          <div>
            <label className="mb-2 block text-sm font-medium">
              Password
            </label>

            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              required
              className="w-full rounded-xl border border-[#596333]/50 bg-[#F7F3E8] px-4 py-3 text-white outline-none transition focus:border-[#99A269] focus:ring-2 focus:ring-[#99A269]/20"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-[#596333] px-4 py-3 font-semibold text-white transition hover:bg-[#99A269] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? "Signing in..." : "Sign In"}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-[#6E6B58]/70">
          Secure restaurant management system
        </p>
      </div>
    </main>
  );
}
