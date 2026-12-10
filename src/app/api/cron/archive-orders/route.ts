import { archiveEligibleRestaurants } from "@/lib/order-archive-worker";
import { noStoreJson } from "@/lib/order-archive-server";

export const maxDuration = 60;

export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET;
  if (!expected || request.headers.get("authorization") !== `Bearer ${expected}`) {
    return noStoreJson({ error: "Unauthorized scheduled archive request." }, 401);
  }
  if (process.env.ORDER_ARCHIVE_ENABLED !== "true" || process.env.ORDER_ARCHIVE_FIRST_RUN_APPROVAL !== "approved") {
    return noStoreJson({ skipped: true, message: "Order archiving is safely disabled pending dry-run review and explicit approval." });
  }
  try {
    const result = await archiveEligibleRestaurants();
    return noStoreJson(result, result.failures.length ? 500 : 200);
  } catch (error) {
    return noStoreJson({ error: error instanceof Error ? error.message : "Scheduled archive failed." }, 500);
  }
}
