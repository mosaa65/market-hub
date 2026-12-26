/**
 * E4 — تخطيط تعديل الوعاء المالي على عقد يونس (Y10).
 *
 * شاشات الإعداد ترسل «رقعة» واحدة (الاسم، الافتراضي، التفعيل …). الخادم
 * يفصلها إلى ثلاث عمليات ذرية: تعديل البيانات، `set-active`، و`set-default`.
 * هذه الدالة النقية تحدد أي العمليات يلزم وبأي ترتيب، بلا أي شبكة، حتى
 * تُختبر وحدها:
 *
 *   - التعطيل: البيانات أولاً ثم `set-active(false)` (الخادم يزيل الافتراضي
 *     معه، ويرفض تعطيل وعاء رصيده غير صفري).
 *   - التفعيل: `set-active(true)` أولاً، ثم البيانات، ثم `set-default` إن طُلب.
 *   - لا يوجد «إلغاء افتراضي» في العقد: الافتراضي يتغير فقط باختيار وعاء آخر،
 *     فطلب `is_default: false` يُتجاهل ولا يترك النظام بلا افتراضي.
 *   - الحقول التي لا يحملها العقد بعد (العملة المقترحة للصندوق، وهوية
 *     المحفظة brand_key) تُعاد في `display` لتُحفظ كحقول عرض فقط.
 */

export type VesselMutationStep =
  { op: "update" } | { op: "set-active"; isActive: boolean } | { op: "set-default" };

export interface VesselCurrentState {
  is_default: boolean;
  is_active: boolean;
}

export interface VesselPatchFlags {
  is_default?: boolean;
  is_active?: boolean;
}

/** يرتب خطوات التعديل حسب الحالة الحالية والرقعة المطلوبة. */
export function planVesselSteps(
  current: VesselCurrentState | null | undefined,
  patch: VesselPatchFlags,
  hasDataChanges: boolean,
): VesselMutationStep[] {
  const wasActive = current?.is_active ?? true;
  const wasDefault = current?.is_default ?? false;
  const wantsActive = patch.is_active ?? wasActive;
  const steps: VesselMutationStep[] = [];

  if (!wantsActive) {
    if (hasDataChanges) steps.push({ op: "update" });
    if (wasActive || current == null) steps.push({ op: "set-active", isActive: false });
    return steps;
  }

  if (!wasActive) steps.push({ op: "set-active", isActive: true });
  if (hasDataChanges) steps.push({ op: "update" });
  if (patch.is_default === true && !wasDefault) steps.push({ op: "set-default" });
  return steps;
}

/** يحذف المفاتيح غير المعرّفة حتى لا يُرسل للخادم «تعديل» فارغ. */
export function compactPatch<T extends Record<string, unknown>>(patch: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

export function normalizeIso(code: string | null | undefined): string | undefined {
  const c = typeof code === "string" ? code.trim().toUpperCase() : "";
  return /^[A-Z]{3}$/.test(c) ? c : undefined;
}
