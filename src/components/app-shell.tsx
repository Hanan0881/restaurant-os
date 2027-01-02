"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "../lib/supabase-browser";
import { canAccessPath, roleHome, type AppRole } from "../lib/app-roles";
import AppSidebar from "./app-sidebar";
import { AppRoleProvider } from "./app-role-context";
import LoginReveal from "./login-reveal";
import WaiterActivityNotifications from "./waiter-activity-notifications";
import KitchenActivityNotifications from "./kitchen-activity-notifications";

type StaffProfile = {
  userId: string;
  role: AppRole;
  isRestaurantOwner: boolean;
  email: string;
  display_name: string | null;
  can_manage_admins: boolean;
  is_super_admin: boolean;
  must_change_password: boolean;
};

function withTimeout<T>(request: PromiseLike<T>, milliseconds: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeoutId = window.setTimeout(() => reject(new Error(message)), milliseconds);
    Promise.resolve(request).then(resolve, reject).finally(() => window.clearTimeout(timeoutId));
  });
}

const PROFILE_CACHE_KEY = "ros-staff-profile-v1";
const CACHEABLE_ROLES = ["admin", "kitchen", "waiter", "cashier"];

// Phone par save ki hui profile sirf screen dikhane ke liye hai (offline start).
// Asli permission server (RLS) hi check karta hai.
function readCachedProfile(): StaffProfile | null {
  try {
    const raw = window.localStorage.getItem(PROFILE_CACHE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<StaffProfile> | null;
    if (!v || typeof v.userId !== "string" || typeof v.email !== "string" || !CACHEABLE_ROLES.includes(v.role as string)) return null;
    return {
      userId: v.userId,
      role: v.role as AppRole,
      isRestaurantOwner: Boolean(v.isRestaurantOwner),
      email: v.email,
      display_name: typeof v.display_name === "string" ? v.display_name : null,
      can_manage_admins: Boolean(v.can_manage_admins),
      is_super_admin: Boolean(v.is_super_admin),
      must_change_password: Boolean(v.must_change_password),
    };
  } catch {
    return null;
  }
}

function writeCachedProfile(profile: StaffProfile) {
  try {
    window.localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(profile));
  } catch {
    // Storage blocked ya full: app bina cache ke bhi chalti hai.
  }
}

function clearCachedProfile() {
  try {
    window.localStorage.removeItem(PROFILE_CACHE_KEY);
  } catch {
    // ignore
  }
}

function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return String(e ?? "");
}

// Sirf internet ki dikkat (na ki asli "session galat hai" jawab).
function isNetworkFailure(e: unknown): boolean {
  const info = e as { status?: number; name?: string } | null;
  if (info?.name === "AuthRetryableFetchError") return true;
  if (typeof info?.status === "number" && info.status >= 500) return true;
  if (typeof info?.status === "number" && info.status >= 400) return false;
  return /failed to fetch|load failed|network|fetch|abort|timeout|did not respond/i.test(errorText(e));
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const currentPathRef = useRef(pathname);
  useEffect(() => {
    currentPathRef.current = pathname;
  }, [pathname]);
  const isGuestRoute = pathname.startsWith("/guest/");
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<StaffProfile | null>(null);
  const profileRef = useRef<StaffProfile | null>(null);
  const [accessError, setAccessError] = useState("");

  useEffect(() => {
    let active = true;
    let checkingSession = false;
    let queuedAuthCheck = false;
    let authEventVersion = 0;

    async function verifySession(version: number) {
      const isCurrent = () => active && version === authEventVersion;
      let verifiedUserId: string | null = null;
      // Internet na ho to phone mein save ki hui profile se app kholo.
      const useCachedProfile = () => {
        const cached = readCachedProfile();
        if (!cached || (verifiedUserId && cached.userId !== verifiedUserId)) return false;
        profileRef.current = cached;
        setProfile(cached);
        setAccessError("");
        setAuthReady(true);
        return true;
      };
      try {
        if (isGuestRoute) {
          setAuthReady(true);
          return;
        }
        const { data, error } = await withTimeout(
          supabase.auth.getUser(),
          10000,
          "Supabase did not respond in time. Check the phone’s internet connection and try again."
        );
        if (!isCurrent()) return;

        if ((error || !data.user) && profileRef.current) {
          const info = error as { status?: number; name?: string } | null;
          const definite = !error || info?.status === 401 || info?.status === 403 || info?.name === "AuthSessionMissingError";
          if (!definite) return;
        }
        if (error && !data.user && !profileRef.current && isNetworkFailure(error)) {
          // Internet nahi: logout mat karo, session phone mein rehne do.
          if (useCachedProfile()) return;
          setProfile(null);
          setAccessError("No internet, and this phone has no saved sign-in to open offline. Connect to the internet and tap Try again.");
          setAuthReady(true);
          return;
        }
        if (error || !data.user) {
          profileRef.current = null;
          setProfile(null);
          setAccessError("");
          clearCachedProfile();
          await supabase.auth.signOut({ scope: "local" });
          if (!isCurrent()) return;
          setAuthReady(true);
          if (currentPathRef.current !== "/login") router.replace("/login");
          return;
        }
        verifiedUserId = data.user.id;

        if (profileRef.current && profileRef.current.userId !== data.user.id) {
          profileRef.current = null;
          setProfile(null);
          setAccessError("");
          setAuthReady(false);
        }

        let { data: staff, error: staffError } = await withTimeout(supabase
          .from("staff_members")
          .select("role, email, display_name, can_manage_admins, is_super_admin, must_change_password")
          .eq("user_id", data.user.id)
          .maybeSingle(), 10000, "Supabase did not respond in time while checking staff access. Check the phone’s internet connection and try again.");

        if (staffError?.message.includes("must_change_password")) {
          const fallback = await withTimeout(supabase
            .from("staff_members")
            .select("role, email, display_name, can_manage_admins, is_super_admin")
            .eq("user_id", data.user.id)
            .maybeSingle(), 10000, "Supabase did not respond in time while checking staff access. Check the phone’s internet connection and try again.");
          staff = fallback.data ? { ...fallback.data, can_manage_admins: fallback.data.role === "admin", is_super_admin: false, must_change_password: false } : null;
          staffError = fallback.error;
        }

        if (!isCurrent()) return;
        if (staffError) {
          if (profileRef.current) return;
          if (isNetworkFailure(staffError) && useCachedProfile()) return;
          profileRef.current = null;
          setProfile(null);
          setAccessError(`Could not load your access role: ${staffError.message}`);
          setAuthReady(true);
          return;
        }
        if (!staff || !["admin", "owner", "kitchen", "waiter", "cashier"].includes(staff.role)) {
          profileRef.current = null;
          setProfile(null);
          setAccessError("");
          clearCachedProfile();
          await supabase.auth.signOut({ scope: "local" });
          if (!isCurrent()) return;
          setAuthReady(true);
          router.replace("/login");
          return;
        }

        const nextProfile = {
          ...staff,
          userId: data.user.id,
          role: (staff.role === "owner" ? "admin" : staff.role) as AppRole,
          isRestaurantOwner: staff.role === "owner",
          can_manage_admins: Boolean(staff.can_manage_admins),
          is_super_admin: Boolean(staff.is_super_admin),
          must_change_password: Boolean(staff.must_change_password),
        } as StaffProfile;
        profileRef.current = nextProfile;
        writeCachedProfile(nextProfile);
        setProfile(nextProfile);
        setAccessError("");
        setAuthReady(true);
      } catch (checkError) {
        if (!isCurrent()) return;
        if (profileRef.current) return;
        if (isNetworkFailure(checkError) && useCachedProfile()) return;
        profileRef.current = null;
        setProfile(null);
        setAccessError(checkError instanceof Error
          ? checkError.message
          : "Could not verify sign-in and staff access. Check the internet connection and try again.");
        setAuthReady(true);
      }
    }

    async function checkSession(recheckWhenBusy = false) {
      if (checkingSession) {
        queuedAuthCheck ||= recheckWhenBusy;
        return;
      }
      checkingSession = true;
      try {
        do {
          queuedAuthCheck = false;
          await verifySession(authEventVersion);
        } while (active && queuedAuthCheck);
      } finally {
        checkingSession = false;
        if (active && queuedAuthCheck) void checkSession(true);
      }
    }

    void checkSession();

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        clearCachedProfile();
        authEventVersion += 1;
        queuedAuthCheck = false;
        profileRef.current = null;
        setProfile(null);
        setAccessError("");
        setAuthReady(false);
        if (!currentPathRef.current.startsWith("/guest/")) router.replace("/login");
      } else if (event === "SIGNED_IN") {
        authEventVersion += 1;
        const sameUser = Boolean(profileRef.current && session?.user.id === profileRef.current.userId);
        if (!sameUser) {
          profileRef.current = null;
          setProfile(null);
          setAccessError("");
          setAuthReady(false);
        }
        window.setTimeout(() => void checkSession(true), 0);
      }
    });

    const recheckAccess = () => {
      if (document.visibilityState === "visible") void checkSession();
    };
    const accessCheckInterval = !isGuestRoute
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
  }, [isGuestRoute, router, supabase]);

  useEffect(() => {
    if (!authReady || !profile || isGuestRoute) return;
    if (profile.must_change_password && pathname !== "/change-password") {
      router.replace("/change-password");
    } else if (!profile.must_change_password && pathname === "/change-password") {
      router.replace(roleHome[profile.role]);
    } else if (pathname === "/login") {
      router.replace(roleHome[profile.role]);
    } else if (!(profile.is_super_admin && ["/super-admin", "/settings/website-theme-studio", "/settings/guest-menu-design-studio"].includes(pathname)) && !canAccessPath(profile.role, pathname)) {
      router.replace(roleHome[profile.role]);
    }
  }, [authReady, isGuestRoute, pathname, profile, router]);

  if (pathname === "/login") return <>{children}</>;
  if (isGuestRoute) return <>{children}</>;

  if (!authReady) {
    return (
      <main className="flex min-h-screen items-center justify-center px-5 text-[#240c16]">
        <div className="ros-glass-card rounded-2xl px-6 py-4 text-sm font-medium text-[#240c16]/80">
          Checking sign-in and staff access…
        </div>
      </main>
    );
  }

  if (!profile) {
    return (
      <main className="flex min-h-screen items-center justify-center px-5 text-[#240c16]">
        <div className="ros-glass-card max-w-lg rounded-3xl p-7 text-center">
          <h1 className="text-xl font-bold">{accessError ? "Could not verify restaurant access" : "Restaurant access is not assigned"}</h1>
          <p className="mt-3 text-sm leading-6 text-[#240c16]/70">{accessError || "Ask the administrator to assign your staff role."}</p>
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
            className="mt-5 rounded-xl bg-gradient-to-br from-[#e84c7a] to-[#9f1d48] px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-[#9f1d48]/30 hover:brightness-110"
          >
            {accessError ? "Try again" : "Return to sign in"}
          </button>
        </div>
      </main>
    );
  }

  if (profile.must_change_password && pathname !== "/change-password") {
    return (
      <main className="flex min-h-screen items-center justify-center px-5 text-sm text-[#240c16]/80">
        <div className="ros-glass-card rounded-2xl px-6 py-4 font-medium">
          Taking you to the required password setup…
        </div>
      </main>
    );
  }

  if (!(profile.is_super_admin && ["/super-admin", "/settings/website-theme-studio", "/settings/guest-menu-design-studio"].includes(pathname)) && !canAccessPath(profile.role, pathname)) {
    return (
      <main className="flex min-h-screen items-center justify-center px-5 text-sm text-[#240c16]/80">
        <div className="ros-glass-card rounded-2xl px-6 py-4 font-medium">
          Opening your staff workspace…
        </div>
      </main>
    );
  }

  return (
    <AppRoleProvider role={profile.role} isSuperAdmin={profile.is_super_admin}>
      <LoginReveal active />
      <WaiterActivityNotifications
        enabled={profile.role === "waiter" || profile.role === "admin" || profile.role === "kitchen"}
        includeOrderNotifications={profile.role === "waiter" || profile.role === "admin"}
        role={profile.role}
      />
      <KitchenActivityNotifications enabled={profile.role === "admin" || profile.role === "kitchen"} role={profile.role} pathname={pathname} />
      <div className="flex min-h-screen flex-col lg:flex-row">
        <AppSidebar role={profile.role} email={profile.email} displayName={profile.display_name} canManageAdmins={profile.can_manage_admins} isRestaurantOwner={profile.isRestaurantOwner} isSuperAdmin={profile.is_super_admin} />
        <div className="app-route-content min-w-0 flex-1">{children}</div>
      </div>
    </AppRoleProvider>
  );
}
