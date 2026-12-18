/** The single public QR Guest Menu design. Old layout IDs are no longer selectable or renderable. */
export const TORTILLA_GUEST_MENU_LAYOUT_ID = "tortilla-qr-menu" as const;

export const GUEST_MENU_LAYOUTS = [
  {
    id: TORTILLA_GUEST_MENU_LAYOUT_ID,
    name: "Tortilla QR Menu",
    presentation: {
      mobileColumns: 2,
      tabletColumns: 2,
      desktopColumns: 2,
      imageAspectRatio: "4 / 3",
      cardRadius: "1.15rem",
      motion: "180ms",
      categoryStyle: "pills",
      sectionOrder: ["hero", "categories", "search", "products"],
      visibleSections: { hero: true, categories: true, search: true, products: true },
    },
    assetPlacement: {
      desktop: { x: 82, y: 58, size: 220 },
      mobile: { x: 82, y: 72, size: 112 },
      photoColumns: 2,
      photoAspectRatio: "4 / 3",
      photoAlignment: "left",
    },
  },
] as const;

export type GuestMenuLayoutId = typeof TORTILLA_GUEST_MENU_LAYOUT_ID;
export type GuestMenuPresentation = (typeof GUEST_MENU_LAYOUTS)[number]["presentation"];
export type GuestMenuAssetPlacement = (typeof GUEST_MENU_LAYOUTS)[number]["assetPlacement"];

export function getGuestMenuPresentation(_id: GuestMenuLayoutId): GuestMenuPresentation {
  void _id;
  return GUEST_MENU_LAYOUTS[0].presentation;
}

export function getGuestMenuAssetPlacement(_id: GuestMenuLayoutId): GuestMenuAssetPlacement {
  void _id;
  return GUEST_MENU_LAYOUTS[0].assetPlacement;
}

export function isGuestMenuLayoutId(value: string | null | undefined): value is GuestMenuLayoutId {
  return value === TORTILLA_GUEST_MENU_LAYOUT_ID;
}

/** Persisted legacy assignments are normalized to the only supported design at read time. */
export function normalizeGuestMenuLayoutId(_value: string | null | undefined): GuestMenuLayoutId {
  void _value;
  return TORTILLA_GUEST_MENU_LAYOUT_ID;
}
