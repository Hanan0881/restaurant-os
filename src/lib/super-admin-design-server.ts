import { createClient as createSupabaseClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { notFound, redirect } from "next/navigation";
import { createClient as createServerClient } from "@/lib/supabase-server";

type SuperAdminContext = {
  user: User;
  userClient: SupabaseClient;
  service: SupabaseClient;
};

function createServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Server-side design management is not configured.");
  return createSupabaseClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

async function isTrustedSuperAdmin(userClient: SupabaseClient) {
  const { data, error } = await userClient.rpc("current_staff_is_super_admin");
  return !error && data === true;
}

async function hasSuperAdminRecord(service: SupabaseClient, user: User) {
  const { data, error } = await service.from("staff_members").select("is_super_admin")
    .eq("user_id", user.id).maybeSingle();
  return !error && data?.is_super_admin === true;
}

function noStoreError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store, max-age=0" } });
}

export async function authorizeSuperAdminApi(request: Request): Promise<SuperAdminContext | Response> {
  const accessToken = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!accessToken) return noStoreError("Sign in with the Super Admin account.", 401);
  if (!url || !publicKey) return noStoreError("Design management is not configured.", 503);

  const userClient = createSupabaseClient(url, publicKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  const { data, error } = await userClient.auth.getUser(accessToken);
  if (error || !data.user) return noStoreError("Your sign-in session is invalid. Sign in again.", 401);
  if (!await isTrustedSuperAdmin(userClient)) {
    return noStoreError("Only a Super Admin can access design management.", 403);
  }
  const service = createServiceClient();
  if (!await hasSuperAdminRecord(service, data.user)) return noStoreError("Only a Super Admin can access design management.", 403);
  return { user: data.user, userClient, service };
}

export async function requireSuperAdminDesignPage() {
  const userClient = await createServerClient();
  const { data, error } = await userClient.auth.getUser();
  if (error || !data.user) redirect("/login");
  if (!await isTrustedSuperAdmin(userClient)) notFound();
  const service = createServiceClient();
  if (!await hasSuperAdminRecord(service, data.user)) notFound();
}

export function isResponse(value: SuperAdminContext | Response): value is Response {
  return value instanceof Response;
}

export function designManagementError(message: string, status: number) {
  return noStoreError(message, status);
}
