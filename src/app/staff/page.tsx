import { Suspense } from "react";
import StaffWorkspace from "./staff-workspace";

export const instant = false;

export default function StaffPage() {
  return <Suspense fallback={null}><StaffWorkspace /></Suspense>;
}
