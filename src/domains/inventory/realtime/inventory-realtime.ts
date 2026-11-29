import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { realtimeManager } from "@/domains/realtime";
import { inventoryKeys, productKeys, QUERY_KEYS } from "@/lib/query-keys";

interface InventoryRealtimeOptions {
  warehouseId?: string;
}

/**
 * Centrally managed Inventory Realtime Subscriptions via RealtimeManager.
 * Strictly operates in "invalidate" mode because inventory valuation,
 * joined product metadata, and weighted cost layers must be computed from
 * PostgreSQL rather than trusting partial or raw payloads.
 */
export function useInventoryRealtime(options: InventoryRealtimeOptions = {}): void {
  const queryClient = useQueryClient();
  const { warehouseId } = options;

  useEffect(() => {
    realtimeManager.setQueryClient(queryClient);

    // 1. Inventory table changes -> invalidate inventory query keys
    const hInventory = realtimeManager.subscribe({
      domain: "inventory",
      table: "inventory",
      filter: warehouseId ? `warehouse_id=eq.${warehouseId}` : undefined,
      queryKeys: [
        inventoryKeys.list(warehouseId),
        QUERY_KEYS.inventory(warehouseId),
        inventoryKeys.value(),
      ],
      mode: "invalidate",
      debounceMs: 200,
    });

    // 2. Product metadata changes -> invalidate inventory view
    const hProducts = realtimeManager.subscribe({
      domain: "inventory",
      table: "products",
      queryKeys: [inventoryKeys.all, productKeys.list()],
      mode: "invalidate",
      debounceMs: 250,
    });

    // 3. Item cost layers -> invalidate cost layers & valuation
    const hCostLayers = realtimeManager.subscribe({
      domain: "inventory",
      table: "item_cost_layers",
      filter: "owner_type=eq.COMPANY",
      queryKeys: [QUERY_KEYS.costLayers, inventoryKeys.value()],
      mode: "invalidate",
      debounceMs: 250,
    });

    return () => {
      void hInventory.unsubscribe();
      void hProducts.unsubscribe();
      void hCostLayers.unsubscribe();
    };
  }, [queryClient, warehouseId]);
}
