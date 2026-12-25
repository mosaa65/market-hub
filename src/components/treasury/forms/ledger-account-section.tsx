/**
 * قسم «الحساب في دليل الحسابات» المشترك بين نماذج الصندوق والبنك والمحفظة.
 *
 * الافتراضي: إنشاء حساب ترحيلي خاص بالوعاء تحت 1100 بالرقم التسلسلي التالي
 * للعائلة (تُعرض معاينته قبل الحفظ). البديل: ربطه بحساب أصول ترحيلي قائم
 * (مثلًا حساب نُقل من نظام سابق). بعد الإنشاء يُعرض الحساب للقراءة فقط —
 * تغيير حساب وعاء له حركات يكسر كشفه.
 */
import { useMemo } from "react";
import { BookOpen, Link2, Lock, Sparkles } from "lucide-react";
import { AccountPicker, type AccountOption } from "@/components/ledger/account-picker";
import {
  useChartAccountsWithBalances,
  useNextTreasuryAccountCode,
} from "@/hooks/use-treasury-vessels";
import { useI18n } from "@/lib/i18n";
import { toSystemDigits } from "@/lib/format-preferences";
import {
  TREASURY_VESSEL_KINDS,
  vesselCodeRangeLabel,
  type TreasuryVesselKind,
} from "@/lib/treasury/vessel-kinds";
import { ChoiceCard, Field, FormSection } from "./form-kit";

export type LedgerAccountMode = "auto" | "link";

export interface LedgerAccountSectionProps {
  kind: TreasuryVesselKind;
  open: boolean;
  mode: LedgerAccountMode;
  onModeChange: (mode: LedgerAccountMode) => void;
  linkedAccountId: string | null;
  onLinkedAccountChange: (id: string | null) => void;
  /** وعاء قائم: يُعرض حسابه فقط. */
  existingAccount?: { code: string; name_ar: string } | null;
  /** الاسم الذي سيحمله الحساب الجديد (معاينة). */
  previewName: string;
}

export function LedgerAccountSection({
  kind,
  open,
  mode,
  onModeChange,
  linkedAccountId,
  onLinkedAccountChange,
  existingAccount,
  previewName,
}: LedgerAccountSectionProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const meta = TREASURY_VESSEL_KINDS[kind];
  const isEditing = Boolean(existingAccount);
  const nextCode = useNextTreasuryAccountCode(kind, open && !isEditing);
  const chart = useChartAccountsWithBalances();

  const options = useMemo<AccountOption[]>(
    () =>
      (chart.data ?? [])
        .filter(
          (a) =>
            a.is_postable && a.is_active && a.account_type === "ASSET" && a.code.startsWith("11"),
        )
        .map((a) => ({
          id: a.id,
          code: a.code,
          name_ar: a.name_ar,
          is_postable: true,
          balance: a.current_balance,
        })),
    [chart.data],
  );
  const linkedCode = options.find((o) => o.id === linkedAccountId)?.code ?? "";

  const title = isAr ? "الحساب في دليل الحسابات" : "Chart of accounts";

  if (isEditing && existingAccount) {
    return (
      <FormSection icon={<BookOpen />} title={title}>
        <div className="flex items-center gap-3 rounded-2xl border border-border/70 bg-surface/60 p-3.5">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10 font-mono text-xs font-bold text-primary">
            {toSystemDigits(existingAccount.code)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-bold text-foreground">{existingAccount.name_ar}</p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              {isAr
                ? "الحساب مثبّت بعد الإنشاء حتى لا ينقطع كشف الحركات."
                : "Locked after creation so the movement statement stays intact."}
            </p>
          </div>
          <Lock className="size-4 shrink-0 text-muted-foreground" />
        </div>
      </FormSection>
    );
  }

  return (
    <FormSection
      icon={<BookOpen />}
      title={title}
      aside={
        <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
          {isAr ? "النطاق" : "Range"} {toSystemDigits(vesselCodeRangeLabel(kind))}
        </span>
      }
    >
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <ChoiceCard
          selected={mode === "auto"}
          onClick={() => onModeChange("auto")}
          icon={<Sparkles />}
          title={isAr ? "إنشاء حساب خاص تلقائيًا" : "Create its own account"}
          description={isAr ? "تحت 1100 النقدية وما في حكمها" : "Under 1100 Cash & equivalents"}
        />
        <ChoiceCard
          selected={mode === "link"}
          onClick={() => onModeChange("link")}
          icon={<Link2 />}
          title={isAr ? "ربط بحساب موجود" : "Link an existing account"}
          description={isAr ? "حساب أصول ترحيلي قائم" : "An existing postable asset"}
        />
      </div>

      {mode === "auto" ? (
        <div className="flex items-center gap-3 rounded-2xl border border-dashed border-primary/30 bg-primary/[0.04] p-3.5">
          <span className="grid h-10 min-w-14 shrink-0 place-items-center rounded-xl border border-primary/25 bg-background px-2 font-mono text-sm font-bold text-primary tabular-nums">
            {nextCode.isLoading ? "…" : toSystemDigits(nextCode.data ?? "—")}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-bold text-foreground">
              {previewName.trim() || (isAr ? `${meta.singularAr} جديد` : `New ${meta.singularEn}`)}
            </p>
            <p className="mt-0.5 text-[10px] leading-relaxed text-muted-foreground">
              {isAr
                ? "رقم تسلسلي يُحجز عند الحفظ — حساب ترحيلي يتطلب مطابقة، تابع لـ 1100."
                : "Sequential number reserved on save — postable, reconciled, under 1100."}
            </p>
          </div>
        </div>
      ) : (
        <Field
          label={isAr ? "الحساب المرتبط" : "Linked account"}
          required
          hint={
            isAr
              ? "تظهر حسابات الأصول الترحيلية تحت 11 فقط. يمكن لأكثر من وعاء مشاركة حساب، لكن الكشف يصبح مجمّعًا."
              : "Only postable 11xx asset accounts. Sharing an account merges their statements."
          }
        >
          <AccountPicker
            accounts={options}
            value={linkedCode}
            lang={lang}
            sortScope={`vessel-form-${kind}`}
            onChange={(code) =>
              onLinkedAccountChange(options.find((o) => o.code === code)?.id ?? null)
            }
          />
        </Field>
      )}
    </FormSection>
  );
}
