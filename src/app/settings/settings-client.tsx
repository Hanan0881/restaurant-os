"use client";

import { useEffect, useState, type FormEvent } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faLock, faUser } from "@fortawesome/free-solid-svg-icons";
import { createClient } from "@/lib/supabase-browser";
import { useAppRole } from "@/components/app-role-context";
import { roleLabels } from "@/lib/app-roles";

export default function SettingsClient() {
  const supabase = createClient();
  const role = useAppRole();
  const [email, setEmail] = useState("Loading account…");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void supabase.auth.getUser().then(({ data, error: userError }) => {
      if (!active) return;
      setEmail(userError ? "Could not load account email" : data.user?.email || "Email unavailable");
    });
    return () => { active = false; };
  }, [supabase]);

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (password.length < 8) {
      setError("Choose a password with at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }

    setSaving(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    setPassword("");
    setConfirmPassword("");
    setMessage("Your password has been changed.");
  }

  return (
    <main className="min-h-screen px-4 py-6 text-[#28291F] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-4xl">
        <header className="mb-7">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#68733A]">Restaurant OS</p>
          <h1 className="mt-2 text-2xl font-bold sm:text-3xl">Settings</h1>
          <p className="mt-2 text-sm text-[#514F42]">Manage your sign-in account and password.</p>
        </header>

        <section className="mb-5 rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm sm:p-6">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#68733A]/15 text-[#414923]"><FontAwesomeIcon icon={faUser} /></span>
            <div>
              <h2 className="font-semibold">Account</h2>
              <p className="text-sm text-[#514F42]">Your current sign-in details</p>
            </div>
          </div>
          <dl className="mt-5 grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl bg-[#F7F3E8] p-4">
              <dt className="text-xs font-medium uppercase tracking-wide text-[#6A695A]">Email</dt>
              <dd className="mt-1 break-all text-sm font-semibold">{email}</dd>
            </div>
            <div className="rounded-xl bg-[#F7F3E8] p-4">
              <dt className="text-xs font-medium uppercase tracking-wide text-[#6A695A]">Access role</dt>
              <dd className="mt-1 text-sm font-semibold">{role === "admin" ? "Restaurant Owner · Administrator" : role ? roleLabels[role] : "Loading…"}</dd>
            </div>
          </dl>
        </section>

        <section className="rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm sm:p-6">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#68733A]/15 text-[#414923]"><FontAwesomeIcon icon={faLock} /></span>
            <div>
              <h2 className="font-semibold">Change password</h2>
              <p className="text-sm text-[#514F42]">Use at least 8 characters. You’ll stay signed in after saving.</p>
            </div>
          </div>

          {error && <p role="alert" className="mt-5 rounded-xl border border-red-700/20 bg-red-100 p-3 text-sm text-red-900">{error}</p>}
          {message && <p role="status" className="mt-5 rounded-xl border border-green-700/20 bg-green-100 p-3 text-sm text-green-900">{message}</p>}

          <form onSubmit={changePassword} className="mt-5 grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium text-[#514F42]">
              New password
              <input required minLength={8} type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-2 w-full rounded-xl border border-[#596333]/30 bg-white px-4 py-3 text-[#28291F] outline-none focus:border-[#68733A] focus:ring-2 focus:ring-[#68733A]/15" />
            </label>
            <label className="text-sm font-medium text-[#514F42]">
              Confirm new password
              <input required minLength={8} type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="mt-2 w-full rounded-xl border border-[#596333]/30 bg-white px-4 py-3 text-[#28291F] outline-none focus:border-[#68733A] focus:ring-2 focus:ring-[#68733A]/15" />
            </label>
            <div className="sm:col-span-2">
              <button disabled={saving} className="rounded-xl bg-[#596333] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#414923] disabled:cursor-wait disabled:opacity-60">
                {saving ? "Saving password…" : "Save new password"}
              </button>
            </div>
          </form>
        </section>
      </div>
    </main>
  );
}
