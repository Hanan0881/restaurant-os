import { GUEST_MENU_LAYOUTS, isGuestMenuLayoutId, normalizeGuestMenuLayoutId } from "@/lib/guest-menu-layouts";
import { DEFAULT_THEME_ID, isCustomRestaurantTheme as isCustomTheme, resolveRestaurantTheme } from "@/lib/restaurant-themes";
import { getLegacyGuestMenuTheme, isRestaurantOriginalPath, isValidGuestMenuDesignConfig, normalizeGuestMenuDesignConfig, normalizeSingleGuestMenuDesignConfig } from "@/lib/guest-menu-design";
import { authorizeSuperAdminApi, designManagementError, isResponse } from "@/lib/super-admin-design-server";

const RESTAURANT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeRestaurantDesign(value: unknown, restaurantId: string, layoutId?: string | null) {
  const design = normalizeSingleGuestMenuDesignConfig(value, layoutId);
  const surfaces = [design, ...Object.values(design.layoutOverrides)];
  const assets = surfaces.flatMap((surface) => [
    surface.brand,
    surface.brand.headerBackground,
    surface.pageBackground,
    ...surface.floatingFoods,
    ...Object.values(surface.productOverrides),
    ...surface.banners,
    ...surface.categories.mappings,
  ]);
  const displayPathPattern = new RegExp(`^${restaurantId}/guest-design/[0-9a-f-]{36}\\.(png|jpg|webp)$`, "i");
  const invalidAsset = assets.some((asset) =>
    asset.originalPath !== undefined && !isRestaurantOriginalPath(asset.originalPath, restaurantId)
    || asset.displayPath !== undefined && !displayPathPattern.test(asset.displayPath));
  return invalidAsset ? null : design;
}

export async function GET(request: Request) {
  try {
    const auth = await authorizeSuperAdminApi(request);
    if (isResponse(auth)) return auth;

    const url = new URL(request.url);
    const restaurantId = url.searchParams.get("restaurantId");
    const includeDraft = url.searchParams.get("includeDraft") === "1";
    const includePreview = url.searchParams.get("includePreview") === "1";
    const { data: restaurants, error: restaurantsError } = await auth.service.from("restaurants")
      .select("id, name, slug").eq("is_active", true).order("name", { ascending: true });
    if (restaurantsError) return designManagementError("Could not load active restaurants.", 500);
    if (!restaurantId) {
      return Response.json({ restaurants: restaurants || [] }, { headers: { "Cache-Control": "no-store, max-age=0" } });
    }
    if (!RESTAURANT_ID_PATTERN.test(restaurantId)) return designManagementError("Choose a valid restaurant.", 400);

    const restaurant = (restaurants || []).find((item) => item.id === restaurantId);
    if (!restaurant) return designManagementError("The selected restaurant is unavailable.", 404);

    const [{ data: dashboard, error: dashboardError }, { data: guest, error: guestError }, { data: draft, error: draftError }] = await Promise.all([
      auth.service.from("restaurant_dashboard_themes").select("theme_id, custom_theme").eq("restaurant_id", restaurantId).maybeSingle(),
      auth.service.from("restaurant_guest_themes").select("theme_id, custom_theme, layout_id, design_config").eq("restaurant_id", restaurantId).maybeSingle(),
      includeDraft
        ? auth.service.from("restaurant_guest_design_drafts").select("layout_id, design_config, updated_at").eq("restaurant_id", restaurantId).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    if (dashboardError || guestError || draftError) return designManagementError("Could not load the selected restaurant’s design assignments.", 500);

    const dashboardTheme = dashboard ? resolveRestaurantTheme(dashboard.theme_id, dashboard.custom_theme) : null;
    const assignedGuestTheme = guest ? resolveRestaurantTheme(guest.theme_id, guest.custom_theme) : null;
    const guestTheme = guest ? getLegacyGuestMenuTheme(guest.design_config, guest.layout_id, assignedGuestTheme || resolveRestaurantTheme("minimal-ivory")!) : null;
    const publishedLayoutId = normalizeGuestMenuLayoutId(guest?.layout_id);
    const layout = GUEST_MENU_LAYOUTS.find((item) => item.id === publishedLayoutId);
    let guestMenuPreview: { restaurantName: string; restaurantLogoUrl: string; items: unknown[]; categories: string[] } | undefined;
    if (includePreview) {
      const [{ data: settings, error: settingsError }, menuResult, modifierGroupsResult, modifierOptionsResult, categoryResult] = await Promise.all([
        auth.service.from("restaurant_settings").select("restaurant_name, receipt_logo_url").eq("restaurant_id", restaurantId).maybeSingle(),
        auth.service.from("menu_items")
          .select("id, name, description, category, price, price_medium, price_large, price_xl, discount_percentage, image_url, is_available")
          .eq("restaurant_id", restaurantId).eq("is_available", true).order("category").order("name"),
        auth.service.from("menu_item_modifier_groups").select("id, menu_item_id, name, selection_mode, required, sort_order").eq("restaurant_id", restaurantId).order("sort_order"),
        auth.service.from("menu_item_modifier_options").select("id, group_id, name, price_delta, sort_order").eq("restaurant_id", restaurantId).order("sort_order"),
        auth.service.from("menu_categories").select("name").eq("restaurant_id", restaurantId).order("name"),
      ]);
      if (settingsError) {
        console.warn("[guest-menu-design-preview] Restaurant branding lookup failed; using the restaurant record name.", {
          code: settingsError.code,
          message: settingsError.message,
        });
      }
      if (menuResult.error) {
        console.error("[guest-menu-design-preview] Public menu item lookup failed.", {
          code: menuResult.error.code,
          message: menuResult.error.message,
        });
        return Response.json({
          error: "Could not load public menu items for the selected restaurant.",
          diagnosticCode: "GM-PREVIEW-MENU",
        }, { status: 500, headers: { "Cache-Control": "no-store, max-age=0" } });
      }
      if (modifierGroupsResult.error || modifierOptionsResult.error) {
        console.error("[guest-menu-design-preview] Modifier lookup failed.", {
          code: modifierGroupsResult.error?.code || modifierOptionsResult.error?.code,
          message: modifierGroupsResult.error?.message || modifierOptionsResult.error?.message,
        });
        return Response.json({ error: "Could not load product options for this restaurant’s preview.", diagnosticCode: "GM-PREVIEW-OPTIONS" }, { status: 500, headers: { "Cache-Control": "no-store, max-age=0" } });
      }
      const menuItems = (menuResult.data || []).map((item) => ({
        ...item,
        modifier_groups: (modifierGroupsResult.data || []).filter((group) => Number(group.menu_item_id) === Number(item.id)).map((group) => ({
          id: Number(group.id), name: group.name, selection_mode: group.selection_mode, required: Boolean(group.required),
          options: (modifierOptionsResult.data || []).filter((option) => Number(option.group_id) === Number(group.id)).map((option) => ({ id: Number(option.id), name: option.name, price_delta: Number(option.price_delta) })),
        })),
      }));
      const dealPreviewItems: unknown[] = [];
      {
        const [dealsResult, dealItemsResult] = await Promise.all([
          auth.service.from("menu_deals").select("id, name, discount_percentage, image_url").eq("restaurant_id", restaurantId).eq("is_available", true).order("name"),
          auth.service.from("menu_deal_items").select("deal_id, menu_item_id, quantity").eq("restaurant_id", restaurantId),
        ]);
        if (!dealsResult.error && !dealItemsResult.error) {
          const byId = new Map((menuItems as unknown as Array<Record<string, unknown>>).map((row) => [Number(row.id), row]));
          for (const deal of dealsResult.data || []) {
            const rows = (dealItemsResult.data || []).filter((row) => Number(row.deal_id) === Number(deal.id));
            const parts = rows.map((row) => ({ item: byId.get(Number(row.menu_item_id)), quantity: Number(row.quantity) || 1 }));
            if (!parts.length || parts.some((part) => !part.item)) continue;
            const original = parts.reduce((sum, part) => sum + Number(part.item!.price || 0) * part.quantity, 0);
            const dealPrice = Math.round(original * (1 - Number(deal.discount_percentage || 0) / 100));
            dealPreviewItems.push({
              id: -Number(deal.id), deal_id: Number(deal.id), deal_price: dealPrice,
              name: String(deal.name), category: "Deals", price: original,
              description: parts.map((part) => `${part.quantity} x ${String(part.item!.name)}`).join(", "),
              price_medium: null, price_large: null, price_xl: null, discount_percentage: 0,
              image_url: deal.image_url || null, is_available: true, modifier_groups: [],
            });
          }
        }
      }
      guestMenuPreview = {
        restaurantName: settings?.restaurant_name?.trim() || restaurant.name,
        restaurantLogoUrl: settings?.receipt_logo_url || "",
        items: [...menuItems, ...dealPreviewItems],
        categories: (categoryResult.data || []).map((row) => String(row.name)),
      };
    }
    return Response.json({
      restaurants: restaurants || [],
      selectedRestaurant: { id: restaurant.id, name: restaurant.name, slug: restaurant.slug },
      assignments: {
        dashboardTheme: dashboardTheme ? { id: dashboardTheme.id, name: dashboardTheme.name, theme: dashboardTheme } : null,
        guestTheme: guestTheme ? { id: guestTheme.id, name: guestTheme.name, theme: guestTheme } : null,
        guestLayout: { id: publishedLayoutId, name: layout!.name },
        guestDesign: normalizeSingleGuestMenuDesignConfig(guest?.design_config, guest?.layout_id),
      },
      ...(includeDraft ? { draftGuestLayout: draft ? { ...draft, layout_id: normalizeGuestMenuLayoutId(draft.layout_id), design_config: normalizeSingleGuestMenuDesignConfig(draft.design_config, draft.layout_id) } : null } : {}),
      ...(guestMenuPreview ? { guestMenuPreview } : {}),
    }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch {
    return designManagementError("Could not load design management data.", 500);
  }
}

function cleanTheme(themeId: unknown, customTheme: unknown) {
  if (typeof themeId !== "string") return null;
  if (isCustomTheme(customTheme)) {
    if (customTheme.id !== themeId) return null;
    const safeTheme = {
      id: customTheme.id,
      name: customTheme.name,
      primary: customTheme.primary,
      secondary: customTheme.secondary,
      background: customTheme.background,
      surface: customTheme.surface,
      surfaceRaised: customTheme.surfaceRaised,
      text: customTheme.text,
      muted: customTheme.muted,
      accent: customTheme.accent,
      border: customTheme.border,
      button: customTheme.button,
      buttonText: customTheme.buttonText,
      hover: customTheme.hover,
      focus: customTheme.focus,
      font: customTheme.font,
      custom: true,
    };
    if (new TextEncoder().encode(JSON.stringify(safeTheme)).length > 3000) return null;
    if (!resolveRestaurantTheme(themeId, safeTheme)) return null;
    return { theme_id: themeId, custom_theme: safeTheme };
  }
  if (customTheme != null || !resolveRestaurantTheme(themeId, null)) return null;
  return { theme_id: themeId, custom_theme: null };
}

export async function POST(request: Request) {
  try {
    const auth = await authorizeSuperAdminApi(request);
    if (isResponse(auth)) return auth;

    const rawBody = await request.text();
    if (rawBody.length > 100_000) return designManagementError("The design assignment payload is too large.", 413);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return designManagementError("Invalid design assignment.", 400);
      body = parsed as Record<string, unknown>;
    } catch {
      return designManagementError("Invalid design assignment.", 400);
    }

    const kind = body.kind;
    const restaurantId = body.restaurantId;
    const allowedKeys = kind === "website-theme"
      ? ["kind", "restaurantId", "themeId", "customTheme"]
      : kind === "guest-menu" ? ["kind", "restaurantId", "themeId", "customTheme", "layoutId", "designConfig"]
        : kind === "guest-menu-draft" ? ["kind", "operation", "restaurantId", "layoutId", "designConfig"] : [];
    if (!allowedKeys.length || Object.keys(body).some((key) => !allowedKeys.includes(key))) {
      return designManagementError("Invalid design assignment fields.", 400);
    }
    if (typeof restaurantId !== "string" || !RESTAURANT_ID_PATTERN.test(restaurantId)) {
      return designManagementError("Choose a valid restaurant.", 400);
    }

    const { data: restaurant, error: restaurantError } = await auth.service.from("restaurants")
      .select("id").eq("id", restaurantId).eq("is_active", true).maybeSingle();
    if (restaurantError) return designManagementError("Could not validate the selected restaurant.", 500);
    if (!restaurant) return designManagementError("The selected restaurant is unavailable.", 404);

    if (kind === "guest-menu-draft") {
      if (body.operation === "clear") {
        const { error } = await auth.service.from("restaurant_guest_design_drafts").delete().eq("restaurant_id", restaurantId);
        if (error) return designManagementError("Could not clear the Guest Menu draft.", 500);
      } else {
        if (body.operation !== "save" || typeof body.layoutId !== "string" || !isGuestMenuLayoutId(body.layoutId)) {
          return designManagementError("Choose a registered Guest Menu layout for the draft.", 400);
        }
        if (body.designConfig === undefined || !isValidGuestMenuDesignConfig(body.designConfig)) {
          return designManagementError("The Guest Menu design configuration is invalid or too large.", 400);
        }
        const designConfig = normalizeRestaurantDesign(body.designConfig, restaurantId, body.layoutId);
        if (!designConfig) return designManagementError("Design asset paths must belong to the selected restaurant.", 400);
        const { error } = await auth.service.from("restaurant_guest_design_drafts").upsert({
          restaurant_id: restaurantId,
          layout_id: body.layoutId,
          design_config: designConfig,
          updated_at: new Date().toISOString(),
        }, { onConflict: "restaurant_id" });
        if (error) return designManagementError("Could not save the Guest Menu draft.", 500);
      }
    } else if (kind === "website-theme") {
      const theme = cleanTheme(body.themeId, body.customTheme);
      if (!theme) return designManagementError("Choose a valid built-in or custom dashboard theme.", 400);
      const { error } = await auth.service.from("restaurant_dashboard_themes").upsert({
        restaurant_id: restaurantId,
        ...theme,
        updated_at: new Date().toISOString(),
      }, { onConflict: "restaurant_id" });
      if (error) return designManagementError("Could not save the dashboard theme assignment.", 500);
    } else {
      const hasTheme = Object.prototype.hasOwnProperty.call(body, "themeId");
      const hasLayout = Object.prototype.hasOwnProperty.call(body, "layoutId");
      const hasDesignConfig = Object.prototype.hasOwnProperty.call(body, "designConfig");
      if ((!hasTheme && !hasLayout) || (hasLayout && (typeof body.layoutId !== "string" || !isGuestMenuLayoutId(body.layoutId)))) {
        return designManagementError("Choose a valid Guest Menu theme or registered layout.", 400);
      }
      if (kind === "guest-menu" && hasLayout && !hasDesignConfig) {
        return designManagementError("Publishing requires a registered layout and complete design configuration.", 400);
      }
      if (hasDesignConfig && !isValidGuestMenuDesignConfig(body.designConfig)) {
        return designManagementError("The Guest Menu design configuration is invalid or too large.", 400);
      }
      const normalizedDesign = hasDesignConfig ? normalizeRestaurantDesign(body.designConfig, restaurantId, hasLayout ? String(body.layoutId) : null) : null;
      if (hasDesignConfig && !normalizedDesign) return designManagementError("Design asset paths must belong to the selected restaurant.", 400);
      const theme = hasTheme ? cleanTheme(body.themeId, body.customTheme) : null;
      if (hasTheme && !theme) return designManagementError("Choose a valid built-in or custom Guest Menu theme.", 400);
      if (!hasTheme && Object.hasOwn(body, "customTheme")) return designManagementError("A custom theme requires a theme ID.", 400);

      const { data: current, error: currentError } = await auth.service.from("restaurant_guest_themes")
        .select("theme_id, custom_theme, layout_id, design_config").eq("restaurant_id", restaurantId).maybeSingle();
      if (currentError) return designManagementError("Could not load the current Guest Menu assignment.", 500);
      const selectedLayoutTheme = hasLayout && normalizedDesign && typeof body.layoutId === "string" && isGuestMenuLayoutId(body.layoutId)
        ? normalizedDesign.layoutThemes[body.layoutId]
        : null;
      const layoutTheme = selectedLayoutTheme ? cleanTheme(selectedLayoutTheme.themeId, selectedLayoutTheme.customTheme) : null;
      const switchingLayoutWithoutTheme = hasLayout && current?.layout_id && current.layout_id !== body.layoutId && !selectedLayoutTheme;
      const nextTheme = theme || layoutTheme || (switchingLayoutWithoutTheme
        ? { theme_id: DEFAULT_THEME_ID, custom_theme: null }
        : { theme_id: current?.theme_id || DEFAULT_THEME_ID, custom_theme: current?.custom_theme ?? null });
      const { error } = await auth.service.from("restaurant_guest_themes").upsert({
        restaurant_id: restaurantId,
        ...nextTheme,
        layout_id: hasLayout ? body.layoutId : normalizeGuestMenuLayoutId(current?.layout_id),
        design_config: hasDesignConfig ? normalizedDesign : normalizeGuestMenuDesignConfig(current?.design_config),
        updated_at: new Date().toISOString(),
      }, { onConflict: "restaurant_id" });
      if (error) return designManagementError("Could not save the Guest Menu assignment.", 500);
      if (hasLayout) {
        const { error: draftError } = await auth.service.from("restaurant_guest_design_drafts").delete().eq("restaurant_id", restaurantId);
        if (draftError) return Response.json({ ok: true, restaurantId, draftCleared: false }, { headers: { "Cache-Control": "no-store, max-age=0" } });
      }
    }

    return Response.json({ ok: true, restaurantId }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch {
    return designManagementError("Could not save the design assignment.", 500);
  }
}
