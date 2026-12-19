import { createClient } from "@supabase/supabase-js";
import { isGuestMenuLayoutId, type GuestMenuLayoutId } from "@/lib/guest-menu-layouts";

/** Resolve only the public layout identity. The menu endpoint still validates the visit. */
export async function resolveInitialGuestMenuLayout(token: string): Promise<{ layout: GuestMenuLayoutId; columns: 2 | 3 | 4 } | undefined> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) return undefined;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return undefined;
  try {
    const client = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
    const signal = AbortSignal.timeout(4000);
    const { data: context, error } = await client.rpc("restaurant_settings_for_qr", { p_qr_token: token }).abortSignal(signal);
    const restaurantId = Array.isArray(context) ? context[0]?.restaurant_id : undefined;
    if (error || !restaurantId) return undefined;
    const { data, error: themeError } = await client.from("restaurant_guest_themes")
      .select("layout_id, design_config").eq("restaurant_id", restaurantId).abortSignal(signal).maybeSingle();
    if (themeError || !isGuestMenuLayoutId(data?.layout_id)) return undefined;
    const { normalizeSingleGuestMenuDesignConfig, resolveGuestMenuLayoutDesign } = await import("@/lib/guest-menu-design");
    const config = normalizeSingleGuestMenuDesignConfig(data.design_config, data.layout_id);
    const columns = resolveGuestMenuLayoutDesign(config, data.layout_id).products.columns;
    return { layout: data.layout_id, columns };
  } catch {
    return undefined;
  }
}
