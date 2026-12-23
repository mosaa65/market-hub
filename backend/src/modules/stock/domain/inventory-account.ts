/**
 * مصدر الحقيقة الوحيد لتحديد حساب المخزون حسب فئة الصنف.
 * يطابق دالة قاعدة البيانات: public.production_inventory_account_code(public.item_class)
 */
export function inventoryAccountCodeForClass(itemClass: string | null | undefined): string {
  switch (itemClass) {
    case "RAW_MATERIAL":
      return "1311";
    case "BY_PRODUCT":
      return "1314";
    case "PACKAGING":
      return "1315";
    case "FINISHED_GOOD":
    default:
      return "1313";
  }
}

/**
 * يحدد حساب المصروف للمشتريات غير المخزنية (الخدمات والأصناف غير المتتبعة).
 * إذا عُيّن حساب مصروف صريح على الصنف أو كان من فئة مواد التعبئة يُوجّه لحسابه المخصص،
 * وإلا يعود إلى 5911 (مصروفات متنوعة).
 */
export function nonTrackedPurchaseAccountCode(args: {
  itemClass?: string | null;
  attributes?: Record<string, unknown> | null;
}): string {
  const attrs = args.attributes ?? null;
  const explicit =
    typeof attrs?.expense_account_code === "string"
      ? attrs.expense_account_code.trim()
      : "";
  if (/^\d{4}$/.test(explicit)) {
    return explicit;
  }
  const previousClass =
    typeof attrs?.previous_item_class === "string" ? attrs.previous_item_class : null;
  if (args.itemClass === "PACKAGING" || previousClass === "PACKAGING") {
    return "5253";
  }
  return "5911";
}
