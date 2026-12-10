import { archiveOneEligibleBatch } from "@/lib/order-archive-worker";
import { authorizeArchiveRequest, noStoreJson } from "@/lib/order-archive-server";

export async function POST(request: Request) {
  const actor = await authorizeArchiveRequest(request);
  if (actor instanceof Response) return actor;
  if (process.env.ORDER_ARCHIVE_ENABLED !== "true" || process.env.ORDER_ARCHIVE_FIRST_RUN_APPROVAL !== "approved") {
    return noStoreJson({ error: "Archiving is disabled. Complete the dry-run review and set the explicit archive approval variables first." }, 409);
  }
  try {
    const body = await request.json().catch(() => ({})) as { restaurantId?: unknown };
    const selected = typeof body.restaurantId === "string" ? body.restaurantId : null;
    if (selected && !actor.isSuperAdmin && selected !== actor.restaurantId) return noStoreJson({ error: "You can only archive your own restaurant." }, 403);
    const scope = actor.isSuperAdmin ? selected : actor.restaurantId;
    const result = await archiveOneEligibleBatch(scope);
    return noStoreJson(result);
  } catch (error) {
    return noStoreJson({ error: error instanceof Error ? error.message : "Archive run failed." }, 500);
  }
}
