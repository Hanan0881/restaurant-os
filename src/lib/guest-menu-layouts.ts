export const GUEST_MENU_LAYOUTS = [
  { id: "clean-cart", name: "Clean Cart Experience", presentation: { mobileColumns: 2, tabletColumns: 3, desktopColumns: 4, imageAspectRatio: "4 / 3", cardRadius: "1rem", motion: "160ms", categoryStyle: "pills", sectionOrder: ["search", "categories", "products"], visibleSections: { search: true, categories: true, products: true } } },
  { id: "editorial-food", name: "Editorial Food Experience", presentation: { mobileColumns: 2, tabletColumns: 3, desktopColumns: 4, imageAspectRatio: "4 / 3", cardRadius: "1.5rem", motion: "220ms", categoryStyle: "tabs", sectionOrder: ["categories", "search", "products"], visibleSections: { search: true, categories: true, products: true } } },
  { id: "dark-premium", name: "Dark Premium Experience", presentation: { mobileColumns: 2, tabletColumns: 3, desktopColumns: 4, imageAspectRatio: "4 / 3", cardRadius: "1rem", motion: "180ms", categoryStyle: "pills", sectionOrder: ["categories", "search", "products"], visibleSections: { search: true, categories: true, products: true } } },
  { id: "branded-home", name: "Branded Restaurant Homepage", presentation: { mobileColumns: 2, tabletColumns: 3, desktopColumns: 4, imageAspectRatio: "16 / 9", cardRadius: "1.5rem", motion: "200ms", categoryStyle: "tabs", sectionOrder: ["categories", "search", "products"], visibleSections: { search: true, categories: true, products: true } } },
  { id: "product-studio", name: "Advanced Product Experience", presentation: { mobileColumns: 1, tabletColumns: 1, desktopColumns: 1, imageAspectRatio: "1 / 1", cardRadius: "1rem", motion: "160ms", categoryStyle: "pills", sectionOrder: ["search", "categories", "products"], visibleSections: { search: true, categories: true, products: true } } },
  { id: "compact-explorer", name: "Compact Food Explorer", presentation: { mobileColumns: 2, tabletColumns: 3, desktopColumns: 4, imageAspectRatio: "4 / 3", cardRadius: "0.75rem", motion: "120ms", categoryStyle: "tabs", sectionOrder: ["search", "categories", "products"], visibleSections: { search: true, categories: true, products: true } } },
  { id: "signature-atelier", name: "Signature Atelier", presentation: { mobileColumns: 2, tabletColumns: 3, desktopColumns: 4, imageAspectRatio: "16 / 9", cardRadius: "1.75rem", motion: "240ms", categoryStyle: "pills", sectionOrder: ["categories", "search", "products"], visibleSections: { search: true, categories: true, products: true } } },
  { id: "culinary-magazine", name: "Culinary Magazine", presentation: { mobileColumns: 2, tabletColumns: 3, desktopColumns: 4, imageAspectRatio: "4 / 3", cardRadius: "0.5rem", motion: "180ms", categoryStyle: "tabs", sectionOrder: ["categories", "search", "products"], visibleSections: { search: true, categories: true, products: true } } },
  { id: "motion-glass", name: "Motion Glass", presentation: { mobileColumns: 2, tabletColumns: 3, desktopColumns: 4, imageAspectRatio: "4 / 3", cardRadius: "1.25rem", motion: "180ms", categoryStyle: "pills", sectionOrder: ["search", "categories", "products"], visibleSections: { search: true, categories: true, products: true } } },
  { id: "chef-journey", name: "Chef's Signature Journey", presentation: { mobileColumns: 2, tabletColumns: 3, desktopColumns: 4, imageAspectRatio: "16 / 9", cardRadius: "1.5rem", motion: "200ms", categoryStyle: "tabs", sectionOrder: ["categories", "search", "products"], visibleSections: { search: true, categories: true, products: true } } },
] as const;

export type GuestMenuLayoutId = (typeof GUEST_MENU_LAYOUTS)[number]["id"];
export type GuestMenuPresentation = (typeof GUEST_MENU_LAYOUTS)[number]["presentation"];

export function getGuestMenuPresentation(id: GuestMenuLayoutId): GuestMenuPresentation {
  return GUEST_MENU_LAYOUTS.find((layout) => layout.id === id)!.presentation;
}

export function isGuestMenuLayoutId(value: string | null | undefined): value is GuestMenuLayoutId {
  return GUEST_MENU_LAYOUTS.some((layout) => layout.id === value);
}
