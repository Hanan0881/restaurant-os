import { createClient } from "@supabase/supabase-js";

type RequestInput = {
  name?: unknown;
  slug?: unknown;
  ownerEmail?: unknown;
  ownerName?: unknown;
  ownerPassword?: unknown;
};

function responseError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function cleanupIncompleteRestaurant<T>(
  service: T,
  userId: string,
  restaurantId?: string,
) {
  const client = service as unknown as {
    from: (table: string) => { delete: () => { eq: (column: string, value: string) => PromiseLike<{ error: { message: string } | null }> } };
    auth: { admin: { deleteUser: (id: string) => PromiseLike<{ error: { message: string } | null }> } };
  };
  const failures: string[] = [];
  if (restaurantId) {
    const { error: staffError } = await client.from("staff_members").delete().eq("user_id", userId);
    if (staffError) failures.push("staff assignment");
    const { error: settingsError } = await client.from("restaurant_settings").delete().eq("restaurant_id", restaurantId);
    if (settingsError) failures.push("restaurant settings");
    const { error: restaurantError } = await client.from("restaurants").delete().eq("id", restaurantId);
    if (restaurantError) failures.push("restaurant record");
  }
  const { error: userError } = await client.auth.admin.deleteUser(userId);
  if (userError) failures.push("sign-in account");
  return failures;
}

async function authorize(request: Request) {
  const accessToken = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const secretKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!accessToken) return { error: responseError("Sign in with the Super Admin account.", 401) } as const;
  if (!url || !publicKey || !secretKey) return { error: responseError("Server-side restaurant management is not configured.", 503) } as const;

  const userClient = createClient(url, publicKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser(accessToken);
  if (userError || !userData.user) return { error: responseError("Your sign-in session is invalid. Sign in again.", 401) } as const;
  const { data: isSuperAdmin, error: roleError } = await userClient.rpc("current_staff_is_super_admin");
  if (roleError || isSuperAdmin !== true) return { error: responseError("Only a Super Admin can manage restaurants.", 403) } as const;

  const serviceClient = createClient(url, secretKey, { auth: { autoRefreshToken: false, persistSession: false } });
  return { user: userData.user, userClient, service: serviceClient } as const;
}

async function recordPlatformAction(
  auth: { userClient: { rpc: unknown } },
  action: string,
  restaurantId: string | null,
  metadata: Record<string, string | boolean | null> = {},
) {
  const rpcMethod = auth.userClient.rpc as (
    functionName: "platform_record_admin_action",
    args: {
      p_action: string;
      p_restaurant_id: string | null;
      p_metadata: Record<string, string | boolean | null>;
    },
  ) => PromiseLike<{ error: { message: string } | null }>;
  const rpc = rpcMethod.bind(auth.userClient);
  const { error } = await rpc("platform_record_admin_action", {
    p_action: action,
    p_restaurant_id: restaurantId,
    p_metadata: metadata,
  });
  return error;
}

export async function GET(request: Request) {
  try {
    const auth = await authorize(request);
    if ("error" in auth) return auth.error;
    const auditError = await recordPlatformAction(auth, "restaurants.list", null);
    if (auditError) return responseError("Could not record the Super Admin access event.", 503);
    const [{ data: restaurants, error }, { data: owners, error: ownerError }] = await Promise.all([
      auth.service.from("restaurants").select("id, name, slug, is_active, created_at").order("created_at", { ascending: false }),
      auth.service.from("staff_members").select("restaurant_id, email, display_name").eq("role", "owner"),
    ]);
    if (error || ownerError) return responseError(error?.message || ownerError?.message || "Could not load restaurants.", 500);
    const ownerByRestaurant = new Map((owners || []).map((owner) => [owner.restaurant_id, owner]));
    return Response.json({ restaurants: (restaurants || []).map((restaurant) => ({ ...restaurant, owner: ownerByRestaurant.get(restaurant.id) || null })) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return responseError(error instanceof Error ? error.message : "Could not load restaurants.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await authorize(request);
    if ("error" in auth) return auth.error;
    let input: RequestInput;
    try { input = await request.json() as RequestInput; } catch { return responseError("Enter restaurant and owner details.", 400); }

    const name = typeof input.name === "string" ? input.name.trim() : "";
    const ownerEmail = typeof input.ownerEmail === "string" ? input.ownerEmail.trim().toLowerCase() : "";
    const ownerName = typeof input.ownerName === "string" ? input.ownerName.trim() : "";
    const ownerPassword = typeof input.ownerPassword === "string" ? input.ownerPassword : "";
    const suppliedSlug = typeof input.slug === "string" ? input.slug.trim().toLowerCase() : "";
    const slug = (suppliedSlug || name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")).slice(0, 60);
    if (!name || name.length > 120) return responseError("Enter a restaurant name up to 120 characters.", 400);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return responseError("Use a unique URL slug with lowercase letters, numbers, and hyphens.", 400);
    if (!/^\S+@\S+\.\S+$/.test(ownerEmail)) return responseError("Enter a valid Restaurant Owner email.", 400);
    if (ownerPassword.length < 10) return responseError("Use an owner password with at least 10 characters.", 400);

    const auditStartError = await recordPlatformAction(auth, "restaurant.create.requested", null, { name, slug, owner_email: ownerEmail });
    if (auditStartError) return responseError("The create request could not be audited, so no restaurant was created.", 503);

    const { data: createdUser, error: createError } = await auth.service.auth.admin.createUser({
      email: ownerEmail,
      password: ownerPassword,
      email_confirm: true,
      user_metadata: ownerName ? { full_name: ownerName } : {},
    });
    if (createError || !createdUser.user) {
      const message = createError?.message || "Could not create the owner login.";
      await recordPlatformAction(auth, "restaurant.create.failed", null, { name, slug, stage: "auth_user" });
      return responseError(/already (been )?registered|already exists|duplicate/i.test(message)
        ? "This email already has a sign-in account. Use a new email for the restaurant owner."
        : message, 400);
    }

    const { data: restaurant, error: restaurantError } = await auth.service.from("restaurants")
      .insert({ name, slug }).select("id, name, slug, is_active, created_at").single();
    if (restaurantError || !restaurant) {
      const cleanupFailures = await cleanupIncompleteRestaurant(auth.service, createdUser.user.id);
      await recordPlatformAction(auth, "restaurant.create.failed", null, { name, slug, stage: "restaurant" });
      const cleanupNote = cleanupFailures.length ? ` Cleanup also failed for: ${cleanupFailures.join(", ")}; remove the unused sign-in account in Supabase Authentication.` : "";
      return responseError(`${restaurantError?.message || "Could not create the restaurant."}${cleanupNote}`, 400);
    }

    const [{ error: settingsError }, { error: staffError }] = await Promise.all([
      auth.service.from("restaurant_settings").insert({ restaurant_id: restaurant.id, restaurant_name: name }),
      auth.service.from("staff_members").insert({
        user_id: createdUser.user.id,
        email: createdUser.user.email,
        display_name: ownerName || null,
        role: "owner",
        restaurant_id: restaurant.id,
        assigned_by: auth.user.id,
        can_manage_admins: false,
        must_change_password: true,
      }),
    ]);
    if (settingsError || staffError) {
      const cleanupFailures = await cleanupIncompleteRestaurant(auth.service, createdUser.user.id, restaurant.id);
      await recordPlatformAction(auth, "restaurant.create.failed", restaurant.id, { stage: "workspace_access" });
      const cleanupNote = cleanupFailures.length ? ` Cleanup also failed for: ${cleanupFailures.join(", ")}; inspect the incomplete restaurant in Super Admin and Supabase Authentication.` : "";
      return responseError(`${settingsError?.message || staffError?.message || "Could not finish restaurant setup."}${cleanupNote}`, 500);
    }

    const [createAuditError, ownerAuditError] = await Promise.all([
      recordPlatformAction(auth, "restaurant.create.completed", restaurant.id, { slug: restaurant.slug }),
      recordPlatformAction(auth, "restaurant.owner_access.completed", restaurant.id, { owner_email: createdUser.user.email || ownerEmail }),
    ]);
    return Response.json({
      restaurant: { ...restaurant, owner: { email: createdUser.user.email, display_name: ownerName || null } },
      auditWarning: Boolean(createAuditError || ownerAuditError),
    }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return responseError(error instanceof Error ? error.message : "Could not create the restaurant.", 500);
  }
}

export async function PATCH(request: Request) {
  try {
    const auth = await authorize(request);
    if ("error" in auth) return auth.error;
    const input = await request.json() as { id?: unknown; is_active?: unknown };
    if (typeof input.id !== "string" || typeof input.is_active !== "boolean") return responseError("Choose a restaurant and active status.", 400);
    const action = input.is_active ? "activation" : "deactivation";
    const auditStartError = await recordPlatformAction(auth, `restaurant.${action}.requested`, input.id);
    if (auditStartError) return responseError("The restaurant status change could not be audited, so no change was made.", 503);
    const { data, error } = await auth.service.from("restaurants").update({ is_active: input.is_active, updated_at: new Date().toISOString() })
      .eq("id", input.id).select("id, name, slug, is_active").maybeSingle();
    if (error || !data) {
      await recordPlatformAction(auth, `restaurant.${action}.failed`, input.id, { stage: "status_update" });
      return responseError(error?.message || "Restaurant was not found.", 404);
    }
    const auditError = await recordPlatformAction(auth, `restaurant.${action}.completed`, input.id, { is_active: data.is_active });
    return Response.json({ restaurant: data, auditWarning: Boolean(auditError) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return responseError(error instanceof Error ? error.message : "Could not update the restaurant.", 500);
  }
}
