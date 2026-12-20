"use client";

import { useSearchParams } from "next/navigation";
import StaffAccessClient from "./staff-access-client";

export default function StaffWorkspace() {
  const section = useSearchParams().get("section");
  const view = section === "attendance" || section === "shifts" ? section : "management";
  return <StaffAccessClient section={view} />;
}
