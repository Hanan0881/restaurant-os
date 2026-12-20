export type Assignment = { waiterId: string; tableId: number };
export type AssignmentEvent = Assignment & {
  id: string;
  waiterName: string;
  tableName: string;
  action: "Assigned" | "Removed";
  at: string;
};

export function assignmentKey(value: Assignment) {
  return `${value.waiterId}:${value.tableId}`;
}

export function updateAssignments(
  current: Assignment[], waiterId: string, tableIds: number[],
  waiterName: string, tableNames: Map<number, string>, at: string,
): { assignments: Assignment[]; events: AssignmentEvent[] } {
  const wanted = new Set(tableIds);
  const existing = new Set(current.filter((a) => a.waiterId === waiterId).map((a) => a.tableId));
  const events: AssignmentEvent[] = [];
  const record = (tableId: number, action: AssignmentEvent["action"]) => events.push({
    id: `${at}:${waiterId}:${tableId}:${action}`, waiterId, tableId, waiterName,
    tableName: tableNames.get(tableId) || `Table ${tableId}`, action, at,
  });
  for (const id of existing) if (!wanted.has(id)) record(id, "Removed");
  for (const id of wanted) if (!existing.has(id)) record(id, "Assigned");
  return {
    assignments: [...current.filter((a) => a.waiterId !== waiterId), ...Array.from(wanted, (tableId) => ({ waiterId, tableId }))],
    events,
  };
}

export function historyStart(period: string, now: Date): Date | null {
  if (period === "all") return null;
  const start = new Date(now);
  if (period === "7" || period === "30") start.setDate(start.getDate() - Number(period));
  else {
    const months = Number(period);
    if (![3, 6, 12].includes(months)) throw new Error("Invalid history period");
    const day = start.getDate();
    start.setDate(1);
    start.setMonth(start.getMonth() - months);
    const lastDay = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
    start.setDate(Math.min(day, lastDay));
  }
  return start;
}
