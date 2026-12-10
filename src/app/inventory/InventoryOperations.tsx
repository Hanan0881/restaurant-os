"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "../../lib/supabase-browser";

type InventoryItem = {
  id: number;
  name: string;
  quantity: number;
  unit: string;
  cost: number;
};

type Transaction = {
  id: number;
  inventory_item_id: number;
  order_number: string | null;
  transaction_type: string;
  quantity_change: number;
  quantity_before: number;
  quantity_after: number;
  reason: string | null;
  created_at: string;
};

type Props = {
  items: InventoryItem[];
  onRefresh: () => Promise<void>;
};

const supabase = createClient();

export default function InventoryOperations({ items, onRefresh }: Props) {
  const [itemId, setItemId] = useState("");
  const [operation, setOperation] = useState("stock_in");
  const [quantity, setQuantity] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [history, setHistory] = useState<Transaction[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);

  const loadHistory = useCallback(async (loadAll = false) => {
    setHistoryLoading(true);

    if (!loadAll) {
      const { data, error } = await supabase
        .from("inventory_transactions")
        .select(
          "id, inventory_item_id, order_number, transaction_type, quantity_change, quantity_before, quantity_after, reason, created_at"
        )
        .order("created_at", { ascending: false })
        .limit(9);

      if (error) {
        setError(error.message);
      } else {
        const recentTransactions = (data || []) as Transaction[];
        setHistory(recentTransactions.slice(0, 8));
        setHasMoreHistory(recentTransactions.length > 8);
        setShowAllHistory(false);
      }
    } else {
      const allTransactions: Transaction[] = [];
      const pageSize = 1000;
      let from = 0;
      let failed = false;

      while (true) {
        const { data, error } = await supabase
          .from("inventory_transactions")
          .select(
            "id, inventory_item_id, order_number, transaction_type, quantity_change, quantity_before, quantity_after, reason, created_at"
          )
          .order("created_at", { ascending: false })
          .range(from, from + pageSize - 1);

        if (error) {
          setError(error.message);
          failed = true;
          break;
        }

        const page = (data || []) as Transaction[];
        allTransactions.push(...page);
        if (page.length < pageSize) break;
        from += pageSize;
      }

      if (!failed) {
        setHistory(allTransactions);
        setHasMoreHistory(false);
        setShowAllHistory(true);
      }
    }

    setHistoryLoading(false);
  }, []);

  const activeItemId = itemId || String(items[0]?.id ?? "");

  useEffect(() => {
    void (async () => {
      await loadHistory(false);
    })();
  }, [loadHistory]);

  async function submitOperation() {
    const selectedId = Number(activeItemId);
    const amount = Number(quantity);
    const selectedItem = items.find((item) => item.id === selectedId);

    if (!selectedItem) {
      setError("Please select an inventory item.");
      return;
    }

    if (quantity.trim() === "" || !Number.isFinite(amount)) {
      setError("Please enter a valid quantity.");
      return;
    }

    if (operation === "adjustment" ? amount < 0 : amount <= 0) {
      setError(
        operation === "adjustment"
          ? "New quantity cannot be negative."
          : "Quantity must be greater than zero."
      );
      return;
    }

    let cost: number | null = null;

    if (operation === "stock_in" && unitCost.trim() !== "") {
      cost = Number(unitCost);

      if (!Number.isFinite(cost) || cost < 0) {
        setError("Please enter a valid unit cost.");
        return;
      }
    }

    setSaving(true);
    setError("");
    setMessage("");

    let result;

    if (operation === "wastage") {
      if (!reason.trim()) {
        setError("Enter a reason to record wastage.");
        setSaving(false);
        return;
      }
      result = await supabase.rpc("record_inventory_wastage", {
        p_inventory_item_id: selectedId,
        p_quantity: amount,
        p_reason: reason.trim(),
      });
    } else if (operation === "stock_in") {
      result = await supabase.rpc("stock_in", {
        p_inventory_item_id: selectedId,
        p_quantity: amount,
        p_unit_cost: cost,
        p_reason: reason.trim() || null,
      });
    } else if (operation === "stock_out") {
      result = await supabase.rpc("stock_out", {
        p_inventory_item_id: selectedId,
        p_quantity: amount,
        p_reason: reason.trim() || null,
      });
    } else {
      result = await supabase.rpc("stock_adjustment", {
        p_inventory_item_id: selectedId,
        p_new_quantity: amount,
        p_reason: reason.trim() || null,
      });
    }

    if (result.error) {
      setError(result.error.message);
      setSaving(false);
      return;
    }

    setMessage("Stock operation completed successfully.");
    setQuantity("");
    setUnitCost("");
    setReason("");

    await onRefresh();
    await loadHistory(showAllHistory);

    setSaving(false);
  }

  function itemName(id: number) {
    return items.find((item) => item.id === id)?.name || `Item #${id}`;
  }

  function formatType(type: string) {
    return type.replaceAll("_", " ").replace(/\b\w/g, (letter) =>
      letter.toUpperCase()
    );
  }

  return (
    <section className="mt-8 space-y-6">
      <div className="ros-hover-shine rounded-2xl bg-[#FCFAF2] p-4 transition duration-300 hover:shadow-lg sm:p-6">
        <h2 className="text-xl font-bold">Stock Operations</h2>
        <p className="mt-2 text-sm text-[#6A695A]">
          Record incoming stock, outgoing stock, wastage and quantity corrections.
        </p>

        {error && (
          <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
            {error}
          </div>
        )}

        {message && (
          <div className="mt-4 rounded-xl border border-green-500/30 bg-green-500/10 p-3 text-sm text-green-300">
            {message}
          </div>
        )}

        {items.length === 0 ? (
          <p className="mt-5 text-sm text-[#6A695A]">
            Add an inventory item before recording stock operations.
          </p>
        ) : (
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-2 block text-sm text-[#6E6B58]">
                Inventory Item
              </label>
              <select
                value={activeItemId}
                onChange={(e) => setItemId(e.target.value)}
                className="w-full rounded-lg border border-[#414923] bg-[#F7F3E8] p-3 outline-none"
              >
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({item.quantity} {item.unit})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-2 block text-sm text-[#6E6B58]">
                Operation
              </label>
              <select
                value={operation}
                onChange={(e) => setOperation(e.target.value)}
                className="w-full rounded-lg border border-[#414923] bg-[#F7F3E8] p-3 outline-none"
              >
                <option value="stock_in">Stock In</option>
                <option value="stock_out">Stock Out</option>
                <option value="wastage">Record Wastage</option>
                <option value="adjustment">Adjust Stock</option>
              </select>
            </div>

            <div>
              <label className="mb-2 block text-sm text-[#6E6B58]">
                {operation === "adjustment" ? "New Quantity" : operation === "wastage" ? "Wasted Quantity" : "Quantity"}
              </label>
              <input
                type="number"
                min={operation === "adjustment" ? "0" : "0.001"}
                step="any"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="Enter quantity"
                className="w-full rounded-lg border border-[#414923] bg-[#F7F3E8] p-3 outline-none"
              />
            </div>

            {operation === "stock_in" && (
              <div>
                <label className="mb-2 block text-sm text-[#6E6B58]">
                  Purchase Cost Per Unit (Rs.) — Optional
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={unitCost}
                  onChange={(e) => setUnitCost(e.target.value)}
                  placeholder="Enter unit cost"
                  className="w-full rounded-lg border border-[#414923] bg-[#F7F3E8] p-3 outline-none"
                />
              </div>
            )}

            <div className="sm:col-span-2">
              <label className="mb-2 block text-sm text-[#6E6B58]">
                {operation === "wastage" ? "Wastage Reason — Required" : "Reason / Notes — Optional"}
              </label>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. New supplier delivery, wastage, stock count"
                className="w-full rounded-lg border border-[#414923] bg-[#F7F3E8] p-3 outline-none"
              />
            </div>

            <div className="flex items-end">
              <button
                type="button"
                onClick={submitOperation}
                disabled={saving}
                className="w-full rounded-lg bg-[#596333] px-5 py-3 font-semibold hover:bg-[#748044] disabled:opacity-50"
              >
                {saving ? "Processing..." : "Record Stock Operation"}
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="overflow-hidden rounded-2xl bg-[#FCFAF2]">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-6">
          <div>
            <h2 className="text-xl font-bold">Transaction History</h2>
            <p className="mt-1 text-sm text-[#6A695A]">
              {showAllHistory ? `All ${history.length} inventory movements` : "Latest 8 inventory movements"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadHistory(showAllHistory)}
            disabled={historyLoading}
            className="rounded-lg border border-[#414923] px-4 py-2 text-sm hover:bg-[#E7E1D0] disabled:opacity-50"
          >
            Refresh History
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[850px] text-left">
            <thead className="border-y border-[#414923] text-sm text-[#6E6B58]">
              <tr>
                <th className="p-4">Date</th>
                <th className="p-4">Item</th>
                <th className="p-4">Type</th>
                <th className="p-4">Change</th>
                <th className="p-4">Before</th>
                <th className="p-4">After</th>
                <th className="p-4">Reason</th>
              </tr>
            </thead>
            <tbody>
              {history.map((entry) => {
                const item = items.find(
                  (current) => current.id === entry.inventory_item_id
                );

                return (
                  <tr key={entry.id} className="border-b border-[#414923]/50">
                    <td className="p-4 text-sm">
                      {new Date(entry.created_at).toLocaleString()}
                    </td>
                    <td className="p-4 font-semibold">
                      {itemName(entry.inventory_item_id)}
                    </td>
                    <td className="p-4">{formatType(entry.transaction_type)}</td>
                    <td className="p-4">
                      {entry.quantity_change > 0 ? "+" : ""}
                      {entry.quantity_change} {item?.unit || ""}
                    </td>
                    <td className="p-4">{entry.quantity_before}</td>
                    <td className="p-4">{entry.quantity_after}</td>
                    <td className="p-4 text-sm text-[#6A695A]">
                      {entry.reason || "—"}
                    </td>
                  </tr>
                );
              })}

              {historyLoading && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-[#6A695A]">
                    Loading transaction history...
                  </td>
                </tr>
              )}

              {!historyLoading && history.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-[#6A695A]">
                    No inventory transactions recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {hasMoreHistory && !showAllHistory && (
          <div className="border-t border-[#414923] p-4 text-center">
            <button
              type="button"
              onClick={() => void loadHistory(true)}
              disabled={historyLoading}
              className="rounded-lg border border-[#414923] px-5 py-3 text-sm font-semibold text-[#28291F] hover:bg-[#E7E1D0] disabled:opacity-50"
            >
              {historyLoading ? "Loading history…" : "Go on to see all history"}
            </button>
          </div>
        )}

        {showAllHistory && history.length > 8 && (
          <div className="border-t border-[#414923] p-4 text-center">
            <button
              type="button"
              onClick={() => void loadHistory(false)}
              disabled={historyLoading}
              className="rounded-lg border border-[#414923] px-5 py-3 text-sm font-semibold text-[#28291F] hover:bg-[#E7E1D0] disabled:opacity-50"
            >
              Show latest 8
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
