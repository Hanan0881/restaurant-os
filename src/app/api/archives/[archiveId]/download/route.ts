import { authorizeArchiveRequest, hasArchiveScope, noStoreJson } from "@/lib/order-archive-server";

export async function GET(request: Request, context: { params: Promise<{ archiveId: string }> }) {
  try {
    const actor = await authorizeArchiveRequest(request);
    if (actor instanceof Response) return actor;
    const { archiveId } = await context.params;
    const { data: run, error } = await actor.service.from("order_archive_runs")
      .select("id, restaurant_id, status, storage_bucket, storage_path")
      .eq("id", archiveId).maybeSingle();
    if (error || !run) return noStoreJson({ error: error?.message || "Archive not found." }, 404);
    if (!hasArchiveScope(actor, run.restaurant_id)) return noStoreJson({ error: "You cannot access another restaurant's archive." }, 403);
    if (run.status !== "complete") return noStoreJson({ error: "Only completed, verified archives can be downloaded." }, 409);
    const { data, error: linkError } = await actor.service.storage.from(run.storage_bucket)
      .createSignedUrl(run.storage_path, 60);
    if (linkError || !data?.signedUrl) return noStoreJson({ error: linkError?.message || "Could not create a private download link." }, 500);
    return noStoreJson({ url: data.signedUrl, expiresInSeconds: 60 });
  } catch (error) {
    return noStoreJson({ error: error instanceof Error ? error.message : "Could not prepare the archive download." }, 500);
  }
}
