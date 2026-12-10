import { createHash, randomUUID } from "node:crypto";
import { createZip, readAndVerifyZip } from "@/lib/order-archive-zip";
import { createArchiveServiceClient } from "@/lib/order-archive-server";

const BUCKET = "order-archives";
const MAX_ORDERS_PER_BATCH = 250;
const PAGE_SIZE = 500;
const terminalStatuses = ["Completed", "Cancelled"];

type AnyRow = Record<string, unknown>;
type ArchivedRow = {
  archive_id: string;
  restaurant_id: string;
  order_id: number;
  order_number: string;
  order_date: string;
  status: string;
  total_amount: number;
  order_snapshot: AnyRow;
  order_items_snapshot: AnyRow[];
};

function sha256(data: Uint8Array | string) {
  return createHash("sha256").update(data).digest("hex");
}

function jsonBytes(value: unknown) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function fetchAll<T extends AnyRow>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await query(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const page = data || [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

function periodFor(dateString: string) {
  const date = new Date(dateString);
  if (!Number.isFinite(date.getTime())) throw new Error("An order has an invalid business date.");
  // Restaurant OS currently treats Asia/Karachi as the business calendar.
  const businessDate = new Date(date.getTime() + 5 * 60 * 60 * 1000);
  const year = businessDate.getUTCFullYear();
  const month = businessDate.getUTCMonth() + 1;
  const monthText = String(month).padStart(2, "0");
  const offsetMs = 5 * 60 * 60 * 1000;
  return {
    year,
    month,
    start: `${year}-${monthText}-01`,
    end: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10),
    startAt: new Date(Date.UTC(year, month - 1, 1) - offsetMs).toISOString(),
    endAt: new Date(Date.UTC(year, month, 1) - offsetMs).toISOString(),
    path: `restaurants/${year}/${monthText}`,
  };
}

function assertTenantArchive(restaurantId: string, orders: AnyRow[], items: AnyRow[]) {
  const ids = new Set(orders.map((row) => Number(row.id)));
  if (orders.some((row) => row.restaurant_id !== restaurantId)) throw new Error("Order tenant consistency check failed.");
  if (items.some((row) => row.restaurant_id !== restaurantId || !ids.has(Number(row.order_id)))) {
    throw new Error("Order item tenant or relationship verification failed.");
  }
}

async function verifyRelatedRows(supabase: ReturnType<typeof createArchiveServiceClient>, restaurantId: string, orders: AnyRow[]) {
  const referenceIds = (key: string) => [...new Set(orders.map((row) => row[key]).filter((value) => value != null).map(String))];
  const checks: [string, string][] = [
    ["customers", "customer_id"],
    ["restaurant_tables", "restaurant_table_id"],
    ["table_sessions", "table_session_id"],
  ];
  for (const [table, field] of checks) {
    const ids = referenceIds(field);
    if (!ids.length) continue;
    const { data, error } = await supabase.from(table).select("id")
      .eq("restaurant_id", restaurantId).in("id", ids);
    if (error) throw new Error(`Could not verify ${table} references: ${error.message}`);
    if ((data || []).length !== ids.length) throw new Error(`One or more ${table} references are missing or cross-tenant.`);
  }
}

function verifyArchiveZip(zip: Buffer, expected: { orders: AnyRow[]; items: AnyRow[]; restaurantId: string; inventoryTransactions: AnyRow[] }) {
  const files = readAndVerifyZip(zip);
  const byName = new Map(files.map((file) => [file.name, file.data]));
  for (const name of ["orders.json", "order_items.json", "payments.json", "related_records.json", "manifest.json"]) {
    if (!byName.has(name)) throw new Error(`Archive is missing ${name}.`);
  }
  const orders = JSON.parse(byName.get("orders.json")!.toString("utf8")) as AnyRow[];
  const items = JSON.parse(byName.get("order_items.json")!.toString("utf8")) as AnyRow[];
  const payments = JSON.parse(byName.get("payments.json")!.toString("utf8")) as AnyRow[];
  const related = JSON.parse(byName.get("related_records.json")!.toString("utf8")) as AnyRow;
  const inventoryTransactions = Array.isArray(related.inventory_transactions) ? related.inventory_transactions as AnyRow[] : [];
  const manifest = JSON.parse(byName.get("manifest.json")!.toString("utf8")) as AnyRow;
  if (orders.length !== expected.orders.length || items.length !== expected.items.length) {
    throw new Error("Archive record counts do not match the exported snapshots.");
  }
  assertTenantArchive(expected.restaurantId, orders, items);
  const orderIds = new Set(orders.map((order) => Number(order.id)));
  if (inventoryTransactions.length !== expected.inventoryTransactions.length
      || inventoryTransactions.some((transaction) => transaction.restaurant_id !== expected.restaurantId || !orderIds.has(Number(transaction.order_id)))) {
    throw new Error("Inventory transaction relationship or tenant verification failed.");
  }
  if (orders.some((row) => row.restaurant_id !== expected.restaurantId)
      || related.restaurant_id !== expected.restaurantId
      || manifest.restaurant_id !== expected.restaurantId
      || payments.length !== orders.length) {
    throw new Error("Archive contains a tenant mismatch or incomplete payment projection.");
  }
  const checksums = manifest.checksums as Record<string, string>;
  for (const name of ["orders.json", "order_items.json", "payments.json", "related_records.json"]) {
    if (checksums?.[name] !== sha256(byName.get(name)!)) throw new Error(`Archive checksum failed for ${name}.`);
  }
  if (manifest.order_count !== orders.length || manifest.order_item_count !== items.length) {
    throw new Error("Archive manifest counts are inconsistent.");
  }
  return { manifest, orders, items };
}

export async function archiveOneEligibleBatch(restaurantScope?: string | null) {
  const supabase = createArchiveServiceClient();
  const cutoff = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
  let oldestQuery = supabase.from("orders").select("restaurant_id, created_at")
    .lt("created_at", cutoff.toISOString()).in("status", terminalStatuses)
    .order("created_at", { ascending: true }).limit(1);
  if (restaurantScope) oldestQuery = oldestQuery.eq("restaurant_id", restaurantScope);
  const { data: oldest, error: oldestError } = await oldestQuery;
  if (oldestError) throw new Error(`Could not find eligible orders: ${oldestError.message}`);
  if (!oldest?.length) return { archived: 0, message: "No eligible orders were found." };
  const restaurantId = String(oldest[0].restaurant_id);
  const period = periodFor(String(oldest[0].created_at));
  const lockToken = randomUUID();
  const storagePath = `${restaurantId}/${period.path}/orders-${lockToken}.zip`;
  const { data: archiveId, error: claimError } = await supabase.rpc("claim_order_archive_period", {
    p_restaurant_id: restaurantId,
    p_period_start: period.start,
    p_period_end: period.end,
    p_cutoff_at: cutoff.toISOString(),
    p_storage_path: storagePath,
    p_lock_token: lockToken,
  });
  if (claimError) throw new Error(`Could not claim archive period: ${claimError.message}`);
  if (!archiveId) return { archived: 0, message: "This restaurant archive period is already being processed." };

  try {
    const { data: candidateOrders, error: candidateError } = await supabase.from("orders").select("*")
      .eq("restaurant_id", restaurantId)
      .gte("created_at", period.startAt)
      .lt("created_at", period.endAt)
      .lt("created_at", cutoff.toISOString()).in("status", terminalStatuses)
      .order("created_at", { ascending: true }).limit(MAX_ORDERS_PER_BATCH);
    if (candidateError) throw new Error(candidateError.message);
    const sourceOrders = (candidateOrders || []) as AnyRow[];
    if (!sourceOrders.length) throw new Error("The selected archive period no longer has eligible orders.");
    await verifyRelatedRows(supabase, restaurantId, sourceOrders);
    const sourceIds = sourceOrders.map((row) => Number(row.id));
    const sourceItems = await fetchAll<AnyRow>((from, to) => supabase.from("order_items").select("*")
      .eq("restaurant_id", restaurantId).in("order_id", sourceIds).order("id").range(from, to));
    const inventoryTransactions = await fetchAll<AnyRow>((from, to) => supabase.from("inventory_transactions").select("*")
      .eq("restaurant_id", restaurantId).in("order_id", sourceIds).order("id").range(from, to));
    assertTenantArchive(restaurantId, sourceOrders, sourceItems);
    const sourceIdSet = new Set(sourceIds);
    if (inventoryTransactions.some((transaction) => transaction.restaurant_id !== restaurantId || !sourceIdSet.has(Number(transaction.order_id)))) {
      throw new Error("Inventory transaction tenant or order relationship check failed.");
    }
    const itemsByOrder = new Map<number, AnyRow[]>();
    for (const item of sourceItems) {
      const orderId = Number(item.order_id);
      itemsByOrder.set(orderId, [...(itemsByOrder.get(orderId) || []), item]);
    }
    const sourceSnapshots: ArchivedRow[] = sourceOrders.map((order) => ({
      archive_id: String(archiveId),
      restaurant_id: restaurantId,
      order_id: Number(order.id),
      order_number: String(order.order_number),
      order_date: String(order.created_at),
      status: String(order.status),
      total_amount: Number(order.total_amount || 0),
      order_snapshot: order,
      order_items_snapshot: itemsByOrder.get(Number(order.id)) || [],
    }));

    const orders = sourceOrders;
    const items = sourceItems;
    assertTenantArchive(restaurantId, orders, items);
    const orderTableIds = [...new Set(orders.map((row) => row.restaurant_table_id).filter((id) => id != null))];
    const sessionIds = [...new Set(orders.map((row) => row.table_session_id).filter((id) => id != null))];
    const customerIds = [...new Set(orders.map((row) => row.customer_id).filter((id) => id != null))];
    const relatedRecords = {
      restaurant_id: restaurantId,
      customers: customerIds,
      restaurant_tables: orderTableIds,
      table_sessions: sessionIds,
      inventory_transactions: inventoryTransactions,
      payment_records: "No separate payment table is present; original payment fields are in orders.json and payments.json.",
    };
    const payments = orders.map((order) => ({
      restaurant_id: order.restaurant_id,
      order_id: order.id,
      order_number: order.order_number,
      payment_method: order.payment_method ?? null,
      payment_status: order.payment_status ?? null,
      subtotal: order.subtotal ?? null,
      tax: order.tax ?? null,
      discount: order.discount ?? null,
      total_amount: order.total_amount ?? null,
      created_at: order.created_at,
    }));
    const payloads = new Map<string, Buffer>([
      ["orders.json", jsonBytes(orders)],
      ["order_items.json", jsonBytes(items)],
      ["payments.json", jsonBytes(payments)],
      ["related_records.json", jsonBytes(relatedRecords)],
    ]);
    const manifest = {
      restaurant_id: restaurantId,
      archive_period: { year: period.year, month: period.month, start: period.start, end: period.end },
      business_timezone: "Asia/Karachi",
      archive_created_at: new Date().toISOString(),
      cutoff_date: cutoff.toISOString(),
      order_count: orders.length,
      order_item_count: items.length,
      inventory_transaction_count: inventoryTransactions.length,
      schema_archive_version: 1,
      checksums: Object.fromEntries([...payloads.entries()].map(([name, bytes]) => [name, sha256(bytes)])),
      archive_status: "created_pending_source_deletion",
      payment_source: "orders.payment_* fields; no separate payments table",
    };
    const zip = createZip([
      ...[...payloads.entries()].map(([name, data]) => ({ name, data })),
      { name: "manifest.json", data: jsonBytes(manifest) },
    ]);
    verifyArchiveZip(zip, { orders, items, restaurantId, inventoryTransactions });
    const zipHash = sha256(zip);
    const { error: uploadError } = await supabase.storage.from(BUCKET).upload(storagePath, zip, {
      contentType: "application/zip", upsert: true, cacheControl: "0",
    });
    if (uploadError) throw new Error(`Could not store archive ZIP: ${uploadError.message}`);
    const { data: downloaded, error: downloadError } = await supabase.storage.from(BUCKET).download(storagePath);
    if (downloadError || !downloaded) throw new Error(`Could not verify stored archive ZIP: ${downloadError?.message || "download was empty"}`);
    const storedZip = Buffer.from(await downloaded.arrayBuffer());
    if (sha256(storedZip) !== zipHash) throw new Error("Stored ZIP checksum does not match the uploaded archive.");
    verifyArchiveZip(storedZip, { orders, items, restaurantId, inventoryTransactions });

    for (let index = 0; index < sourceSnapshots.length; index += 100) {
      const { error } = await supabase.from("archived_orders").upsert(
        sourceSnapshots.slice(index, index + 100).map((row) => ({ ...row, source_removed_at: null, restored_at: null, restored_by: null })),
        { onConflict: "restaurant_id,order_id" },
      );
      if (error) throw new Error(`Could not write verified order snapshots: ${error.message}`);
    }
    const { error: verifyError } = await supabase.rpc("mark_order_archive_verified", {
      p_archive_id: archiveId,
      p_lock_token: lockToken,
      p_manifest: manifest,
      p_order_count: orders.length,
      p_item_count: items.length,
      p_zip_bytes: storedZip.length,
      p_zip_sha256: zipHash,
    });
    if (verifyError) throw new Error(`Could not record archive verification: ${verifyError.message}`);
    const { data: deletedCount, error: finalizeError } = await supabase.rpc("finalize_order_archive", {
      p_archive_id: archiveId,
      p_lock_token: lockToken,
      p_order_ids: sourceIds,
    });
    if (finalizeError) throw new Error(`Archive verified, but source-order deletion did not complete: ${finalizeError.message}`);
    return { archived: Number(deletedCount || 0), archiveId, restaurantId, period: { year: period.year, month: period.month }, zipBytes: storedZip.length };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown archive job error.";
    await supabase.rpc("fail_order_archive_run", { p_archive_id: archiveId, p_lock_token: lockToken, p_message: message });
    throw error;
  }
}

export async function archiveEligibleRestaurants() {
  const supabase = createArchiveServiceClient();
  const restaurants = await fetchAll<AnyRow>((from, to) => supabase.from("restaurants")
    .select("id").order("id").range(from, to));
  const { data: recentRuns, error: recentRunsError } = await supabase.from("order_archive_runs")
    .select("restaurant_id, created_at").order("created_at", { ascending: false }).limit(1000);
  if (recentRunsError) throw new Error(`Could not load archive scheduling history: ${recentRunsError.message}`);
  const lastRun = new Map<string, number>();
  for (const run of recentRuns || []) {
    if (!lastRun.has(run.restaurant_id)) lastRun.set(run.restaurant_id, new Date(run.created_at).getTime());
  }
  restaurants.sort((left, right) => {
    const leftRun = lastRun.get(String(left.id)) ?? Number.NEGATIVE_INFINITY;
    const rightRun = lastRun.get(String(right.id)) ?? Number.NEGATIVE_INFINITY;
    return leftRun - rightRun || String(left.id).localeCompare(String(right.id));
  });
  const results: { restaurantId: string; result?: Awaited<ReturnType<typeof archiveOneEligibleBatch>>; error?: string }[] = [];
  for (const restaurant of restaurants) {
    const restaurantId = String(restaurant.id);
    try {
      results.push({ restaurantId, result: await archiveOneEligibleBatch(restaurantId) });
    } catch (error) {
      results.push({ restaurantId, error: error instanceof Error ? error.message : "Unknown archive job error." });
    }
  }
  const archived = results.reduce((total, row) => total + Number(row.result?.archived || 0), 0);
  const failures = results.filter((row) => row.error);
  return { archived, restaurantCount: restaurants.length, failures, results };
}

export async function getDryRunReport(restaurantScope?: string | null, offset = 0, pageSize = 500) {
  const supabase = createArchiveServiceClient();
  const cutoff = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
  let query = supabase.from("orders").select("id, restaurant_id, order_number, created_at, order_type, status, payment_status, total_amount", { count: "exact" })
    .lt("created_at", cutoff.toISOString()).in("status", terminalStatuses)
    .order("created_at", { ascending: true }).range(offset, offset + pageSize - 1);
  if (restaurantScope) query = query.eq("restaurant_id", restaurantScope);
  const { data, count, error } = await query;
  if (error) throw new Error(`Could not build archive dry run: ${error.message}`);
  const rows = data || [];
  const grouped = new Map<string, number>();
  for (const row of rows) {
    const period = periodFor(row.created_at).start;
    grouped.set(`${row.restaurant_id}:${period}`, (grouped.get(`${row.restaurant_id}:${period}`) || 0) + 1);
  }
  return {
    cutoff: cutoff.toISOString(),
    totalEligible: count || 0,
    offset,
    pageSize,
    nextOffset: offset + rows.length < (count || 0) ? offset + rows.length : null,
    rows,
    shownGroups: Array.from(grouped, ([key, orders]) => ({ key, orders })),
  };
}
