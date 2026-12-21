/**
 * Statement Adapter Registry
 *
 * نقطة دخول واحدة لكل طبقة القراءة. أي شاشة أو قالب يطلب كشفًا
 * يمرّ من هنا — فلا يعرف أحد خارج هذا المجلد كيف تُقرأ البيانات.
 *
 * حارس عزل صارم: يمنع تسرب معرّف وعاء مالي (treasury:*) إلى كشف عميل/مورد.
 */

import { loadCashStatement, type CashStatementData } from "./cash";
import { loadCustomerStatement, type CustomerStatementData } from "./customer";
import { loadSupplierStatement, type SupplierStatementData } from "./supplier";
import type { StatementEntityType } from "../types";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface LoadedStatement {
  entity: CustomerStatementData["entity"];
  entries: CustomerStatementData["entries"];
  cachedBalance: number | null;
  /** هل البيانات مُشتقّة من مستندات بدل دفتر حقيقي؟ */
  derived: boolean;
  /** هل يوجد مصدر بيانات فعلي؟ */
  hasSourceData: boolean;
  /** هل تعذّر جلب مصدر إثراء اختياري مع سلامة الأرقام الدفترية؟ */
  partialData?: boolean;
  /** تنبيهات عدم اكتمال الإثراء أو القيود غير المصنفة */
  warnings?: string[];
  /** تفصيل إضافي خاص بكشف الخزينة */
  breakdown?: CashStatementData["breakdown"];
}

export async function loadStatementSource(
  entityType: StatementEntityType,
  entityId: string,
  lang: "ar" | "en" = "ar",
): Promise<LoadedStatement> {
  if (!entityId) {
    throw new Error(lang === "ar" ? "يجب تحديد جهة لعرض الكشف." : "An entity must be selected.");
  }

  if (entityType === "customer") {
    if (!UUID_PATTERN.test(entityId)) {
      throw new Error(
        lang === "ar"
          ? `معرّف العميل غير صالح: ${entityId}`
          : `Invalid customer identifier: ${entityId}`,
      );
    }
    const data: CustomerStatementData = await loadCustomerStatement(entityId, lang);
    return {
      entity: data.entity,
      entries: data.entries,
      cachedBalance: data.cachedBalance,
      derived: false,
      hasSourceData: data.hasLedgerData,
      partialData: data.partialData ?? false,
      warnings: data.warnings ?? [],
    };
  }

  if (entityType === "supplier") {
    if (!UUID_PATTERN.test(entityId)) {
      throw new Error(
        lang === "ar"
          ? `معرّف المورد غير صالح: ${entityId}`
          : `Invalid supplier identifier: ${entityId}`,
      );
    }
    const data: SupplierStatementData = await loadSupplierStatement(entityId, lang);
    return {
      entity: data.entity,
      entries: data.entries,
      cachedBalance: data.cachedBalance,
      derived: data.derived,
      hasSourceData: data.entries.length > 0,
      partialData: data.partialData ?? false,
      warnings: data.warnings ?? [],
    };
  }

  const data: CashStatementData = await loadCashStatement(lang, entityId);
  return {
    entity: data.entity,
    entries: data.entries,
    cachedBalance: null,
    derived: true,
    hasSourceData: data.entries.length > 0,
    partialData: data.partialData ?? false,
    warnings: data.warnings ?? [],
    breakdown: data.breakdown,
  };
}

/**
 * قائمة الجهات القابلة لإنشاء كشف لها.
 * تُبنى من جداول customers/suppliers الموجودة — بلا أي جدول جديد.
 * كشف المندوب غير مدعوم لأن كيان المندوب غير موجود في النظام.
 */
export interface StatementPartyOption {
  id: string;
  name: string;
  phone: string | null;
  balance: number;
}

const SUPPORTED_ENTITY_TYPES: StatementEntityType[] = ["customer", "supplier", "cash"];

const UNSUPPORTED_ENTITY_TYPES = [
  {
    type: "representative",
    reasonAr: "لا يوجد كيان مندوب في النظام (لا جدول ولا حقل مرتبط بالمبيعات)",
    reasonEn: "No representative entity exists in the schema",
  },
] as const;

export type { CashStatementData, CustomerStatementData, SupplierStatementData };
