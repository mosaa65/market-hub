import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { realtimeManager } from "@/domains/realtime";
import {
  productKeys,
  customerKeys,
  supplierKeys,
  inventoryKeys,
  warehouseKeys,
  companySettingsKeys,
} from "@/lib/query-keys";

interface PosRealtimeOptions {
  warehouseId?: string;
  onProductChange?: () => void;
  onStockChange?: (productId: string, qty: number) => void;
  onCustomerChange?: () => void;
  onSettingsChange?: (settings: any) => void;
}

/**
 * Centrally managed POS Realtime Subscriptions via RealtimeManager.
 * Deduplicates channels, handles reconnects, and strictly enforces
 * that stock and price updates trigger server reconciliation.
 */
export function usePosRealtime(options: PosRealtimeOptions): void {
  const queryClient = useQueryClient();
  const { warehouseId, onProductChange, onStockChange, onCustomerChange, onSettingsChange } =
    options;

  useEffect(() => {
    realtimeManager.setQueryClient(queryClient);

    // 1. Products channel
    const hProducts = realtimeManager.subscribe({
      domain: "pos",
      table: "products",
      queryKeys: [productKeys.list()],
      mode: "invalidate",
      onInsert: () => onProductChange?.(),
      onUpdate: () => onProductChange?.(),
      onDelete: () => onProductChange?.(),
    });

    // 2. Customers channel
    const hCustomers = realtimeManager.subscribe({
      domain: "pos",
      table: "customers",
      queryKeys: [customerKeys.list()],
      mode: "patch",
      onInsert: () => onCustomerChange?.(),
      onUpdate: () => onCustomerChange?.(),
      onDelete: () => onCustomerChange?.(),
    });

    // 3. Warehouses channel
    const hWarehouses = realtimeManager.subscribe({
      domain: "pos",
      table: "warehouses",
      queryKeys: [warehouseKeys.list()],
      mode: "patch",
    });

    // 4. Inventory channel (filtered by warehouse if present)
    const hInventory = realtimeManager.subscribe({
      domain: "pos",
      table: "inventory",
      filter: warehouseId ? `warehouse_id=eq.${warehouseId}` : undefined,
      queryKeys: [inventoryKeys.list(warehouseId)],
      mode: "invalidate",
      onInsert: (row: any) => {
        if (row?.product_id && (!warehouseId || row.warehouse_id === warehouseId)) {
          onStockChange?.(row.product_id, Number(row.quantity ?? 0));
        }
      },
      onUpdate: (row: any) => {
        if (row?.product_id && (!warehouseId || row.warehouse_id === warehouseId)) {
          onStockChange?.(row.product_id, Number(row.quantity ?? 0));
        }
      },
      onDelete: (row: any) => {
        if (row?.product_id && (!warehouseId || row.warehouse_id === warehouseId)) {
          onStockChange?.(row.product_id, 0);
        }
      },
    });

    // 5. Company settings
    const hSettings = realtimeManager.subscribe({
      domain: "pos",
      table: "company_settings",
      queryKeys: [companySettingsKeys.detail()],
      mode: "patch",
      onUpdate: (row: any) => onSettingsChange?.(row),
    });

    return () => {
      void hProducts.unsubscribe();
      void hCustomers.unsubscribe();
      void hWarehouses.unsubscribe();
      void hInventory.unsubscribe();
      void hSettings.unsubscribe();
    };
  }, [queryClient, warehouseId]);
}

interface PurchasePosRealtimeOptions {
  warehouseId?: string;
  onProductChange?: () => void;
  onStockChange?: (productId: string, qty: number) => void;
  onSupplierChange?: () => void;
}

export function usePurchasePosRealtime(options: PurchasePosRealtimeOptions): void {
  const queryClient = useQueryClient();
  const { warehouseId, onProductChange, onStockChange, onSupplierChange } = options;

  useEffect(() => {
    realtimeManager.setQueryClient(queryClient);

    const hProducts = realtimeManager.subscribe({
      domain: "purchase-pos",
      table: "products",
      queryKeys: [productKeys.list()],
      mode: "invalidate",
      onInsert: () => onProductChange?.(),
      onUpdate: () => onProductChange?.(),
      onDelete: () => onProductChange?.(),
    });

    const hSuppliers = realtimeManager.subscribe({
      domain: "purchase-pos",
      table: "suppliers",
      queryKeys: [supplierKeys.list()],
      mode: "patch",
      onInsert: () => onSupplierChange?.(),
      onUpdate: () => onSupplierChange?.(),
      onDelete: () => onSupplierChange?.(),
    });

    const hWarehouses = realtimeManager.subscribe({
      domain: "purchase-pos",
      table: "warehouses",
      queryKeys: [warehouseKeys.list()],
      mode: "patch",
    });

    const hInventory = realtimeManager.subscribe({
      domain: "purchase-pos",
      table: "inventory",
      filter: warehouseId ? `warehouse_id=eq.${warehouseId}` : undefined,
      queryKeys: [inventoryKeys.list(warehouseId)],
      mode: "invalidate",
      onInsert: (row: any) => {
        if (row?.product_id && (!warehouseId || row.warehouse_id === warehouseId)) {
          onStockChange?.(row.product_id, Number(row.quantity ?? 0));
        }
      },
      onUpdate: (row: any) => {
        if (row?.product_id && (!warehouseId || row.warehouse_id === warehouseId)) {
          onStockChange?.(row.product_id, Number(row.quantity ?? 0));
        }
      },
      onDelete: (row: any) => {
        if (row?.product_id && (!warehouseId || row.warehouse_id === warehouseId)) {
          onStockChange?.(row.product_id, 0);
        }
      },
    });

    return () => {
      void hProducts.unsubscribe();
      void hSuppliers.unsubscribe();
      void hWarehouses.unsubscribe();
      void hInventory.unsubscribe();
    };
  }, [queryClient, warehouseId]);
}
