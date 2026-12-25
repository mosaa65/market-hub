/**
 * إضافة حساب إلى دليل الحسابات.
 *
 *  - الأب حساب تجميعي فقط؛ نوع الحساب (أصول، التزامات …) يُورث منه ولا يُختار.
 *  - الرقم تسلسلي تلقائي داخل نطاق الأب (1000 → 1100، 1100 → 1101، 1311 → 131101)
 *    ويُحجز في الخادم تحت قفل؛ ما يظهر هنا معاينة. يمكن إدخاله يدويًا بشرط أن
 *    يبدأ برقم القسم وألا يتكرر.
 *  - الحساب الترحيلي يقبل القيود؛ التجميعي يجمع حسابات فرعية فقط.
 */
import { useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  FolderTree,
  Hash,
  Layers,
  ListTree,
  PenLine,
  Sparkles,
  Type,
} from "lucide-react";
import { AccountPicker, type AccountOption } from "@/components/ledger/account-picker";
import { toast } from "@/components/ui/sonner";
import { useI18n } from "@/lib/i18n";
import { toSystemDigits } from "@/lib/format-preferences";
import {
  useChartAccountsWithBalances,
  useCreateChartAccount,
  useNextChartAccountCode,
} from "@/hooks/use-treasury-vessels";
import {
  ChoiceCard,
  Field,
  FormError,
  FormSection,
  FormShell,
  IconInput,
  SwitchRow,
  TextArea,
} from "@/components/treasury/forms/form-kit";

const TYPE_LABELS: Record<string, [string, string]> = {
  ASSET: ["أصول", "Assets"],
  LIABILITY: ["التزامات", "Liabilities"],
  EQUITY: ["حقوق ملكية", "Equity"],
  REVENUE: ["إيرادات", "Revenue"],
  EXPENSE: ["مصروفات", "Expenses"],
};

export interface ChartAccountFormDialogProps {
  open: boolean;
  onClose: () => void;
  /** فتح النموذج تحت حساب أب محدد (زر «إضافة فرعي»). */
  initialParentId?: string | null;
  onSaved?: (account: { id: string; code: string; name_ar: string }) => void;
}

export function ChartAccountFormDialog({
  open,
  onClose,
  initialParentId,
  onSaved,
}: ChartAccountFormDialogProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const chart = useChartAccountsWithBalances();
  const create = useCreateChartAccount();

  const [parentId, setParentId] = useState<string | null>(null);
  const [nameAr, setNameAr] = useState("");
  const [manualCode, setManualCode] = useState(false);
  const [code, setCode] = useState("");
  const [isPostable, setIsPostable] = useState(true);
  const [requiresReconciliation, setRequiresReconciliation] = useState(false);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setParentId(initialParentId ?? null);
    setNameAr("");
    setManualCode(false);
    setCode("");
    setIsPostable(true);
    setRequiresReconciliation(false);
    setNotes("");
    setError(null);
  }, [open, initialParentId]);

  const groups = useMemo<AccountOption[]>(
    () =>
      (chart.data ?? [])
        .filter((a) => !a.is_postable && a.is_active)
        .sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }))
        .map((a) => ({
          id: a.id,
          code: a.code,
          name_ar: a.name_ar,
          parent_id: a.parent_id,
          is_postable: false,
          is_group: true,
          balance: a.current_balance,
        })),
    [chart.data],
  );
  const parent = (chart.data ?? []).find((a) => a.id === parentId) ?? null;
  const siblings = useMemo(
    () =>
      (chart.data ?? [])
        .filter((a) => a.parent_id === parentId)
        .sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true })),
    [chart.data, parentId],
  );
  const nextCode = useNextChartAccountCode(open ? parentId : null);

  const codeError = useMemo(() => {
    if (!manualCode || !code.trim()) return null;
    if (!/^[0-9]+$/.test(code.trim())) return isAr ? "أرقام فقط" : "Digits only";
    if (parent && code.trim()[0] !== parent.code[0])
      return isAr ? `يجب أن يبدأ بـ ${parent.code[0]}` : `Must start with ${parent.code[0]}`;
    if ((chart.data ?? []).some((a) => a.code === code.trim()))
      return isAr ? "الرمز مستخدم بالفعل" : "Code already used";
    return null;
  }, [manualCode, code, parent, chart.data, isAr]);

  const canSubmit =
    Boolean(parentId) &&
    nameAr.trim().length > 0 &&
    !codeError &&
    (!manualCode || code.trim().length > 0);

  async function submit() {
    if (!parentId) return;
    setError(null);
    try {
      const result = await create.mutateAsync({
        parentId,
        nameAr,
        code: manualCode ? code : null,
        isPostable,
        requiresReconciliation: isPostable && requiresReconciliation,
        notes,
      });
      toast.success(
        isAr
          ? `تمت إضافة الحساب ${result.code} — ${result.name_ar}`
          : `Account ${result.code} created`,
      );
      onSaved?.(result);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const typeLabel = parent ? TYPE_LABELS[parent.account_type] : null;
  const previewCode = manualCode ? code.trim() : (nextCode.data ?? "");

  return (
    <FormShell
      open={open}
      onClose={onClose}
      onSubmit={() => void submit()}
      saving={create.isPending}
      canSubmit={canSubmit}
      icon={<BookOpen />}
      title={isAr ? "إضافة حساب إلى الدليل" : "Add a ledger account"}
      subtitle={
        isAr
          ? "الرقم تسلسلي تلقائي حسب القسم، والنوع يُورث من الحساب الأب"
          : "Sequential number per section; type is inherited from the parent"
      }
      submitLabel={isAr ? "إضافة الحساب" : "Add account"}
      footerNote={<FormError message={error} />}
    >
      <FormSection
        icon={<FolderTree />}
        title={isAr ? "موقع الحساب في الشجرة" : "Position in the tree"}
      >
        <Field
          label={isAr ? "الحساب الأب (تجميعي)" : "Parent group account"}
          required
          hint={
            isAr
              ? "مثال: 1100 النقدية وما في حكمها، 5200 المصروفات التشغيلية"
              : "e.g. 1100 Cash & equivalents"
          }
        >
          <AccountPicker
            accounts={groups}
            value={parent?.code ?? ""}
            lang={lang}
            sortScope="chart-account-form-parent"
            onChange={(c) => setParentId(groups.find((g) => g.code === c)?.id ?? null)}
          />
        </Field>

        {parent ? (
          <div className="grid grid-cols-3 gap-2 text-center">
            <InfoTile
              label={isAr ? "النوع" : "Type"}
              value={typeLabel ? (isAr ? typeLabel[0] : typeLabel[1]) : parent.account_type}
            />
            <InfoTile
              label={isAr ? "الحسابات الفرعية" : "Children"}
              value={toSystemDigits(siblings.length)}
            />
            <InfoTile
              label={isAr ? "آخر رقم" : "Last code"}
              value={siblings.length ? toSystemDigits(siblings[siblings.length - 1].code) : "—"}
              mono
            />
          </div>
        ) : null}
      </FormSection>

      <FormSection icon={<Sparkles />} title={isAr ? "بيانات الحساب" : "Account details"}>
        <Field label={isAr ? "اسم الحساب" : "Account name"} required>
          <IconInput
            icon={<Type />}
            required
            value={nameAr}
            onChange={(e) => setNameAr(e.target.value)}
            maxLength={120}
            placeholder={isAr ? "مثال: صندوق فرع المطحنة" : "e.g. Mill branch till"}
          />
        </Field>

        <div className="flex items-center gap-3 rounded-2xl border border-dashed border-primary/30 bg-primary/[0.04] p-3.5">
          <span className="grid h-11 min-w-16 shrink-0 place-items-center rounded-xl border border-primary/25 bg-background px-2 font-mono text-base font-bold tabular-nums text-primary">
            {!parentId
              ? "—"
              : nextCode.isLoading && !manualCode
                ? "…"
                : toSystemDigits(previewCode || "—")}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-foreground">
              {manualCode
                ? isAr
                  ? "رقم يدوي"
                  : "Manual code"
                : isAr
                  ? "رقم تسلسلي تلقائي"
                  : "Automatic sequential code"}
            </p>
            <p className="mt-0.5 text-[10px] leading-relaxed text-muted-foreground">
              {nextCode.error && !manualCode
                ? nextCode.error.message
                : isAr
                  ? "يُحجز الرقم النهائي عند الحفظ — إن سبقك مستخدم آخر يأخذ حسابك الرقم التالي."
                  : "Reserved on save — if someone else takes it you get the next one."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setManualCode((m) => !m);
              setCode(nextCode.data ?? "");
            }}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-border/70 bg-background px-2.5 text-[10.5px] font-bold text-muted-foreground transition hover:text-foreground"
          >
            {manualCode ? <Sparkles className="size-3" /> : <PenLine className="size-3" />}
            {manualCode ? (isAr ? "تلقائي" : "Auto") : isAr ? "يدوي" : "Manual"}
          </button>
        </div>
        {manualCode ? (
          <Field label={isAr ? "رمز الحساب" : "Account code"} required error={codeError}>
            <IconInput
              icon={<Hash />}
              mono
              dir="ltr"
              inputMode="numeric"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))}
              maxLength={12}
            />
          </Field>
        ) : null}
      </FormSection>

      <FormSection icon={<Layers />} title={isAr ? "طبيعة الحساب" : "Account nature"}>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <ChoiceCard
            selected={isPostable}
            onClick={() => setIsPostable(true)}
            icon={<PenLine />}
            title={isAr ? "ترحيلي" : "Postable"}
            description={isAr ? "تُسجَّل عليه القيود مباشرة" : "Journal lines post to it"}
          />
          <ChoiceCard
            selected={!isPostable}
            onClick={() => setIsPostable(false)}
            icon={<ListTree />}
            title={isAr ? "تجميعي" : "Group"}
            description={isAr ? "يجمع حسابات فرعية فقط" : "Only holds sub-accounts"}
          />
        </div>
        {isPostable ? (
          <SwitchRow
            title={isAr ? "يتطلب مطابقة" : "Requires reconciliation"}
            description={
              isAr
                ? "للصناديق والبنوك والمحافظ وما يُطابق بكشف خارجي"
                : "For tills, banks and wallets"
            }
            checked={requiresReconciliation}
            onChange={setRequiresReconciliation}
          />
        ) : null}
      </FormSection>

      <Field label={isAr ? "ملاحظات" : "Notes"}>
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
      </Field>
    </FormShell>
  );
}

function InfoTile({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-xl border border-border/60 bg-surface/60 px-2 py-2">
      <p className="text-[9.5px] font-semibold text-muted-foreground">{label}</p>
      <p className={`mt-0.5 truncate text-xs font-bold text-foreground ${mono ? "font-mono" : ""}`}>
        {value}
      </p>
    </div>
  );
}
