"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import PageHeading from "../../components/page-heading";
import { createClient } from "../../lib/supabase-browser";
import { roleLabels, type AppRole } from "../../lib/app-roles";

type StaffMember = {
  user_id: string;
  email: string;
  display_name: string | null;
  role: AppRole;
  can_manage_admins: boolean;
  must_change_password: boolean;
  assigned_at: string;
};

const supabase = createClient();

export default function StaffAccessClient() {
  const [members, setMembers] = useState<StaffMember[]>([]);
  const [currentUserId, setCurrentUserId] = useState("");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<AppRole>("waiter");
  const [canManageAdminAccounts, setCanManageAdminAccounts] = useState(false);
  const [currentCanManageAdminAccounts, setCurrentCanManageAdminAccounts] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [createLogin, setCreateLogin] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pendingRemove, setPendingRemove] = useState<StaffMember | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadMembers = useCallback(async () => {
    setLoading(true);
    const { data: userData } = await supabase.auth.getUser();
    let { data, error: queryError } = await supabase.from("staff_members")
      .select("user_id, email, display_name, role, can_manage_admins, must_change_password, assigned_at")
      .order("assigned_at", { ascending: true });
    if (queryError) {
      const fallback = await supabase.from("staff_members")
        .select("user_id, email, display_name, role, assigned_at")
        .order("assigned_at", { ascending: true });
      data = fallback.data?.map((member) => ({ ...member, can_manage_admins: member.role === "admin", must_change_password: false })) ?? null;
      queryError = fallback.error;
    }
    const { data: canManageAdmins } = await supabase.rpc("current_staff_can_manage_admins");
    setCurrentCanManageAdminAccounts(canManageAdmins === true);
    setCurrentUserId(userData.user?.id || "");
    if (queryError) setError(`Could not load staff access: ${queryError.message}`);
    else {
      setMembers((data || []) as StaffMember[]);
      setError("");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void (async () => {
      await loadMembers();
    })();
  }, [loadMembers]);

  async function saveRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");

    if (createLogin && password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    if (createLogin && password.length < 8) {
      setError("Use a password with at least 8 characters.");
      return;
    }

    setSaving(true);

    if (createLogin) {
      const { data: userData, error: userError } = await supabase.auth.getUser();
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (userError || sessionError || !userData.user || !sessionData.session) {
        setError("Your sign-in session expired. Sign in again, then retry.");
        setSaving(false);
        return;
      }

      const response = await fetch("/api/staff/create-account", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionData.session.access_token}`,
        },
        body: JSON.stringify({
          email: email.trim(),
          displayName: displayName.trim(),
          password,
          role,
          canManageAdmins: role === "admin" && canManageAdminAccounts,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (result.code === "LOGIN_ALREADY_EXISTS") {
          setCreateLogin(false);
          setPassword("");
          setConfirmPassword("");
          setNotice(`This email already has a Supabase login. I switched to existing-login mode and kept the email and role. Click “Assign role to existing login” to restore access. To remove someone completely later, use “Delete login”—that removes both restaurant access and their Supabase sign-in account.`);
          setSaving(false);
          return;
        }
        setError(result.error || "Could not create the login account.");
        setSaving(false);
        return;
      }

      setNotice(`Login created and ${roleLabels[role]} access assigned to ${email.trim()}. Give the starter password securely; they will choose a new one at first sign-in.`);
    } else {
      const { error: saveError } = await supabase.rpc("assign_staff_role", {
        p_email: email.trim(),
        p_role: role,
        p_display_name: displayName.trim() || null,
        p_can_manage_admins: role === "admin" && canManageAdminAccounts,
      });

      if (saveError) {
        setError(saveError.message);
        setSaving(false);
        return;
      }

      setNotice(`Access assigned to ${email.trim()}.`);
    }

    setEmail("");
    setDisplayName("");
    setEditingUserId(null);
    setPassword("");
    setConfirmPassword("");
    await loadMembers();
    setSaving(false);
  }

  function editRole(member: StaffMember) {
    setEmail(member.email);
    setDisplayName(member.display_name || "");
    setRole(member.role);
    setCanManageAdminAccounts(member.can_manage_admins === true);
    setCreateLogin(false);
    setEditingUserId(member.user_id);
    setError("");
    setNotice("");
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function cancelRoleEdit() {
    setEmail("");
    setDisplayName("");
    setEditingUserId(null);
  }

  function prepareCashbookLogin() {
    setEmail("");
    setDisplayName("Cashbook");
    setRole("admin");
    setCanManageAdminAccounts(false);
    setCreateLogin(true);
    setPassword("");
    setConfirmPassword("");
    setEditingUserId(null);
    setError("");
    setNotice("");
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function removeRole(member: StaffMember) {
    setError("");
    setNotice("");
    setSaving(true);
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionData.session) {
      setError("Your administrator session expired. Sign in again, then retry.");
      setSaving(false);
      setPendingRemove(null);
      return;
    }

    let response: Response;
    try {
      response = await fetch("/api/staff/remove-account", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionData.session.access_token}`,
        },
        body: JSON.stringify({ userId: member.user_id }),
      });
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setSaving(false);
      return;
    }
    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
      const message = result.error || "Could not remove the staff login.";
      await loadMembers();
      setError(message);
      setSaving(false);
      setPendingRemove(null);
      return;
    }

    setNotice(result.softDeleted
      ? `Restaurant access for ${member.email} was removed. Supabase blocked permanent deletion, so the login was disabled instead and their open sessions will return to sign-in shortly. Existing restaurant files were preserved.`
      : `The Supabase login and restaurant access for ${member.email} were deleted. Their open sessions will return to sign-in shortly.`);
    setPendingRemove(null);
    await loadMembers();
    setSaving(false);
  }

  return (
    <main className="min-h-screen bg-[#F7F3E8] p-4 text-[#28291F] sm:p-5 lg:p-8">
      <div className="mx-auto max-w-6xl">
        <PageHeading
          title="Staff Access"
          subtitle="Create a login or assign a role to an existing account."
          action={currentCanManageAdminAccounts ? <button type="button" onClick={prepareCashbookLogin} className="rounded-xl bg-[#9f1d48] px-4 py-3 text-sm font-bold text-white shadow-md transition hover:-translate-y-0.5 hover:bg-[#82163a]">+ Add Cashbook Login</button> : undefined}
        />

        <div className="mb-6 rounded-2xl border border-amber-300/20 bg-amber-300/[0.06] p-5 text-sm leading-6 text-[#E7D8C1]">
          Create a login here with an email and password, or assign a role to an account that already exists. Administrator has full access to every restaurant section and setting. New staff sign in with the starter password once, then choose their own. Creating logins requires a server-only Supabase Secret key in the app environment; never put that key in a field or browser setting marked <strong>NEXT_PUBLIC</strong>.
        </div>

        {error && <p role="alert" className="mb-5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-800">{error}</p>}
        {notice && <p role="status" className="mb-5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-4 text-sm text-emerald-800">{notice}</p>}

        <form ref={formRef} onSubmit={saveRole} className="mb-8 rounded-2xl border border-[#596333]/25 bg-[#FCFAF2] p-4 sm:p-5">
          <label className="mb-5 flex cursor-pointer items-start gap-3 text-sm text-[#E7D8C1]">
            <input type="checkbox" checked={createLogin} onChange={(event) => setCreateLogin(event.target.checked)} className="mt-1 accent-[#99A269]" />
            <span><strong className="text-white">Create a new login here</strong><span className="mt-1 block text-xs text-[#6A695A]">Turn this on to set a password for a new account. Leave it off to assign a role to an existing Supabase login. Deleting a staff login removes the account from Supabase too.</span></span>
          </label>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <label className="text-sm font-medium text-[#6E6B58]">
            Account email
            <input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="staff@example.com" className="mt-2 w-full rounded-xl border border-[#596333]/40 bg-[#F7F3E8] px-4 py-3 text-sm text-white outline-none focus:border-[#99A269]" />
          </label>
          <label className="text-sm font-medium text-[#6E6B58]">
            Name (optional)
            <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Staff name" className="mt-2 w-full rounded-xl border border-[#596333]/40 bg-[#F7F3E8] px-4 py-3 text-sm text-white outline-none focus:border-[#99A269]" />
          </label>
          <label className="text-sm font-medium text-[#6E6B58]">
            Role
            <select value={role} onChange={(event) => setRole(event.target.value as AppRole)} className="mt-2 w-full rounded-xl border border-[#596333]/40 bg-[#F7F3E8] px-4 py-3 text-sm text-white outline-none focus:border-[#99A269]">
              {currentCanManageAdminAccounts && <option value="admin">Administrator · Full access</option>}
              <option value="kitchen">Kitchen &amp; Inventory Staff</option>
              <option value="waiter">Waiter</option>
              <option value="cashier">Cashier</option>
            </select>
          </label>
          {role === "admin" && currentCanManageAdminAccounts && <label className="mt-4 flex items-start gap-3 text-sm text-[#514F42]">
            <input type="checkbox" checked={canManageAdminAccounts} onChange={(event) => setCanManageAdminAccounts(event.target.checked)} className="mt-1 accent-[#9f1d48]" />
            <span><strong>Can manage administrator access</strong><span className="mt-1 block text-xs text-[#6A695A]">Turn this off for Cashbook. They keep restaurant access but cannot change or grant Administrator roles.</span></span>
          </label>}
          {createLogin && <>
            <label className="text-sm font-medium text-[#6E6B58]">
              Password (at least 8 characters)
              <input required type="password" minLength={8} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-2 w-full rounded-xl border border-[#596333]/40 bg-[#F7F3E8] px-4 py-3 text-sm text-white outline-none focus:border-[#99A269]" />
            </label>
            <label className="text-sm font-medium text-[#6E6B58]">
              Confirm password
              <input required type="password" minLength={8} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="mt-2 w-full rounded-xl border border-[#596333]/40 bg-[#F7F3E8] px-4 py-3 text-sm text-white outline-none focus:border-[#99A269]" />
            </label>
          </>}
          </div>
          <div className="mt-5 flex flex-wrap justify-start gap-2 sm:justify-end">
            <button disabled={saving} className="rounded-xl bg-[#596333] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#748044] disabled:opacity-50">
              {saving ? (createLogin ? "Creating login…" : "Saving…") : (createLogin ? "Create login & assign role" : editingUserId ? "Update staff role" : "Assign role to existing login")}
            </button>
            {editingUserId && <button type="button" disabled={saving} onClick={cancelRoleEdit} className="rounded-xl border border-white/10 px-5 py-3 text-sm font-semibold text-[#6A695A] hover:bg-white/5">Cancel</button>}
          </div>
        </form>

        <section className="overflow-hidden rounded-2xl border border-[#596333]/25 bg-[#FCFAF2]">
          <div className="border-b border-white/5 px-5 py-4">
            <h2 className="font-bold">People with restaurant access</h2>
          </div>
          {loading ? <p className="p-6 text-sm text-[#6E6B58]/70">Loading staff…</p> : members.length === 0 ? (
            <p className="p-6 text-sm text-[#6E6B58]/70">No staff access has been assigned yet.</p>
          ) : (
            <div className="divide-y divide-white/5">
              {members.map((member) => (
                <div key={member.user_id} className="flex flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-5">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{member.display_name || member.email}</p>
                    <p className="truncate text-sm text-[#6A695A]/75">{member.email}</p>
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
                    <span className="rounded-full border border-[#6E6B58]/15 bg-[#F7F3E8] px-3 py-1.5 text-xs font-semibold text-[#6C7541]">{roleLabels[member.role]}</span>
                    {member.must_change_password && <span className="rounded-full border border-amber-300/20 bg-amber-300/10 px-3 py-1.5 text-xs font-semibold text-amber-800">Password setup pending</span>}
                    {member.user_id !== currentUserId && (member.role !== "admin" || currentCanManageAdminAccounts) && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button type="button" onClick={() => editRole(member)} className="rounded-lg border border-[#6E6B58]/20 px-3 py-2 text-xs font-semibold text-[#41412F] hover:bg-white/5">Change role</button>
                        <button type="button" onClick={() => setPendingRemove(member)} className="rounded-lg border border-red-400/20 px-3 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/10">Delete login</button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {pendingRemove && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/65 p-4 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setPendingRemove(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="remove-access-title" className="w-full max-w-sm rounded-2xl border border-[#748044]/40 bg-[#EEE8D8] p-6 shadow-2xl shadow-black/40">
            <h2 id="remove-access-title" className="text-lg font-bold text-white">Delete this person’s staff login?</h2>
            <p className="mt-2 break-all text-sm text-[#6A695A]">{pendingRemove.email}</p>
            <p className="mt-3 text-sm leading-6 text-[#6A695A]">This removes restaurant access and attempts to permanently delete their Supabase sign-in. If Supabase blocks deletion because the account owns linked files, sign-in will be disabled instead so those files stay intact. They will be signed out of the app shortly.</p>
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" disabled={saving} onClick={() => setPendingRemove(null)} className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-[#41412F] hover:bg-white/5 disabled:opacity-50">Cancel</button>
              <button type="button" disabled={saving} onClick={() => void removeRole(pendingRemove)} className="rounded-xl bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-600 disabled:opacity-60">{saving ? "Deleting login…" : "Delete login"}</button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
