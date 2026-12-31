import { createClient } from "@supabase/supabase-js";
import { DEFAULT_THEME_ID, resolveRestaurantTheme } from "@/lib/restaurant-themes";
import { normalizeGuestMenuLayoutId } from "@/lib/guest-menu-layouts";
import { getLegacyGuestMenuTheme, normalizeSingleGuestMenuDesignConfig, resolveGuestMenuLayoutDesign, toPublicGuestMenuDesignConfig } from "@/lib/guest-menu-design";

type GuestMenuItem = {
  id: number;
  name: string;
  modifier_groups?: { id: number; name: string; selection_mode: string; required: boolean; options: { id: number; name: string; price_delta: number }[] }[];
};
type MenuModifierGroup = { id: number; menu_item_id: number; name: string; selection_mode: string; required: boolean; sort_order: number };
type MenuModifierOption = { id: number; group_id: number; name: string; price_delta: number; sort_order: number };
type DealMenuItem = { id: number; name: string; price: number; is_available: boolean };
type DealItemRow = { deal_id: number; menu_item_id: number; quantity: number };
type DealRow = { id: number; name: string; discount_percentage: number | string; image_url: string | null };

function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Server Supabase access is not configured.");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  const sessionToken = new URL(request.url).searchParams.get("visit");
  if (!token || !/^[0-9a-f-]{36}$/i.test(token) || !sessionToken || !/^[0-9a-f-]{36}$/i.test(sessionToken)) return Response.json({ error: "Invalid table visit." }, { status: 400 });
  try {
    const supabase = serviceClient();
    const started = performance.now();
    const timings: string[] = [];
    async function measure<T>(name: string, request: PromiseLike<T>): Promise<T> {
      const start = performance.now();
      try { return await request; }
      finally { timings.push(`${name};dur=${(performance.now() - start).toFixed(1)}`); }
    }
    const [{ data, error }, { data: qrContext, error: qrContextError }] = await Promise.all([
      measure("menu_rpc", supabase.rpc("guest_menu_for_session", { p_qr_token: token, p_session_token: sessionToken })),
      measure("qr_context", supabase.rpc("restaurant_settings_for_qr", { p_qr_token: token })),
    ]);
    if (error) return Response.json({ error: error.message, code: /visit has ended/i.test(error.message) ? "VISIT_ENDED" : undefined }, { status: /visit has ended/i.test(error.message) ? 410 : 404 });
    const qrSettings = Array.isArray(qrContext) ? qrContext[0] : null;
    if (qrContextError || !qrSettings?.restaurant_id) throw new Error("Could not identify the restaurant for this table QR.");
    const restaurantId = qrSettings.restaurant_id;
    const [{ data: settings, error: settingsError }, { data: themeRow },
      { data: dealRows, error: dealRowsError }, { data: dealItemRows, error: dealItemRowsError },
      { data: modifierGroups }, { data: modifierOptions }] = await measure("presentation", Promise.all([
      supabase.from("restaurant_settings").select("latitude, longitude, restaurant_name, receipt_logo_url")
        .eq("restaurant_id", restaurantId).maybeSingle(),
      supabase.from("restaurant_guest_themes").select("theme_id, custom_theme, layout_id, design_config")
        .eq("restaurant_id", restaurantId).maybeSingle(),
      supabase.from("menu_deals").select("id, name, discount_percentage, image_url, is_available").eq("restaurant_id", restaurantId).order("name"),
      supabase.from("menu_deal_items").select("deal_id, menu_item_id, quantity").eq("restaurant_id", restaurantId),
      supabase.from("menu_item_modifier_groups").select("id, menu_item_id, name, selection_mode, required, sort_order").eq("restaurant_id", restaurantId).order("sort_order"),
      supabase.from("menu_item_modifier_options").select("id, group_id, name, price_delta, sort_order").eq("restaurant_id", restaurantId).order("sort_order"),
    ]));
    // Keep the public menu available even if the settings read is temporarily
    // unavailable. In that case, require coordinates; the order RPC remains
    // the authoritative geofence check before any order can be created.
    const locationRequired = settingsError || (settings?.latitude != null && settings?.longitude != null);
    const items = Array.isArray(data?.items) ? data.items : [];
    if (dealRowsError || dealItemRowsError) {
      throw new Error(`Could not load guest menu deals: ${(dealRowsError || dealItemRowsError)?.message}`);
    }
    const dealMenuItemIds = Array.from(new Set((dealItemRows || []).map((row) => Number(row.menu_item_id)).filter((id) => Number.isFinite(id) && id > 0)));
    const { data: dealMenuItems, error: dealMenuItemsError } = dealMenuItemIds.length
      ? await measure("deal_items", supabase.from("menu_items").select("id, name, price, is_available").eq("restaurant_id", restaurantId).in("id", dealMenuItemIds))
      : { data: [], error: null };
    if (dealMenuItemsError) throw dealMenuItemsError;
    const menuItems = items as GuestMenuItem[];
    const groups = (modifierGroups || []) as MenuModifierGroup[];
    const options = (modifierOptions || []) as MenuModifierOption[];
    const dealRowsTyped = (dealRows || []) as DealRow[];
    const dealItemRowsTyped = (dealItemRows || []) as DealItemRow[];
    const dealMenuItemsTyped = (dealMenuItems || []) as DealMenuItem[];
    for (const item of menuItems) {
      item.modifier_groups = groups.filter((group) => Number(group.menu_item_id) === Number(item.id)).map((group) => ({
        id: Number(group.id), name: group.name, selection_mode: group.selection_mode, required: Boolean(group.required),
        options: options.filter((option) => Number(option.group_id) === Number(group.id)).map((option) => ({ id: Number(option.id), name: option.name, price_delta: Number(option.price_delta) })),
      }));
    }
    // Deals are assembled from their referenced items directly. The guest menu
    // RPC only returns currently orderable items, so relying on that list here
    // silently hid an entire deal when one of its components was unavailable.
    const menuById = new Map(dealMenuItemsTyped.map((item) => [Number(item.id), item]));
    const deals = dealRowsTyped.flatMap((deal) => {
      const rows = dealItemRowsTyped.filter((row) => Number(row.deal_id) === Number(deal.id));
      const dealOn = (deal as unknown as { is_available?: boolean }).is_available !== false;
      const bundleItems = rows.flatMap((row) => {
        const item = menuById.get(Number(row.menu_item_id));
        return item ? [{ id: Number(item.id), name: item.name, quantity: Number(row.quantity), price: Number(item.price), is_available: Boolean(item.is_available) }] : [];
      });
      if (!bundleItems.length) return [];
      const basePrice = bundleItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
      const dealPrice = bundleItems.reduce((sum, item) => sum + Number((item.price * (100 - Number(deal.discount_percentage || 0)) / 100).toFixed(2)) * item.quantity, 0);
      return [{
        id: -Number(deal.id), deal_id: Number(deal.id), name: deal.name,
        description: bundleItems.map((item) => `${item.quantity}× ${item.name}`).join(" · "),
        category: "Deals", price: basePrice, price_medium: null, price_large: null, price_xl: null,
        discount_percentage: Number(deal.discount_percentage || 0), deal_price: dealPrice, image_url: deal.image_url || null,
        is_available: dealOn && bundleItems.length === rows.length && bundleItems.every((item) => item.is_available), bundle_items: bundleItems,
      }];
    });
    const assignedGuestTheme = themeRow
      ? resolveRestaurantTheme(themeRow.theme_id, themeRow.custom_theme)
      : null;
    const publishedLayout = normalizeGuestMenuLayoutId(themeRow?.layout_id);
    const fallbackTheme = assignedGuestTheme || resolveRestaurantTheme(DEFAULT_THEME_ID)!;
    const normalizedDesign = normalizeSingleGuestMenuDesignConfig(themeRow?.design_config, themeRow?.layout_id);
    const publishedSurface = resolveGuestMenuLayoutDesign(normalizedDesign, publishedLayout);
    const guestTheme = themeRow?.layout_id
      ? getLegacyGuestMenuTheme(themeRow.design_config, themeRow.layout_id, fallbackTheme)
      : assignedGuestTheme;
    const guestDesign = toPublicGuestMenuDesignConfig(publishedSurface);
    const menuItemsWithPresentation = [...menuItems, ...deals].map((item) => {
      const override = publishedSurface.productOverrides[String(item.id)];
      if (!override) return item;
      const { imageUrl, name, description, category } = override;
      return { ...item, ...(category !== undefined ? { guest_menu_source_category: "category" in item ? item.category : "Deals", category } : {}), ...(name !== undefined ? { name } : {}), ...(description !== undefined ? { description } : {}), ...(imageUrl ? { image_url: imageUrl } : {}) };
    });
    const order = new Map(publishedSurface.productOrder.map((id, index) => [id, index]));
    const hidden = new Set(publishedSurface.hiddenProductIds);
    const publicItems = menuItemsWithPresentation.filter((item) => !hidden.has(String(item.id)));
    if (order.size) publicItems.sort((a, b) => (order.get(String(a.id)) ?? Number.MAX_SAFE_INTEGER) - (order.get(String(b.id)) ?? Number.MAX_SAFE_INTEGER));
    timings.push(`total;dur=${(performance.now() - started).toFixed(1)}`);
    return Response.json({ ...data, restaurant_name: settings?.restaurant_name || "Restaurant OS", restaurant_logo_url: settings?.receipt_logo_url || "", items: publicItems, location_required: Boolean(locationRequired), guest_theme: guestTheme ? { theme_id: guestTheme.id, custom_theme: guestTheme.custom ? guestTheme : null } : null, published_layout_id: publishedLayout, guest_design: guestDesign }, { headers: { "Cache-Control": "no-store", "Server-Timing": timings.join(", ") } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not load the menu." }, { status: 503 });
  }
}
