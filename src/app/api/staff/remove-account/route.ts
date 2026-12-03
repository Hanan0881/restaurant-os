import { createClient } from "@supabase/supabase-js";

export async function POST(request: Request) {
  const accessToken = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) {
    return Response.json({ error: "Sign in as an administrator, then try again." }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const secretKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !publishableKey || !secretKey) {
    return Response.json(
      { error: "Staff account removal is not configured. Add SUPABASE_SECRET_KEY to the server environment." },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "The request data could not be read." }, { status: 400 });
  }
  const userId = body && typeof body === "object" && "userId" in body && typeof body.userId === "string"
    ? body.userId
    : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
    return Response.json({ error: "Choose a valid staff account." }, { status: 400 });
  }

  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  const { data: userResult, error: userError } = await userClient.auth.getUser(accessToken);
  if (userError || !userResult.user) {
    return Response.json({ error: "Your sign-in session could not be verified. Sign in again, then retry." }, { status: 401 });
  }

  const { data: callerRole, error: roleError } = await userClient.rpc("current_staff_role");
  if (roleError || callerRole !== "admin") {
    return Response.json({ error: roleError ? `Could not verify administrator access: ${roleError.message}` : "Only an administrator can delete staff logins." }, { status: 403 });
  }
  if (userId === userResult.user.id) {
    return Response.json({ error: "You cannot delete your own administrator login." }, { status: 403 });
  }

  const { data: target, error: targetError } = await userClient.from("staff_members")
    .select("user_id, role")
    .eq("user_id", userId)
    .maybeSingle();
  if (targetError) {
    return Response.json({ error: `Could not check this staff account: ${targetError.message}` }, { status: 500 });
  }
  if (!target) {
    return Response.json({ error: "This person no longer has restaurant access." }, { status: 404 });
  }
  if (target.role === "admin" || target.role === "owner") {
    const { data: canManageAdminRoles, error: capabilityError } = await userClient.rpc("current_staff_can_manage_admins");
    if (capabilityError || canManageAdminRoles !== true) {
      return Response.json({ error: "This account cannot change or remove Administrator access." }, { status: 403 });
    }
    if (target.role === "admin") {
      const { count, error: countError } = await userClient.from("staff_members")
        .select("user_id", { count: "exact", head: true })
        .eq("role", "admin");
      if (countError) {
        return Response.json({ error: `Could not verify the administrator accounts: ${countError.message}` }, { status: 500 });
      }
      if ((count ?? 0) <= 1) {
        return Response.json({ error: "The restaurant must keep at least one administrator login." }, { status: 400 });
      }
    }
  }

  const adminClient = createClient(supabaseUrl, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });

  // Revoke the app role first. If Auth deletion encounters a linked record or
  // Storage ownership constraint, this still prevents further restaurant access.
  const { error: removeRoleError } = await userClient.rpc("remove_staff_role", {
    p_user_id: userId,
  });
  if (removeRoleError) {
    return Response.json({ error: `Could not remove restaurant access: ${removeRoleError.message}` }, { status: 500 });
  }

  const { error: deleteError } = await adminClient.auth.admin.deleteUser(userId, false);
  if (deleteError) {
    // A hard delete can be blocked by foreign-key references, including owned
    // Storage objects. Soft deletion disables sign-in without deleting shared files.
    const { error: softDeleteError } = await adminClient.auth.admin.deleteUser(userId, true);
    if (softDeleteError) {
      return Response.json(
        { error: `Restaurant access was removed, but Supabase could not delete or disable this login. ${softDeleteError.message}` },
        { status: 500 }
      );
    }
    return Response.json({ success: true, softDeleted: true }, { status: 200 });
  }

  return Response.json({ success: true }, { status: 200 });
}
