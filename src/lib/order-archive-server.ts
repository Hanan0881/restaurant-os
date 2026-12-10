import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";

export type ArchiveActor = {
  user: User;
  role: string;
  restaurantId: string | null;
  isSuperAdmin: boolean;
  service: SupabaseClient;
};

export function createArchiveServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Server-side Supabase access is not configured.");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

export async function authorizeArchiveRequest(request: Request): Promise<ArchiveActor | Response> {
  const accessToken = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!accessToken) return Response.json({ error: "Sign in to manage archived orders." }, { status: 401 });
  if (!url || !publicKey) return Response.json({ error: "Archive access is not configured." }, { status: 503 });

  const userClient = createClient(url, publicKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  const [{ data: userData, error: userError }, { data: isSuperAdmin }] = await Promise.all([
    userClient.auth.getUser(accessToken),
    userClient.rpc("current_staff_is_super_admin"),
  ]);
  if (userError || !userData.user) return Response.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
  const service = createArchiveServiceClient();
  const { data: staff, error: staffError } = await service.from("staff_members")
    .select("role, restaurant_id, is_super_admin").eq("user_id", userData.user.id).maybeSingle();
  if (staffError || !staff) return Response.json({ error: "A restaurant role is required." }, { status: 403 });
  const superAdmin = isSuperAdmin === true && staff.is_super_admin === true;
  if (!superAdmin && staff.role !== "owner") {
    return Response.json({ error: "Only a restaurant owner or Super Admin can access archived orders." }, { status: 403 });
  }
  if (!superAdmin && !staff.restaurant_id) {
    return Response.json({ error: "This owner account is not assigned to a restaurant." }, { status: 403 });
  }
  return {
    user: userData.user,
    role: staff.role,
    restaurantId: staff.restaurant_id,
    isSuperAdmin: superAdmin,
    service,
  };
}

export function noStoreJson(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store, max-age=0" } });
}

export function hasArchiveScope(actor: ArchiveActor, restaurantId: string) {
  return actor.isSuperAdmin || actor.restaurantId === restaurantId;
}
