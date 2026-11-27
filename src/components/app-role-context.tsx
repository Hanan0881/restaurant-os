"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { AppRole } from "../lib/app-roles";

const AppRoleContext = createContext<AppRole | null>(null);

export function AppRoleProvider({ role, children }: { role: AppRole; children: ReactNode }) {
  return <AppRoleContext.Provider value={role}>{children}</AppRoleContext.Provider>;
}

export function useAppRole() {
  return useContext(AppRoleContext);
}
