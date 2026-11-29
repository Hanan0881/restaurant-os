"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "../lib/supabase-browser";
import { canAccessPath, roleHome, type AppRole } from "../lib/app-roles";
import AppSidebar from "./app-sidebar";
import { AppRoleProvider } from "./app-role-context";

type StaffProfile = {
  role: AppRole;
  email: string;
  display_name: string | null;
  must_change_password: boolean;
};

function withTimeout<T>(request: PromiseLike<T>, milliseconds: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeoutId = window.setTimeout(() => reject(new Error(message)), milliseconds);
    Promise.resolve(request).then(resolve, reject).finally(() => window.clearTimeout(timeoutId));
  });
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<StaffProfile | null>(null);
  const [accessError, setAccessError] = useState("");

  useEffect(() => {
    let active = true;
    let checkingSession = false;

    async function checkSession() {
      if (checkingSession) return;
      checkingSession = true;
      try {
      if (pathname.startsWith("/guest/")) {
        setAuthReady(true);
        return;
      }
      const { data, error } = await withTimeout(
        supabase.auth.getUser(),
        10000,
        "Supabase did not respond in time. Check the phone’s internet connection and try again."
      );
      if (!active) return;

      if (error || !data.user) {
        setProfile(null);
        setAccessError("");
        await supabase.auth.signOut({ scope: "local" });
        if (!active) return;
        setAuthReady(true);
        if (pathname !== "/login") router.replace("/login");
        return;
      }

      let { data: staff, error: staffError } = await withTimeout(supabase
        .from("staff_members")
        .select("role, email, display_name, must_change_password")
        .eq("user_id", data.user.id)
        .maybeSingle(), 10000, "Supabase did not respond in time while checking staff access. Check the phone’s internet connection and try again.");

      if (staffError?.message.includes("must_change_password")) {
        const fallback = await withTimeout(supabase
          .from("staff_members")
          .select("role, email, display_name")
          .eq("user_id", data.user.id)
          .maybeSingle(), 10000, "Supabase did not respond in time while checking staff access. Check the phone’s internet connection and try again.");
        staff = fallback.data ? { ...fallback.data, must_change_password: false } : null;
        staffError = fallback.error;
      }

      if (!active) return;
      if (staffError) {
        setProfile(null);
        setAccessError(`Could not load your access role: ${staffError.message}`);
        setAuthReady(true);
        return;
      }
      if (!staff || !["admin", "kitchen", "waiter", "cashier"].includes(staff.role)) {
        setProfile(null);
        setAccessError("");
        await supabase.auth.signOut({ scope: "local" });
        if (!active) return;
        setAuthReady(true);
        router.replace("/login");
        return;
      }

      const nextProfile = { ...staff, must_change_password: Boolean(staff.must_change_password) } as StaffProfile;
      setProfile(nextProfile);
      setAccessError("");
      if (nextProfile.must_change_password && pathname !== "/change-password") {
        router.replace("/change-password");
      } else if (!nextProfile.must_change_password && pathname === "/change-password") {
        router.replace(roleHome[nextProfile.role]);
      } else if (pathname === "/login") {
        router.replace(roleHome[nextProfile.role]);
      } else if (!canAccessPath(nextProfile.role, pathname)) {
        router.replace(roleHome[nextProfile.role]);
      }
      setAuthReady(true);
      } catch (checkError) {
        if (!active) return;
        setProfile(null);
        setAccessError(checkError instanceof Error
          ? checkError.message
          : "Could not verify sign-in and staff access. Check the internet connection and try again.");
        setAuthReady(true);
      } finally {
        checkingSession = false;
      }
    }

    void checkSession();

    const { data: authListener } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        setProfile(null);
        setAccessError("");
        setAuthReady(false);
        if (!pathname.startsWith("/guest/")) router.replace("/login");
      }
    });

    const recheckAccess = () => {
      if (document.visibilityState === "visible") void checkSession();
    };
    const accessCheckInterval = pathname !== "/login" && !pathname.startsWith("/guest/")
      ? window.setInterval(recheckAccess, 15000)
      : null;
    window.addEventListener("focus", recheckAccess);
    document.addEventListener("visibilitychange", recheckAccess);

    return () => {
      active = false;
      if (accessCheckInterval) window.clearInterval(accessCheckInterval);
      window.removeEventListener("focus", recheckAccess);
      document.removeEventListener("visibilitychange", recheckAccess);
      authListener.subscription.unsubscribe();
    };
  }, [pathname, router, supabase]);

  if (pathname === "/login") return <>{children}</>;
  if (pathname.startsWith("/guest/")) return <>{children}</>;

  if (!authReady) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F7F3E8] text-[#28291F]">
        <p className="text-sm text-[#6E6B58]">Checking sign-in and staff access…</p>
      </main>
    );
  }

  if (!profile) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F7F3E8] px-5 text-[#28291F]">
        <div className="max-w-lg rounded-2xl border border-[#596333]/35 bg-[#FCFAF2] p-6 text-center">
          <h1 className="text-xl font-bold">{accessError ? "Could not verify restaurant access" : "Restaurant access is not assigned"}</h1>
          <p className="mt-3 text-sm leading-6 text-[#6E6B58]">{accessError || "Ask the administrator to assign your staff role."}</p>
          <button
            type="button"
            onClick={async () => {
              if (accessError) {
                window.location.reload();
                return;
              }
              await supabase.auth.signOut({ scope: "local" });
              router.replace("/login");
            }}
            className="mt-5 rounded-xl bg-[#596333] px-5 py-3 text-sm font-semibold hover:bg-[#748044]"
          >
            {accessError ? "Try again" : "Return to sign in"}
          </button>
        </div>
      </main>
    );
  }

  if (profile.must_change_password && pathname !== "/change-password") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F7F3E8] text-sm text-[#6E6B58]">
        Taking you to the required password setup…
      </main>
    );
  }

  if (!canAccessPath(profile.role, pathname)) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F7F3E8] text-sm text-[#6E6B58]">
        Opening your staff workspace…
      </main>
    );
  }

  return (
    <AppRoleProvider role={profile.role}>
      {pathname === "/" ? children : (
        <div className="flex min-h-screen flex-col bg-[#F7F3E8] lg:flex-row">
          <AppSidebar role={profile.role} email={profile.email} displayName={profile.display_name} />
          <div className="min-w-0 flex-1">{children}</div>
        </div>
      )}
    </AppRoleProvider>
  );
}
