import { CSS_FONT_NAMES, isSupportedThemeColor, resolveRestaurantTheme, type RestaurantTheme } from "@/lib/restaurant-themes";
import { GUEST_MENU_LAYOUTS, getGuestMenuAssetPlacement, type GuestMenuLayoutId } from "@/lib/guest-menu-layouts";

export const GUEST_MENU_SECTIONS = ["hero", "categories", "search", "products"] as const;
export type GuestMenuSectionId = (typeof GUEST_MENU_SECTIONS)[number];
export type GuestMenuDesignSurface = {
  version: 1;
  brand: { tagline: string; heroHeading: string; heroDescription: string; logoUrl: string; logoWidth: number; logoAlignment: "left" | "center"; headerLayout: "compact" | "hero" | "brand" };
  typography: { headingFont: string; bodyFont: string; headingSize: number; sectionHeadingSize: number; productNameSize: number; descriptionSize: number; priceSize: number; weight: number; lineHeight: number; letterSpacing: number; alignment: "left" | "center" };
  colors: { page: string; header: string; hero: string; section: string; card: string; input: string; heading: string; body: string; muted: string; product: string; price: string; button: string; buttonText: string; border: string; navigation: string; accent: string };
  sections: Record<GuestMenuSectionId, { enabled: boolean; title: string; description: string; background: string; spacing: number; alignment: "left" | "center" }>;
  sectionOrder: GuestMenuSectionId[];
  categories: { style: "pills" | "tabs" | "chips"; hidden: string[]; order: string[] };
  /** Restaurant-scoped presentation overrides keyed by the real menu item id. Prices and order data remain server-owned. */
  productOverrides: Record<string, { name?: string; description?: string; category?: string; imageUrl?: string; originalPath?: string; displayPath?: string }>;
  productOrder: string[];
  hiddenProductIds: string[];
  products: { imageAspectRatio: "layout" | "4 / 3" | "1 / 1" | "16 / 9" | "3 / 2"; imageFit: "cover" | "contain"; imagePosition: string; radius: number; spacing: number; shadow: "none" | "soft" | "raised"; imageTreatment: "standard" | "rounded" | "floating" };
  appearance: { borderRadius: number; sectionGap: number; shadow: "none" | "soft" | "raised"; animationEnabled: boolean; animationStyle: "fade" | "lift" | "none" };
  floatingFoods: Array<{ id: string; url: string; displayMode?: "cutout" | "photo"; placementMode?: "auto" | "manual"; originalPath?: string; displayPath?: string; cutoutPath?: string; originalUrl?: string; alt: string; x: number; y: number; mobileX: number; mobileY: number; size: number; mobileSize: number; rotation: number; opacity: number; shadow: boolean; zIndex: number }>;
};

export type GuestMenuDesignConfig = GuestMenuDesignSurface & {
  /** Layout-specific editor values; absent entries inherit the legacy restaurant-wide design. */
  layoutOverrides: Partial<Record<GuestMenuLayoutId, GuestMenuDesignSurface>>;
  /** Independent theme assignments for each Guest Menu layout. */
  layoutThemes: Partial<Record<GuestMenuLayoutId, { themeId: string; customTheme?: RestaurantTheme }>>;
};

export const DEFAULT_GUEST_MENU_DESIGN: GuestMenuDesignConfig = {
  version: 1,
  brand: { tagline: "Freshly prepared for you", heroHeading: "Made fresh. Served with care.", heroDescription: "Explore the menu and find your new favourite.", logoUrl: "", logoWidth: 64, logoAlignment: "left", headerLayout: "compact" },
  typography: { headingFont: "system", bodyFont: "system", headingSize: 30, sectionHeadingSize: 22, productNameSize: 16, descriptionSize: 13, priceSize: 16, weight: 700, lineHeight: 1.45, letterSpacing: 0, alignment: "left" },
  colors: { page: "", header: "", hero: "", section: "", card: "", input: "", heading: "", body: "", muted: "", product: "", price: "", button: "", buttonText: "", border: "", navigation: "", accent: "" },
  sections: {
    hero: { enabled: true, title: "Today’s favourites", description: "Made fresh in our kitchen", background: "", spacing: 20, alignment: "left" },
    categories: { enabled: true, title: "Categories", description: "Browse by category", background: "", spacing: 16, alignment: "left" },
    search: { enabled: true, title: "Search menu", description: "Find a dish", background: "", spacing: 16, alignment: "left" },
    products: { enabled: true, title: "Our menu", description: "Prepared fresh for your table", background: "", spacing: 24, alignment: "left" },
  },
  sectionOrder: ["hero", "categories", "search", "products"],
  categories: { style: "pills", hidden: [], order: [] },
  productOverrides: {},
  productOrder: [],
  hiddenProductIds: [],
  products: { imageAspectRatio: "layout", imageFit: "cover", imagePosition: "center", radius: 16, spacing: 16, shadow: "soft", imageTreatment: "standard" },
  appearance: { borderRadius: 20, sectionGap: 20, shadow: "soft", animationEnabled: true, animationStyle: "lift" },
  floatingFoods: [],
  layoutOverrides: {},
  layoutThemes: {},
};

export function getAutoFoodPlacement(layoutId: GuestMenuLayoutId) {
  const placement = getGuestMenuAssetPlacement(layoutId);
  return {
    x: placement.desktop.x, y: placement.desktop.y, size: placement.desktop.size,
    mobileX: placement.mobile.x, mobileY: placement.mobile.y, mobileSize: placement.mobile.size,
    rotation: 0, opacity: 1, shadow: true, zIndex: 1, placementMode: "auto" as const,
  };
}

export function updateAutoFoodPlacements<T extends GuestMenuDesignConfig["floatingFoods"][number]>(foods: T[], layoutId: GuestMenuLayoutId): T[] {
  const placement = getAutoFoodPlacement(layoutId);
  return foods.map((food) => food.placementMode === "manual" ? food : { ...food, ...placement });
}

const safeText = (value: unknown, fallback: string, limit = 120) => typeof value === "string" ? value.trim().slice(0, limit) : fallback;
const safeAssetUrl = (value: unknown) => typeof value === "string" && (value.startsWith("/") && !value.startsWith("//") || /^https?:\/\//i.test(value)) ? value.slice(0, 1000) : "";
const safeNumber = (value: unknown, fallback: number, min: number, max: number) => typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const safeColor = (value: unknown, fallback: string) => typeof value === "string" && isSupportedThemeColor(value) ? value.trim() : fallback;
const safeChoice = <T extends string>(value: unknown, choices: readonly T[], fallback: T): T => typeof value === "string" && choices.includes(value as T) ? value as T : fallback;

export function normalizeGuestMenuDesignConfig(value: unknown): GuestMenuDesignConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) return structuredClone(DEFAULT_GUEST_MENU_DESIGN);
  const input = value as Record<string, unknown>;
  const record = (candidate: unknown) => candidate && typeof candidate === "object" && !Array.isArray(candidate) ? candidate as Record<string, unknown> : {};
  const brand = record(input.brand);
  const typography = record(input.typography);
  const colors = record(input.colors);
  const sections = record(input.sections);
  const categories = record(input.categories);
  const rawProductOverrides = record(input.productOverrides);
  const productOrder = Array.isArray(input.productOrder) ? [...new Set(input.productOrder.filter((id): id is string => typeof id === "string" && /^\d{1,12}$/.test(id)))].slice(0, 120) : [];
  const hiddenProductIds = Array.isArray(input.hiddenProductIds) ? [...new Set(input.hiddenProductIds.filter((id): id is string => typeof id === "string" && /^\d{1,12}$/.test(id)))].slice(0, 120) : [];
  const products = record(input.products);
  const appearance = record(input.appearance);
  const sectionOrder = Array.isArray(input.sectionOrder) ? input.sectionOrder.filter((item): item is GuestMenuSectionId => GUEST_MENU_SECTIONS.includes(item as GuestMenuSectionId)) : DEFAULT_GUEST_MENU_DESIGN.sectionOrder;
  const normalizedOrder = [...new Set(sectionOrder)];
  const normalizedSections = Object.fromEntries(GUEST_MENU_SECTIONS.map((id) => {
    const source = record(sections[id]);
    const fallback = DEFAULT_GUEST_MENU_DESIGN.sections[id];
    return [id, {
      enabled: typeof source.enabled === "boolean" ? source.enabled : fallback.enabled,
      title: safeText(source.title, fallback.title, 60), description: safeText(source.description, fallback.description, 160),
      background: safeColor(source.background, fallback.background), spacing: safeNumber(source.spacing, fallback.spacing, 0, 80),
      alignment: safeChoice(source.alignment, ["left", "center"] as const, fallback.alignment),
    }];
  })) as GuestMenuDesignConfig["sections"];
  const allowedColors = Object.fromEntries(Object.keys(DEFAULT_GUEST_MENU_DESIGN.colors).map((key) => [key, safeColor(colors[key], "")])) as GuestMenuDesignConfig["colors"];
  const hidden = Array.isArray(categories.hidden) ? categories.hidden.filter((item): item is string => typeof item === "string").slice(0, 80).map((item) => item.slice(0, 80)) : [];
  const categoryOrder = Array.isArray(categories.order) ? categories.order.filter((item): item is string => typeof item === "string").slice(0, 80).map((item) => item.slice(0, 80)) : [];
  const productOverrides = Object.fromEntries(Object.entries(rawProductOverrides).slice(0, 120).flatMap(([id, candidate]) => {
    if (!/^\d{1,12}$/.test(id) || !candidate || typeof candidate !== "object" || Array.isArray(candidate)) return [];
    const override = candidate as Record<string, unknown>;
    return [[id, {
      ...(typeof override.name === "string" ? { name: safeText(override.name, "", 120) } : {}),
      ...(typeof override.description === "string" ? { description: safeText(override.description, "", 500) } : {}),
      ...(typeof override.category === "string" ? { category: safeText(override.category, "", 80) } : {}),
      ...(typeof override.imageUrl === "string" ? { imageUrl: safeAssetUrl(override.imageUrl) } : {}),
      ...(typeof override.originalPath === "string" && /^guest-design-originals\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(png|jpg|webp)$/i.test(override.originalPath) ? { originalPath: override.originalPath } : {}),
      ...(typeof override.displayPath === "string" && /^[0-9a-f-]{36}\/guest-design\/[0-9a-f-]{36}\.(png|jpg|webp)$/i.test(override.displayPath) ? { displayPath: override.displayPath } : {}),
    }]];
  })) as GuestMenuDesignConfig["productOverrides"];
  const floatingFoods = Array.isArray(input.floatingFoods) ? input.floatingFoods.slice(0, 8).flatMap((candidate) => {
    const item = record(candidate);
    if (typeof item.id !== "string" || typeof item.url !== "string" || !/^https?:\/\//i.test(item.url)) return [];
    return [{
      id: item.id.slice(0, 64), url: item.url.slice(0, 1000),
      displayMode: item.displayMode === "photo" ? "photo" as const : "cutout" as const,
      placementMode: item.placementMode === "manual"
        || item.placementMode !== "auto" && (item.x !== 80 || item.y !== 45 || item.mobileX !== 82 || item.mobileY !== 25 || item.size !== 240 || item.mobileSize !== 120)
        ? "manual" as const : "auto" as const,
      ...(typeof item.originalPath === "string" && /^guest-design-originals\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(png|jpg|webp)$/i.test(item.originalPath) ? { originalPath: item.originalPath } : {}),
      ...(typeof item.displayPath === "string" && /^[0-9a-f-]{36}\/guest-design\/[0-9a-f-]{36}\.(png|jpg|webp)$/i.test(item.displayPath) ? { displayPath: item.displayPath } : {}),
      ...(typeof item.cutoutPath === "string" && /^[0-9a-f-]{36}\/guest-design\/[0-9a-f-]{36}\.(png|jpg|webp)$/i.test(item.cutoutPath) ? { cutoutPath: item.cutoutPath } : {}),
      ...(typeof item.originalUrl === "string" && /^https?:\/\//i.test(item.originalUrl) ? { originalUrl: item.originalUrl.slice(0, 1000) } : {}),
      alt: safeText(item.alt, "Decorative food cutout", 120), x: safeNumber(item.x, 50, 0, 100), y: safeNumber(item.y, 35, 0, 100),
      mobileX: safeNumber(item.mobileX, 75, 0, 100), mobileY: safeNumber(item.mobileY, 18, 0, 100), size: safeNumber(item.size, 260, 40, 720),
      mobileSize: safeNumber(item.mobileSize, 150, 32, 360), rotation: safeNumber(item.rotation, 0, -180, 180), opacity: safeNumber(item.opacity, 1, 0.05, 1),
      shadow: typeof item.shadow === "boolean" ? item.shadow : true, zIndex: safeNumber(item.zIndex, 1, 0, 10),
    }];
  }) : [];
  const normalized: GuestMenuDesignSurface = {
    version: 1,
    brand: {
      tagline: safeText(brand.tagline, DEFAULT_GUEST_MENU_DESIGN.brand.tagline, 80), heroHeading: safeText(brand.heroHeading, DEFAULT_GUEST_MENU_DESIGN.brand.heroHeading, 120),
      heroDescription: safeText(brand.heroDescription, DEFAULT_GUEST_MENU_DESIGN.brand.heroDescription, 240), logoUrl: safeAssetUrl(brand.logoUrl),
      logoWidth: safeNumber(brand.logoWidth, 64, 24, 180), logoAlignment: safeChoice(brand.logoAlignment, ["left", "center"] as const, "left"),
      headerLayout: safeChoice(brand.headerLayout, ["compact", "hero", "brand"] as const, "compact"),
    },
    typography: {
      headingFont: safeChoice(typography.headingFont, CSS_FONT_NAMES, "system"), bodyFont: safeChoice(typography.bodyFont, CSS_FONT_NAMES, "system"),
      headingSize: safeNumber(typography.headingSize, 30, 16, 60), sectionHeadingSize: safeNumber(typography.sectionHeadingSize, 22, 14, 40),
      productNameSize: safeNumber(typography.productNameSize, 16, 11, 32), descriptionSize: safeNumber(typography.descriptionSize, 13, 10, 24),
      priceSize: safeNumber(typography.priceSize, 16, 11, 32), weight: safeNumber(typography.weight, 700, 300, 900),
      lineHeight: safeNumber(typography.lineHeight, 1.45, 1, 2.2), letterSpacing: safeNumber(typography.letterSpacing, 0, -1, 8),
      alignment: safeChoice(typography.alignment, ["left", "center"] as const, "left"),
    },
    colors: allowedColors,
    sections: normalizedSections,
    sectionOrder: normalizedOrder.length ? normalizedOrder : [...GUEST_MENU_SECTIONS],
    categories: { style: safeChoice(categories.style, ["pills", "tabs", "chips"] as const, "pills"), hidden, order: categoryOrder },
    productOverrides,
    productOrder,
    hiddenProductIds,
    products: {
      imageAspectRatio: safeChoice(products.imageAspectRatio, ["layout", "4 / 3", "1 / 1", "16 / 9", "3 / 2"] as const, "layout"),
      imageFit: safeChoice(products.imageFit, ["cover", "contain"] as const, "cover"), imagePosition: safeChoice(products.imagePosition, ["center", "top", "bottom"] as const, "center"),
      radius: safeNumber(products.radius, 16, 0, 40), spacing: safeNumber(products.spacing, 16, 4, 40),
      shadow: safeChoice(products.shadow, ["none", "soft", "raised"] as const, "soft"), imageTreatment: safeChoice(products.imageTreatment, ["standard", "rounded", "floating"] as const, "standard"),
    },
    appearance: {
      borderRadius: safeNumber(appearance.borderRadius, 20, 0, 48), sectionGap: safeNumber(appearance.sectionGap, 20, 4, 64),
      shadow: safeChoice(appearance.shadow, ["none", "soft", "raised"] as const, "soft"), animationEnabled: typeof appearance.animationEnabled === "boolean" ? appearance.animationEnabled : true,
      animationStyle: safeChoice(appearance.animationStyle, ["fade", "lift", "none"] as const, "lift"),
    },
    floatingFoods,
  };
  const rawOverrides = record(input.layoutOverrides);
  const layoutOverrides = Object.fromEntries(GUEST_MENU_LAYOUTS.flatMap(({ id }) => {
    const rawOverride = rawOverrides[id];
    if (!rawOverride || typeof rawOverride !== "object" || Array.isArray(rawOverride)) return [];
    const normalizedOverride = normalizeGuestMenuDesignConfig({ ...(rawOverride as Record<string, unknown>), layoutOverrides: undefined, layoutThemes: undefined });
    const { layoutOverrides: nestedOverrides, layoutThemes: nestedThemes, ...surface } = normalizedOverride;
    void nestedOverrides;
    void nestedThemes;
    return [[id, surface]];
  })) as GuestMenuDesignConfig["layoutOverrides"];
  const rawThemes = record(input.layoutThemes);
  const layoutThemes = Object.fromEntries(GUEST_MENU_LAYOUTS.flatMap(({ id }) => {
    const candidate = record(rawThemes[id]);
    if (typeof candidate.themeId !== "string") return [];
    const resolved = resolveRestaurantTheme(candidate.themeId, candidate.customTheme);
    if (!resolved) return [];
    return [[id, { themeId: resolved.id, ...(resolved.custom ? { customTheme: resolved } : {}) }]];
  })) as GuestMenuDesignConfig["layoutThemes"];
  return { ...normalized, layoutOverrides, layoutThemes };
}

/** Public QR menus may use the processed cutout URL, but never receive source image references. */
export function toPublicGuestMenuDesignConfig(config: GuestMenuDesignConfig) {
  const publicSurface = (surface: GuestMenuDesignSurface) => ({
    ...surface,
    productOverrides: Object.fromEntries(Object.entries(surface.productOverrides).map(([id, item]) => [id, {
      ...(item.name !== undefined ? { name: item.name } : {}),
      ...(item.description !== undefined ? { description: item.description } : {}),
      ...(item.category !== undefined ? { category: item.category } : {}),
      ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
    }])),
    floatingFoods: surface.floatingFoods.map((food) => ({
      id: food.id, url: food.url, displayMode: food.displayMode || "cutout", placementMode: food.placementMode || "auto", alt: food.alt, x: food.x, y: food.y, mobileX: food.mobileX,
      mobileY: food.mobileY, size: food.size, mobileSize: food.mobileSize, rotation: food.rotation,
      opacity: food.opacity, shadow: food.shadow, zIndex: food.zIndex,
    })),
  });
  return {
    ...publicSurface(config),
    layoutOverrides: Object.fromEntries(Object.entries(config.layoutOverrides).map(([id, surface]) => [id, publicSurface(surface)])),
    layoutThemes: config.layoutThemes,
  };
}

export function resolveGuestMenuLayoutDesign(config: GuestMenuDesignConfig, layoutId: GuestMenuLayoutId): GuestMenuDesignConfig {
  const override = config.layoutOverrides[layoutId];
  return override ? { ...config, ...override, layoutOverrides: config.layoutOverrides, layoutThemes: config.layoutThemes } : config;
}

export function setGuestMenuLayoutDesign(config: GuestMenuDesignConfig, layoutId: GuestMenuLayoutId, surface: GuestMenuDesignSurface): GuestMenuDesignConfig {
  const { layoutOverrides: nestedOverrides, layoutThemes: nestedThemes, ...safeSurface } = surface as GuestMenuDesignSurface & Partial<Pick<GuestMenuDesignConfig, "layoutOverrides" | "layoutThemes">>;
  void nestedOverrides;
  void nestedThemes;
  return { ...config, layoutOverrides: { ...config.layoutOverrides, [layoutId]: safeSurface } };
}

export function setGuestMenuLayoutTheme(config: GuestMenuDesignConfig, layoutId: GuestMenuLayoutId, theme: RestaurantTheme): GuestMenuDesignConfig {
  return {
    ...config,
    layoutThemes: {
      ...config.layoutThemes,
      [layoutId]: { themeId: theme.id, ...(theme.custom ? { customTheme: theme } : {}) },
    },
  };
}

export function getGuestMenuLayoutTheme(config: GuestMenuDesignConfig, layoutId: GuestMenuLayoutId, fallback: RestaurantTheme): RestaurantTheme {
  const assignment = config.layoutThemes[layoutId];
  return assignment ? resolveRestaurantTheme(assignment.themeId, assignment.customTheme) || fallback : fallback;
}

export function isRestaurantOriginalPath(path: unknown, restaurantId: string): path is string {
  return typeof path === "string"
    && path.startsWith(`guest-design-originals/${restaurantId}/`)
    && /^guest-design-originals\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(png|jpg|webp)$/i.test(path);
}

export function isValidGuestMenuDesignConfig(value: unknown): value is GuestMenuDesignConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  try { return new TextEncoder().encode(JSON.stringify(value)).byteLength <= 65536; } catch { return false; }
}
