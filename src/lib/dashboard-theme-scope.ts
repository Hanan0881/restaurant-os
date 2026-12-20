export type DashboardThemeScope =
  | { kind: "restaurant"; id: string }
  | { kind: "platform"; id: string }
  | null;

export function dashboardThemeScope(restaurantId: string | null, superAdminUserId: string | null): DashboardThemeScope {
  if (restaurantId) return { kind: "restaurant", id: restaurantId };
  if (superAdminUserId) return { kind: "platform", id: superAdminUserId };
  return null;
}

export function dashboardThemeKeys(scope: NonNullable<DashboardThemeScope>) {
  return scope.kind === "restaurant"
    ? { selection: `restaurant-theme:${scope.id}`, customs: `restaurant-themes:${scope.id}` }
    : { selection: `platform-theme:${scope.id}`, customs: `platform-themes:${scope.id}` };
}
