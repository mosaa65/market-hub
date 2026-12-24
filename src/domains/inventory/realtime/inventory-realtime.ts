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

    // 4. Stock movements -> every posted document (sale, purchase, return,
    //    transfer, adjustment, production) writes a movement. This is the
    //    reliable trigger for quantities *and* valuation, and keeps the screen
    //    live even where `item_cost_layers` is not published to Realtime.
    const hMovements = realtimeManager.subscribe({
      domain: "inventory",
      table: "stock_movements",
      queryKeys: [QUERY_KEYS.inventory(warehouseId), inventoryKeys.value(), QUERY_KEYS.costLayers],
      mode: "invalidate",
      debounceMs: 300,
    });

    // 5. Company item settings (inventory policy, default cost) change which
    //    items are listed and how they are valued.
    const hCompanyItems = realtimeManager.subscribe({
      domain: "inventory",
      table: "company_items",
      queryKeys: [inventoryKeys.all],
      mode: "invalidate",
      debounceMs: 300,
    });

    return () => {
      void hInventory.unsubscribe();
      void hProducts.unsubscribe();
      void hCostLayers.unsubscribe();
      void hMovements.unsubscribe();
      void hCompanyItems.unsubscribe();
    };
  }, [queryClient, warehouseId]);
}
