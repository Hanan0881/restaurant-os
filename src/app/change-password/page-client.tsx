"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "../../lib/supabase-browser";
import { useAppRole } from "../../components/app-role-context";
import { roleHome } from "../../lib/app-roles";

export default function ChangePasswordClient() {
  const supabase = createClient();
  const router = useRouter();
  const role = useAppRole();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("Use a password with at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    if (!role) {
      setError("Your staff role is still loading. Refresh the page and try again.");
      return;
    }

    setSaving(true);
    if (!passwordUpdated) {
      const { error: passwordError } = await supabase.auth.updateUser({ password });
      if (passwordError) {
        setError(passwordError.message);
        setSaving(false);
        return;
      }
      setPasswordUpdated(true);
    }

    const { error: completionError } = await supabase.rpc("complete_my_first_password_change");
    if (completionError) {
      setError(`Your password was changed, but setup could not be completed: ${completionError.message}. Submit again to finish setup.`);
      setSaving(false);
      return;
    }

    router.replace(roleHome[role]);
    router.refresh();
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F7F3E8] px-5 py-10 text-[#28291F]">
      <section className="w-full max-w-lg rounded-3xl border border-[#596333]/35 bg-[#FCFAF2] p-7 shadow-2xl sm:p-9">
        <div className="mb-7 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#596333]/30 text-2xl" aria-hidden="true">🔐</div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#6E6B58]">First sign-in setup</p>
        <h1 className="mt-2 text-2xl font-bold">Choose your own password</h1>
        <p className="mt-3 text-sm leading-6 text-[#6A695A]">Set a password only you know. You’ll use it the next time you sign in.</p>

        {error && <p role="alert" className="mt-5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-800">{error}</p>}

        <form onSubmit={savePassword} className="mt-6 space-y-4">
          <label className="block text-sm font-medium text-[#6E6B58]">
            New password
            <input required minLength={8} type="password" autoComplete="new-password" value={password} onChange={(event) => { setPassword(event.target.value); setPasswordUpdated(false); }} className="mt-2 w-full rounded-xl border border-[#596333]/40 bg-[#F7F3E8] px-4 py-3 text-white outline-none focus:border-[#99A269]" />
          </label>
          <label className="block text-sm font-medium text-[#6E6B58]">
            Confirm new password
            <input required minLength={8} type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="mt-2 w-full rounded-xl border border-[#596333]/40 bg-[#F7F3E8] px-4 py-3 text-white outline-none focus:border-[#99A269]" />
          </label>
          <p className="text-xs text-[#6A695A]/70">Use at least 8 characters.</p>
          <button disabled={saving} className="w-full rounded-xl bg-[#596333] px-5 py-3 font-semibold text-white hover:bg-[#748044] disabled:opacity-50">
            {saving ? "Saving password…" : "Save my password"}
          </button>
        </form>
      </section>
    </main>
  );
}
