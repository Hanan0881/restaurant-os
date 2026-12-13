"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { AppRole } from "../lib/app-roles";

const AppRoleContext = createContext<AppRole | null>(null);
const SuperAdminContext = createContext(false);

export function AppRoleProvider({ role, isSuperAdmin = false, children }: { role: AppRole; isSuperAdmin?: boolean; children: ReactNode }) {
  return <AppRoleContext.Provider value={role}><SuperAdminContext.Provider value={isSuperAdmin}>{children}</SuperAdminContext.Provider></AppRoleContext.Provider>;
}

export function useAppRole() {
  return useContext(AppRoleContext);
}

export function useIsSuperAdmin() {
  return useContext(SuperAdminContext);
}
