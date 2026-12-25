/**
 * حركة الأمانات — كل سطر في `custody_ledger` حركة واحدة (وارد أو منصرف) لصنف
 * مطحنة لدى عميل في مستودع. الرصيد الجاري يُحسب تصاعدياً لكل ثلاثية
 * (عميل × صنف × مستودع) على كامل التاريخ، ثم تُعرض الحركات الأحدث أولاً.
 *
 * الأمانات ملك العميل: لا تحمل تكلفة مخزنية لدينا، لذلك تُعرض الكميات (أكياس/كجم)
 * فقط، ولا يُستخدم `unit_price/amount` كتقييم.
 */
import { supabase } from "@/integrations/supabase/client";

const db = supabase as any;
const EPS = 0.0005;
const PAGE = 1000;
const MAX_ROWS = 20000;

export type CustodyMovementKind =
  | "INTAKE"
  | "MILLING_OUT"
  | "MILLING_IN"
  | "DELIVERY"
  | "ADJUSTMENT_IN"
  | "ADJUSTMENT_OUT"
  | "OPENING";

export interface CustodyMovementRow {
  id: string;
  createdAt: string;
  entryType: string;
  kind: CustodyMovementKind;
  direction: "IN" | "OUT";
  docNumber: string | null;
  notes: string | null;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  itemId: string;
  itemName: string;
  sku: string;
  isRaw: boolean;
  warehouseId: string;
  warehouseName: string;
  bagsIn: number;
  bagsOut: number;
  kgIn: number;
  kgOut: number;
  /** الرصيد قبل الحركة */
  balanceBeforeBags: number;
  balanceBeforeKg: number;
  /** الرصيد بعد الحركة */
  balanceBags: number;
  balanceKg: number;
  /** الحركة دفعت الرصيد إلى السالب (أو أبقته سالباً) */
  isNegative: boolean;
  /** هذه الحركة هي التي عبرت بالرصيد من موجب/صفر إلى سالب */
  crossedNegative: boolean;
}

export const MOVEMENT_KIND_LABELS: Record<CustodyMovementKind, string> = {
  INTAKE: "استلام حبوب",
  MILLING_OUT: "صرف للطحن",
  MILLING_IN: "ناتج طحن",
  DELIVERY: "تسليم للعميل",
  ADJUSTMENT_IN: "تسوية بالزيادة",
  ADJUSTMENT_OUT: "تسوية بالنقص",
  OPENING: "رصيد افتتاحي",
};

function classify(entryType: string, isIn: boolean): CustodyMovementKind {
  switch (entryType) {
    case "INTAKE":
      return isIn ? "INTAKE" : "ADJUSTMENT_OUT";
    case "MILLING":
      return isIn ? "MILLING_IN" : "MILLING_OUT";
    case "DELIVERY":
      return isIn ? "ADJUSTMENT_IN" : "DELIVERY";
    case "OPENING":
      return isIn ? "OPENING" : "ADJUSTMENT_OUT";
    default:
      return isIn ? "ADJUSTMENT_IN" : "ADJUSTMENT_OUT";
  }
}

export async function fetchCustodyMovements(): Promise<CustodyMovementRow[]> {
  const raw: any[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await db
      .from("custody_ledger")
      .select(
        `id, created_at, entry_type, doc_number, notes, customer_id, item_id, warehouse_id,
         bags_in, bags_out, kg_in, kg_out,
         customers(name, phone),
         products(name, name_ar, sku, item_class),
         warehouses(name, name_ar)`,
      )
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    raw.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }

  const running = new Map<string, { bags: number; kg: number }>();
  const rows: CustodyMovementRow[] = raw.map((r) => {
    const bagsIn = Number(r.bags_in ?? 0);
    const bagsOut = Number(r.bags_out ?? 0);
    const kgIn = Number(r.kg_in ?? 0);
    const kgOut = Number(r.kg_out ?? 0);
    const key = `${r.customer_id}|${r.item_id}|${r.warehouse_id}`;
    const before = running.get(key) ?? { bags: 0, kg: 0 };
    const after = { bags: before.bags + bagsIn - bagsOut, kg: before.kg + kgIn - kgOut };
    running.set(key, after);
    const isIn = bagsIn + kgIn > bagsOut + kgOut;
    const wasNeg = before.bags < -EPS || before.kg < -EPS;
    const isNeg = after.bags < -EPS || after.kg < -EPS;
    return {
      id: r.id,
      createdAt: r.created_at,
      entryType: String(r.entry_type),
      kind: classify(String(r.entry_type), isIn),
      direction: isIn ? "IN" : "OUT",
      docNumber: r.doc_number ?? null,
      notes: r.notes ?? null,
      customerId: r.customer_id,
      customerName: r.customers?.name || "—",
      customerPhone: r.customers?.phone ?? null,
      itemId: r.item_id,
      itemName: r.products?.name_ar || r.products?.name || "—",
      sku: r.products?.sku || "",
      isRaw: r.products?.item_class === "RAW_MATERIAL",
      warehouseId: r.warehouse_id,
      warehouseName: r.warehouses?.name_ar || r.warehouses?.name || "—",
      bagsIn,
      bagsOut,
      kgIn,
      kgOut,
      balanceBeforeBags: before.bags,
      balanceBeforeKg: before.kg,
      balanceBags: after.bags,
      balanceKg: after.kg,
      isNegative: isNeg,
      crossedNegative: isNeg && !wasNeg,
    };
  });

  return rows.reverse();
}
