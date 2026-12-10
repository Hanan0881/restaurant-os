import { authorizeArchiveRequest, hasArchiveScope, noStoreJson } from "@/lib/order-archive-server";

export async function POST(request: Request, context: { params: Promise<{ orderId: string }> }) {
  try {
    const actor = await authorizeArchiveRequest(request);
    if (actor instanceof Response) return actor;
    const { orderId: rawId } = await context.params;
    if (!/^\d+$/.test(rawId)) return noStoreJson({ error: "Invalid archived order ID." }, 400);
    const { data: archived, error: findError } = await actor.service.from("archived_orders")
      .select("restaurant_id, order_id, order_number, restored_at")
      .eq("order_id", Number(rawId)).not("source_removed_at", "is", null).maybeSingle();
    if (findError || !archived) return noStoreJson({ error: findError?.message || "Archived order not found." }, 404);
    if (!hasArchiveScope(actor, archived.restaurant_id)) return noStoreJson({ error: "You cannot restore another restaurant's order." }, 403);
    const { error } = await actor.service.rpc("restore_archived_order", {
      p_restaurant_id: archived.restaurant_id,
      p_order_id: Number(rawId),
      p_actor: actor.user.id,
    });
    if (error) return noStoreJson({ error: error.message }, 409);
    return noStoreJson({ restored: true, orderId: Number(rawId), orderNumber: archived.order_number });
  } catch (error) {
    return noStoreJson({ error: error instanceof Error ? error.message : "Could not restore the archived order." }, 500);
  }
}
