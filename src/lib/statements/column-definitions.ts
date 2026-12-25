/**
 * تعريف أعمدة شاشة الكشف (emad-fi-98)
 * ---------------------------------------------------------------------------
 * مصدر واحد لما يظهر في مكوّن «الأعمدة الظاهرة» لكل نوع كشف، مع الافتراضي.
 * الأعمدة غير المنطقية لنوع الكشف لا تُعرض أصلاً (مثل «الطرف المقابل» في كشف
 * العميل — فهو العميل نفسه — أو «حالة السداد» في كشف الصندوق).
 *
 * الافتراضي هو المهم فقط: التاريخ والمرجع، النوع، البيان، مدين، دائن، الرصيد،
 * والعملة. بقية الأعمدة (المتبقي، حالة السداد، طريقة الدفع…) يفعّلها المستخدم.
 * والعمود الاختياري الفارغ في كل صفوف الكشف يُخفى تلقائياً ما لم يختره المستخدم.
 */

import type { ColumnDefinition } from "@/lib/records/column-registry";
import type { StatementEntityType, StatementFieldKey } from "./types";

type Scope = "all" | "party" | "cash";

interface Def extends ColumnDefinition {
  key: StatementFieldKey;
  scope: Scope;
  /** ظاهر افتراضياً في هذه الأنواع فقط (يتجاوز defaultVisible) */
  defaultFor?: StatementEntityType[];
}

const MOVEMENT = { groupAr: "الحركة", groupEn: "Movement" };
const AMOUNTS = { groupAr: "المبالغ", groupEn: "Amounts" };
const DOCUMENT = { groupAr: "المستند والسداد", groupEn: "Document & settlement" };
const ITEMS = { groupAr: "الأصناف والمخزن", groupEn: "Items & warehouse" };
const PAYMENT = { groupAr: "الدفع والخزينة", groupEn: "Payment & treasury" };
const AUDIT = { groupAr: "معلومات إضافية", groupEn: "Additional info" };

const DEFS: Def[] = [
  {
    key: "date",
    labelAr: "العملية والتاريخ",
    labelEn: "Operation & date",
    defaultVisible: true,
    essential: true,
    scope: "all",
    ...MOVEMENT,
  },
  {
    key: "kind",
    labelAr: "نوع الحركة",
    labelEn: "Type",
    defaultVisible: true,
    scope: "all",
    ...MOVEMENT,
  },
  {
    key: "description",
    labelAr: "البيان",
    labelEn: "Description",
    defaultVisible: true,
    essential: true,
    scope: "all",
    ...MOVEMENT,
  },
  {
    key: "relatedDocument",
    labelAr: "المستند المرتبط",
    labelEn: "Related document",
    defaultVisible: false,
    scope: "all",
    ...MOVEMENT,
  },
  {
    key: "counterparty",
    labelAr: "الطرف المقابل",
    labelEn: "Counterparty",
    defaultVisible: true,
    scope: "cash",
    ...MOVEMENT,
  },

  {
    key: "debit",
    labelAr: "مدين",
    labelEn: "Debit",
    defaultVisible: true,
    scope: "all",
    ...AMOUNTS,
  },
  {
    key: "credit",
    labelAr: "دائن",
    labelEn: "Credit",
    defaultVisible: true,
    scope: "all",
    ...AMOUNTS,
  },
  {
    key: "balance",
    labelAr: "الرصيد",
    labelEn: "Balance",
    defaultVisible: true,
    essential: true,
    scope: "all",
    ...AMOUNTS,
  },

  {
    key: "documentTotal",
    labelAr: "إجمالي المستند",
    labelEn: "Document total",
    defaultVisible: false,
    scope: "party",
    ...DOCUMENT,
  },
  {
    key: "subtotal",
    labelAr: "قبل الخصم والضريبة",
    labelEn: "Subtotal",
    defaultVisible: false,
    scope: "party",
    ...DOCUMENT,
  },
  {
    key: "discount",
    labelAr: "الخصم",
    labelEn: "Discount",
    defaultVisible: false,
    scope: "party",
    ...DOCUMENT,
  },
  {
    key: "tax",
    labelAr: "الضريبة",
    labelEn: "Tax",
    defaultVisible: false,
    scope: "party",
    ...DOCUMENT,
  },
  {
    key: "paidAmount",
    labelAr: "المدفوع من المستند",
    labelEn: "Paid",
    defaultVisible: false,
    scope: "party",
    ...DOCUMENT,
  },
  {
    key: "remainingAmount",
    labelAr: "المتبقي على المستند",
    labelEn: "Remaining",
    defaultVisible: false,
    scope: "party",
    ...DOCUMENT,
  },
  {
    key: "settlementStatus",
    labelAr: "حالة السداد",
    labelEn: "Settlement",
    defaultVisible: false,
    scope: "party",
    ...DOCUMENT,
  },
  {
    key: "ageDays",
    labelAr: "عمر المستحق (يوم)",
    labelEn: "Age (days)",
    defaultVisible: false,
    scope: "party",
    ...DOCUMENT,
  },

  {
    key: "itemsSummary",
    labelAr: "الأصناف والكميات",
    labelEn: "Items & quantities",
    defaultVisible: false,
    scope: "all",
    ...ITEMS,
  },
  {
    key: "warehouse",
    labelAr: "المخزن",
    labelEn: "Warehouse",
    defaultVisible: false,
    scope: "party",
    ...ITEMS,
  },

  {
    key: "paymentMethod",
    labelAr: "طريقة الدفع",
    labelEn: "Payment method",
    defaultVisible: false,
    scope: "all",
    ...PAYMENT,
  },
  {
    key: "treasury",
    labelAr: "الصندوق / البنك / المحفظة",
    labelEn: "Cashbox / bank / wallet",
    defaultVisible: false,
    defaultFor: ["cash"],
    scope: "all",
    ...PAYMENT,
  },
  {
    key: "paymentReference",
    labelAr: "مرجع الدفع",
    labelEn: "Payment reference",
    defaultVisible: false,
    scope: "all",
    ...PAYMENT,
  },
  {
    key: "currency",
    labelAr: "العملة وسعر الصرف",
    labelEn: "Currency & rate",
    defaultVisible: true,
    scope: "all",
    ...PAYMENT,
  },

  {
    key: "createdBy",
    labelAr: "المستخدم",
    labelEn: "Created by",
    defaultVisible: false,
    scope: "all",
    ...AUDIT,
  },
  {
    key: "notes",
    labelAr: "الملاحظات",
    labelEn: "Notes",
    defaultVisible: false,
    scope: "all",
    ...AUDIT,
  },
];

function inScope(def: Def, entityType: StatementEntityType): boolean {
  if (def.scope === "all") return true;
  if (def.scope === "cash") return entityType === "cash";
  return entityType !== "cash";
}

/** أعمدة مكوّن «الأعمدة الظاهرة» لنوع الكشف */
export function statementColumnDefinitions(entityType: StatementEntityType): ColumnDefinition[] {
  return DEFS.filter((def) => inScope(def, entityType)).map(({ scope: _scope, ...def }) => def);
}

/** الظهور الافتراضي لكل حقل (الأعمدة خارج نطاق النوع مخفية دائماً) */
export function defaultStatementColumnVisibility(
  entityType: StatementEntityType,
): Record<StatementFieldKey, boolean> {
  const visibility = { index: true, reference: true } as Record<StatementFieldKey, boolean>;
  for (const def of DEFS) {
    const byDefault = def.defaultFor
      ? def.defaultFor.includes(entityType)
      : def.defaultVisible !== false;
    visibility[def.key] = inScope(def, entityType) && byDefault;
  }
  return visibility;
}

/** أعمدة أساسية لا تُخفى تلقائياً حتى لو كانت قيمها فارغة (أرقام الكشف نفسها). */
const NEVER_AUTO_HIDE = new Set<StatementFieldKey>([
  "index",
  "reference",
  "date",
  "kind",
  "description",
  "debit",
  "credit",
  "balance",
]);

/**
 * يُخفي الأعمدة الاختيارية الفارغة في كل الصفوف — إلا ما اختاره المستخدم صراحةً.
 * `isEmpty(key)` يعيد true عندما لا يحمل أي صف قيمة لهذا العمود.
 */
export function hideEmptyStatementColumns(
  visibility: Record<StatementFieldKey, boolean>,
  explicitChoices: Partial<Record<StatementFieldKey, boolean>>,
  emptyKeys: ReadonlySet<StatementFieldKey>,
): Record<StatementFieldKey, boolean> {
  if (emptyKeys.size === 0) return visibility;
  const next = { ...visibility };
  for (const key of emptyKeys) {
    if (NEVER_AUTO_HIDE.has(key)) continue;
    if (explicitChoices[key] !== undefined) continue;
    next[key] = false;
  }
  return next;
}

/** يُلزم الأعمدة خارج نطاق نوع الكشف بالإخفاء مهما كان المحفوظ */
export function scopeStatementColumnVisibility(
  entityType: StatementEntityType,
  visibility: Partial<Record<StatementFieldKey, boolean>>,
): Record<StatementFieldKey, boolean> {
  const next = { ...defaultStatementColumnVisibility(entityType), ...visibility };
  for (const def of DEFS) {
    if (!inScope(def, entityType)) next[def.key] = false;
    if (def.essential) next[def.key] = true;
  }
  return next;
}
