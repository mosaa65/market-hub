/**
 * ربط حركة المخزون برقم مستندها المعتمد.
 *
 * حركة المخزون لا تحمل رقماً خاصاً بها؛ رقمها هو رقم المستند الذي ولّدها
 * (فاتورة بيع، فاتورة شراء، مرتجع، تسوية، تحويل، رصيد افتتاحي، أمر إنتاج،
 * سند طحن...). هذه الأرقام كلها يخصصها محرك الترقيم الموحد
 * (`fn_next_document_number`) وفق إعدادات "ترقيم المستندات"، لذلك نقرأ الرقم
 * من جدول المستند نفسه ولا نصنع رقماً في الواجهة.
 *
 * `source_type` هو المصدر الموثوق لنوع المستند و`source_id` مفتاحه. الحركات
 * القديمة قد تحمل `reference_type`/`reference_id` بدلاً منهما، وحركات الإنتاج
 * تحمل `production_order_id` مباشرة (يملؤه trigger في قاعدة البيانات).
 */

export interface MovementDocumentSource {
  source_type: string | null;
  source_id: string | null;
  reference_type?: string | null;
  reference_id?: string | null;
  production_order_id?: string | null;
}

export interface MovementDocumentTable {
  table: string;
  numberColumn: string;
}

const SALES_INVOICE: MovementDocumentTable = {
  table: "sales_invoices",
  numberColumn: "invoice_number",
};
const SALES_RETURN: MovementDocumentTable = {
  table: "sales_returns",
  numberColumn: "return_number",
};
const PURCHASE_INVOICE: MovementDocumentTable = {
  table: "purchase_invoices",
  numberColumn: "invoice_number",
};
const PURCHASE_RETURN: MovementDocumentTable = {
  table: "purchase_returns",
  numberColumn: "return_number",
};
const STOCK_ADJUSTMENT: MovementDocumentTable = {
  table: "stock_adjustments",
  numberColumn: "document_number",
};
const STOCK_TRANSFER: MovementDocumentTable = {
  table: "stock_transfers",
  numberColumn: "transfer_number",
};
const OPENING_BALANCE: MovementDocumentTable = {
  table: "opening_balance_documents",
  numberColumn: "document_number",
};
const PRODUCTION_ORDER: MovementDocumentTable = {
  table: "production_orders",
  numberColumn: "order_number",
};
const MILLING_DOCUMENT: MovementDocumentTable = {
  table: "milling_service_documents",
  numberColumn: "document_number",
};

/** نوع المستند المصدري → الجدول الذي يحمل رقمه المعتمد. */
const MOVEMENT_DOCUMENT_TABLES: Record<string, MovementDocumentTable> = {
  sales_invoice: SALES_INVOICE,
  sales_invoice_edit_reversal: SALES_INVOICE,
  sales_return: SALES_RETURN,
  purchase: PURCHASE_INVOICE,
  purchase_invoice: PURCHASE_INVOICE,
  purchase_invoice_edit_reversal: PURCHASE_INVOICE,
  purchase_return: PURCHASE_RETURN,
  stock_adjustment: STOCK_ADJUSTMENT,
  stock_opening: STOCK_ADJUSTMENT,
  stock_transfer: STOCK_TRANSFER,
  opening_balance: OPENING_BALANCE,
  opening_balance_reversal: OPENING_BALANCE,
  opening_balance_adjustment: OPENING_BALANCE,
  opening_balance_adjustment_reversal: OPENING_BALANCE,
  production: PRODUCTION_ORDER,
  production_order: PRODUCTION_ORDER,
  production_order_edit_reversal: PRODUCTION_ORDER,
  production_order_superseded: PRODUCTION_ORDER,
  production_reversal: PRODUCTION_ORDER,
  milling_service_document: MILLING_DOCUMENT,
};

export interface MovementDocumentTarget extends MovementDocumentTable {
  id: string;
}

/** يحدد الجدول والمفتاح اللذين يُقرأ منهما رقم مستند الحركة، أو null إن لم يكن لها مستند. */
export function movementDocumentTarget(row: MovementDocumentSource): MovementDocumentTarget | null {
  // حركات الإنتاج (صرف مواد، ناتج، عكس) مربوطة بأمر الإنتاج مباشرة.
  if (row.production_order_id) {
    return { ...PRODUCTION_ORDER, id: row.production_order_id };
  }
  const candidates: Array<[string | null | undefined, string | null | undefined]> = [
    [row.source_type, row.source_id],
    [row.reference_type, row.reference_id],
  ];
  for (const [type, id] of candidates) {
    if (!type || !id) continue;
    const table = MOVEMENT_DOCUMENT_TABLES[type];
    if (table) return { ...table, id };
  }
  return null;
}

function targetKey(table: string, id: string): string {
  return `${table}:${id}`;
}

/** يجلب أرقام مستندات مجموعة مفاتيح من جدول واحد: يعيد [id, رقم]. */
export type MovementDocumentFetcher = (
  table: string,
  numberColumn: string,
  ids: string[],
) => Promise<Array<{ id: string; number: string | null }>>;

/**
 * يحل رقم المستند لكل حركة بطلب واحد لكل جدول (مقسّم على دفعات).
 * يعيد خريطة من مفتاح الحركة (`getRowId`) إلى رقم المستند.
 * فشل جلب جدول واحد لا يُسقط بقية الأرقام.
 */
export async function resolveMovementDocumentNumbers<T extends MovementDocumentSource>(
  rows: T[],
  getRowId: (row: T) => string,
  fetchNumbers: MovementDocumentFetcher,
  chunkSize = 200,
): Promise<Map<string, string>> {
  const targets = new Map<string, MovementDocumentTarget>();
  const idsByTable = new Map<string, { numberColumn: string; ids: Set<string> }>();

  for (const row of rows) {
    const target = movementDocumentTarget(row);
    if (!target) continue;
    targets.set(getRowId(row), target);
    const group = idsByTable.get(target.table) ?? {
      numberColumn: target.numberColumn,
      ids: new Set<string>(),
    };
    group.ids.add(target.id);
    idsByTable.set(target.table, group);
  }

  const numbers = new Map<string, string>();
  await Promise.all(
    Array.from(idsByTable.entries()).map(async ([table, { numberColumn, ids }]) => {
      const list = Array.from(ids);
      for (let i = 0; i < list.length; i += chunkSize) {
        try {
          const docs = await fetchNumbers(table, numberColumn, list.slice(i, i + chunkSize));
          for (const doc of docs) {
            if (doc.number) numbers.set(targetKey(table, doc.id), String(doc.number));
          }
        } catch {
          // جدول غير متاح للمستخدم أو خطأ شبكة: تبقى أرقامه فارغة دون إسقاط البقية.
        }
      }
    }),
  );

  const result = new Map<string, string>();
  for (const [rowId, target] of targets) {
    const number = numbers.get(targetKey(target.table, target.id));
    if (number) result.set(rowId, number);
  }
  return result;
}
