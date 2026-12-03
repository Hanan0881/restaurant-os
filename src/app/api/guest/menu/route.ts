import { createClient } from "@supabase/supabase-js";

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
    const [{ data, error }, { data: settings, error: settingsError }] = await Promise.all([
      supabase.rpc("guest_menu_for_session", { p_qr_token: token, p_session_token: sessionToken }),
      supabase.from("restaurant_settings").select("latitude, longitude").eq("id", 1).maybeSingle(),
    ]);
    if (error) return Response.json({ error: error.message, code: /visit has ended/i.test(error.message) ? "VISIT_ENDED" : undefined }, { status: /visit has ended/i.test(error.message) ? 410 : 404 });
    // Keep the public menu available even if the settings read is temporarily
    // unavailable. In that case, require coordinates; the order RPC remains
    // the authoritative geofence check before any order can be created.
    const locationRequired = settingsError || (settings?.latitude != null && settings?.longitude != null);
    const items = Array.isArray(data?.items) ? data.items : [];
    const [
      { data: dealRows, error: dealRowsError },
      { data: dealItemRows, error: dealItemRowsError },
      { data: modifierGroups },
      { data: modifierOptions },
    ] = await Promise.all([
      supabase.from("menu_deals").select("id, name, discount_percentage, image_url").eq("is_available", true).order("name"),
      supabase.from("menu_deal_items").select("deal_id, menu_item_id, quantity"),
      supabase.from("menu_item_modifier_groups").select("id, menu_item_id, name, selection_mode, required, sort_order").order("sort_order"),
      supabase.from("menu_item_modifier_options").select("id, group_id, name, price_delta, sort_order").order("sort_order"),
    ]);
    if (dealRowsError || dealItemRowsError) {
      throw new Error(`Could not load guest menu deals: ${(dealRowsError || dealItemRowsError)?.message}`);
    }
    const dealMenuItemIds = Array.from(new Set((dealItemRows || []).map((row) => Number(row.menu_item_id)).filter((id) => Number.isFinite(id) && id > 0)));
    const { data: dealMenuItems, error: dealMenuItemsError } = dealMenuItemIds.length
      ? await supabase.from("menu_items").select("id, name, price, is_available").in("id", dealMenuItemIds)
      : { data: [], error: null };
    if (dealMenuItemsError) throw dealMenuItemsError;
    for (const item of items as any[]) {
      item.modifier_groups = (modifierGroups || []).filter((group) => Number(group.menu_item_id) === Number(item.id)).map((group) => ({
        id: Number(group.id), name: group.name, selection_mode: group.selection_mode, required: Boolean(group.required),
        options: (modifierOptions || []).filter((option) => Number(option.group_id) === Number(group.id)).map((option) => ({ id: Number(option.id), name: option.name, price_delta: Number(option.price_delta) })),
      }));
    }
    // Deals are assembled from their referenced items directly. The guest menu
    // RPC only returns currently orderable items, so relying on that list here
    // silently hid an entire deal when one of its components was unavailable.
    const menuById = new Map((dealMenuItems || []).map((item: any) => [Number(item.id), item]));
    const deals = (dealRows || []).flatMap((deal) => {
      const rows = (dealItemRows || []).filter((row) => Number(row.deal_id) === Number(deal.id));
      const bundleItems = rows.flatMap((row) => {
        const item: any = menuById.get(Number(row.menu_item_id));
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
        is_available: bundleItems.length === rows.length && bundleItems.every((item) => item.is_available), bundle_items: bundleItems,
      }];
    });
    return Response.json({ ...data, items: [...items, ...deals], location_required: Boolean(locationRequired) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not load the menu." }, { status: 503 });
  }
}
