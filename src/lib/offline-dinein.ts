import type { SupabaseClient } from "@supabase/supabase-js";

// Waiter ka dine-in order jab internet/router na ho: phone (IndexedDB) mein queue hota hai,
// wapas connect hone par create_waiter_dine_in_order_idempotent se server par jata hai.
// Wahi ref (UUID) dobara aaye to server naya order nahi banata, purana wapas deta hai.

export type DineInItem = Record<string, unknown>;

export type PendingOrder = {
  ref: string;
  temp: string;
  createdAt: string;
  userId: string; // jis waiter ne order liya; "" matlab pata nahi
  tableId: number;
  tableName: string;
  customerName: string;
  customerPhone: string | null;
  items: DineInItem[];
  summary: string;
  total: number;
  error?: string;
};

export type PlaceInput = {
  ref: string;
  tableId: number;
  customerName: string;
  customerPhone: string | null;
  items: DineInItem[];
};

export type PlaceResult =
  | { status: "ok"; orderNumber: string; total: number }
  | { status: "network" }
  | { status: "error"; message: string };

const DB_NAME = "ros-offline";
const STORE = "dinein";
const UID_KEY = "ros-uid-v1";
export const CHANGED_EVENT = "ros-dinein";
export const SYNCED_EVENT = "ros-dinein-synced";

// iPhone Safari fetch fail hone par "Load failed" deta hai, Chrome "Failed to fetch".
export const isNetworkError = (message: string | undefined | null) =>
  /fetch|network|abort|timeout|timed out|load failed/i.test(message || "");

export function newRef(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const tempNumber = (ref: string) => "T-" + ref.replace(/-/g, "").slice(-4).toUpperCase();

export const cachedUserId = (): string => {
  try { return localStorage.getItem(UID_KEY) || ""; } catch { return ""; }
};
export function rememberUserId(id: string | undefined | null) {
  try { if (id) localStorage.setItem(UID_KEY, id); } catch {}
}

let dbPromise: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: "ref" }); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbPromise = null; reject(req.error); };
      req.onblocked = () => { dbPromise = null; reject(new Error("IndexedDB blocked")); };
    });
  }
  return dbPromise;
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("transaction aborted"));
  });
}

const changed = () => { try { window.dispatchEvent(new Event(CHANGED_EVENT)); } catch {} };

export async function readOrders(): Promise<PendingOrder[]> {
  try {
    const all = await run<PendingOrder[]>("readonly", (s) => s.getAll());
    return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch { return []; }
}

// Fail hone par throw karta hai: caller ko order khoya hua nahi samajhna chahiye.
export async function queueOrder(data: Omit<PendingOrder, "temp" | "createdAt"> & { createdAt?: string }): Promise<PendingOrder> {
  const order: PendingOrder = { ...data, temp: tempNumber(data.ref), createdAt: data.createdAt || new Date().toISOString() };
  await run("readwrite", (s) => s.put(order));
  changed();
  return order;
}

export async function removeOrder(ref: string) {
  await run("readwrite", (s) => s.delete(ref));
  changed();
}

async function patchOrder(ref: string, patch: (o: PendingOrder) => PendingOrder) {
  const current = (await readOrders()).find((o) => o.ref === ref);
  if (!current) return;
  await run("readwrite", (s) => s.put(patch(current)));
  changed();
}
export const markError = (ref: string, error: string) => patchOrder(ref, (o) => ({ ...o, error }));
export const clearError = (ref: string) => patchOrder(ref, (o) => { const { error, ...rest } = o; void error; return rest; });

export async function requestPersistentStorage() {
  try { await navigator.storage?.persist?.(); } catch {}
}

export async function placeWaiterOrder(client: SupabaseClient, input: PlaceInput, timeoutMs = 8000): Promise<PlaceResult> {
  if (!navigator.onLine) return { status: "network" };
  let res;
  try {
    res = await client
      .rpc("create_waiter_dine_in_order_idempotent", {
        p_client_ref: input.ref,
        p_table_id: input.tableId,
        p_customer_name: input.customerName,
        p_customer_phone: input.customerPhone,
        p_items: input.items,
      })
      .abortSignal(AbortSignal.timeout(timeoutMs));
  } catch (e) {
    return isNetworkError(e instanceof Error ? `${e.name}: ${e.message}` : String(e))
      ? { status: "network" }
      : { status: "error", message: e instanceof Error ? e.message : String(e) };
  }
  const row = Array.isArray(res.data) ? res.data[0] : null;
  if (!res.error && row) return { status: "ok", orderNumber: String(row.order_number), total: Number(row.total_amount) };
  if (res.error && isNetworkError(res.error.message)) return { status: "network" };
  return { status: "error", message: res.error?.message || "Could not create the waiter order." };
}

let syncing = false;
export async function syncOrders(client: SupabaseClient) {
  if (syncing || !navigator.onLine) return;
  syncing = true;
  try {
    const { data } = await client.auth.getSession();
    const uid = data.session?.user.id;
    if (!uid) return;
    rememberUserId(uid);
    for (const order of await readOrders()) {
      if (order.error) continue;
      // Kisi aur waiter ka order is login se sync nahi hoga (created_by galat ho jata).
      if (order.userId && order.userId !== uid) continue;
      const result = await placeWaiterOrder(client, order, 15000);
      if (result.status === "ok") {
        await removeOrder(order.ref);
        try { window.dispatchEvent(new CustomEvent(SYNCED_EVENT, { detail: { temp: order.temp, orderNumber: result.orderNumber } })); } catch {}
      } else if (result.status === "network") break;
      else await markError(order.ref, result.message);
    }
  } finally { syncing = false; }
}
