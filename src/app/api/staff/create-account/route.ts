import { createClient } from "@supabase/supabase-js";

const allowedRoles = ["admin", "kitchen", "waiter", "cashier"] as const;

export async function POST(request: Request) {
  const authorization = request.headers.get("authorization");
  const accessToken = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) {
    return Response.json({ error: "Sign in as an administrator, then try again." }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const secretKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !publishableKey || !secretKey) {
    return Response.json(
      { error: "Server account creation is not configured. Add SUPABASE_SECRET_KEY to the server environment and restart the app." },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "The request data could not be read." }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return Response.json({ error: "Enter the staff account details and try again." }, { status: 400 });
  }

  const input = body as Record<string, unknown>;
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const displayName = typeof input.displayName === "string" ? input.displayName.trim() : "";
  const password = typeof input.password === "string" ? input.password : "";
  const role = typeof input.role === "string" ? input.role : "";
  const canManageAdmins = input.canManageAdmins === true;

  if (!/^\S+@\S+\.\S+$/.test(email)) {
    return Response.json({ error: "Enter a valid email address." }, { status: 400 });
  }
  if (password.length < 8) {
    return Response.json({ error: "Use a password with at least 8 characters." }, { status: 400 });
  }
  if (!allowedRoles.includes(role as (typeof allowedRoles)[number])) {
    return Response.json({ error: "Choose Administrator, Kitchen & Inventory Staff, or Waiter." }, { status: 400 });
  }

  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  const { data: userResult, error: userError } = await userClient.auth.getUser(accessToken);
  if (userError || !userResult.user) {
    return Response.json(
      { error: `Supabase could not verify your sign-in session${userError?.message ? `: ${userError.message}` : "."} Sign out, sign in again, and retry.` },
      { status: 401 }
    );
  }

  const { data: callerRole, error: roleError } = await userClient.rpc("current_staff_role");
  if (roleError) {
    return Response.json({ error: `Could not verify administrator access: ${roleError.message}` }, { status: 403 });
  }
  if (callerRole !== "admin") {
    return Response.json({ error: "Only an administrator can create staff logins." }, { status: 403 });
  }
  if (role === "admin") {
    const { data: canManageAdminRoles, error: capabilityError } = await userClient.rpc("current_staff_can_manage_admins");
    if (capabilityError || canManageAdminRoles !== true) {
      return Response.json({ error: "This account cannot create Administrator logins." }, { status: 403 });
    }
    if (canManageAdmins && canManageAdminRoles !== true) {
      return Response.json({ error: "This account cannot grant administrator-management access." }, { status: 403 });
    }
  }

  const adminClient = createClient(supabaseUrl, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const { data: created, error: createError } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: displayName ? { full_name: displayName } : {},
  });

  if (createError || !created.user) {
    const message = createError?.message || "Supabase did not return the new account.";
    const friendlyMessage = /already (been )?registered|already exists|duplicate/i.test(message)
      ? "A Supabase login already exists for this email. Turn off “Create a new login here” and assign a role to the existing login."
      : message;
    const loginAlreadyExists = /already (been )?registered|already exists|duplicate/i.test(message);
    return Response.json(
      { error: friendlyMessage, ...(loginAlreadyExists ? { code: "LOGIN_ALREADY_EXISTS" } : {}) },
      { status: 400 }
    );
  }

  const { error: assignError } = await userClient.rpc("assign_staff_role", {
    p_email: email,
    p_role: role,
    p_display_name: displayName || null,
    p_can_manage_admins: role === "admin" && canManageAdmins,
  });

  if (assignError) {
    const { error: cleanupError } = await adminClient.auth.admin.deleteUser(created.user.id);
    return Response.json(
      {
        error: cleanupError
          ? `The login was created, but role assignment failed (${assignError.message}). Remove the account from Authentication → Users, then retry.`
          : `Role assignment failed, so the new login was removed. ${assignError.message}`,
      },
      { status: 500 }
    );
  }

  const { error: passwordSetupError } = await userClient.rpc("require_staff_password_change", {
    p_user_id: created.user.id,
  });
  if (passwordSetupError) {
    const { error: cleanupError } = await adminClient.auth.admin.deleteUser(created.user.id);
    return Response.json(
      {
        error: cleanupError
          ? `The login was created, but first-login setup could not be enabled (${passwordSetupError.message}). Remove the account from Authentication → Users, then retry.`
          : `First-login password setup could not be enabled, so the new login was removed. ${passwordSetupError.message}`,
      },
      { status: 500 }
    );
  }

  return Response.json({ success: true }, { status: 201 });
}
