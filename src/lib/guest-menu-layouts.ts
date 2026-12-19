/** Registered public QR Guest Menu layouts. Keep existing IDs stable for saved restaurant assignments. */
export const TORTILLA_GUEST_MENU_LAYOUT_ID = "tortilla-qr-menu" as const;
export const ANTIGRAVITY_GUEST_MENU_LAYOUT_ID = "next-age-agency-qr-menu" as const;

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
  {
    id: ANTIGRAVITY_GUEST_MENU_LAYOUT_ID,
    name: "Antigravity · Next Age Agency",
    presentation: {
      mobileColumns: 2,
      tabletColumns: 2,
      desktopColumns: 2,
      imageAspectRatio: "1 / 1",
      cardRadius: "1.25rem",
      motion: "220ms",
      categoryStyle: "arc",
      sectionOrder: ["hero", "categories", "search", "products"],
      visibleSections: { hero: true, categories: true, search: true, products: true },
    },
    assetPlacement: {
      desktop: { x: 80, y: 58, size: 220 },
      mobile: { x: 80, y: 72, size: 112 },
      photoColumns: 2,
      photoAspectRatio: "1 / 1",
      photoAlignment: "center",
    },
  },
] as const;

export type GuestMenuLayoutId = (typeof GUEST_MENU_LAYOUTS)[number]["id"];
export type GuestMenuPresentation = (typeof GUEST_MENU_LAYOUTS)[number]["presentation"];
export type GuestMenuAssetPlacement = (typeof GUEST_MENU_LAYOUTS)[number]["assetPlacement"];

export function getGuestMenuPresentation(id: GuestMenuLayoutId): GuestMenuPresentation {
  return GUEST_MENU_LAYOUTS.find((layout) => layout.id === id)!.presentation;
}

export function getGuestMenuAssetPlacement(id: GuestMenuLayoutId): GuestMenuAssetPlacement {
  return GUEST_MENU_LAYOUTS.find((layout) => layout.id === id)!.assetPlacement;
}

export function isGuestMenuLayoutId(value: string | null | undefined): value is GuestMenuLayoutId {
  return GUEST_MENU_LAYOUTS.some((layout) => layout.id === value);
}

/** Unknown historical values safely fall back to the original Tortilla assignment. */
export function normalizeGuestMenuLayoutId(value: string | null | undefined): GuestMenuLayoutId {
  return isGuestMenuLayoutId(value) ? value : TORTILLA_GUEST_MENU_LAYOUT_ID;
}
