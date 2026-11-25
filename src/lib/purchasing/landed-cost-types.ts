/**
 * أنواع تكاليف المشتريات الإضافية (Landed Cost Types).
 * نسخة مستقلة خفيفة من الحقول التي يحتاجها الفرونت إند فقط
 * بعد تفكيك الارتباط بالباك إند المدمج القديم (src/server).
 */

export interface ComputedAllocationLine {
  invoiceItemId: string;
  productId: string;
  productName: string;
  productNameAr: string | null;
  itemClass: string;
  warehouseId: string;
  originalQty: number;
  remainingQty: number;
  originalUnitCost: number;
  allocatedCost: number;
  costPerUnit: number;
  inventoryAbsorbed: number;
  cogsAbsorbed: number;
  newUnitCost: number;
}

export interface SplitEngineResult {
  lines: ComputedAllocationLine[];
  totalAllocated: number;
  inventoryAbsorbedTotal: number;
  cogsAbsorbedTotal: number;
}
