export type AppRole = "admin" | "kitchen" | "waiter" | "cashier";

export const roleHome: Record<AppRole, string> = {
  admin: "/",
  kitchen: "/orders",
  waiter: "/pos",
  cashier: "/orders",
};

export const roleLabels: Record<AppRole, string> = {
  admin: "Administrator",
  kitchen: "Kitchen & Inventory Staff",
  waiter: "Waiter",
  cashier: "Cashier",
};

const rolePaths: Record<AppRole, string[]> = {
  admin: ["/", "/orders", "/pos", "/menu", "/recipes", "/recipe-costing", "/inventory", "/suppliers", "/purchases", "/supplier-payments", "/tables", "/kitchen", "/customers", "/analytics", "/archived-orders", "/staff", "/activity", "/settings", "/change-password"],
  kitchen: ["/orders", "/kitchen", "/recipes", "/recipe-costing", "/inventory", "/purchases", "/settings", "/change-password"],
  waiter: ["/pos", "/orders", "/tables", "/settings", "/change-password"],
  cashier: ["/orders", "/pos", "/settings", "/change-password"],
};

export function canAccessPath(role: AppRole, pathname: string) {
  return rolePaths[role].includes(pathname);
}
