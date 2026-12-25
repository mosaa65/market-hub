/**
 * إضافة طريقة دفع من إنشاء المنشأة.
 *
 * مؤشر صريح لما لا تجلبه هذه الشاشة، لأنه أهم من ما تجلبه:
 * لا يرفع العميل صورة، ولا يكتب رابطاً، ولا يختار نوع حساب محاسبي.
 *
 * WHY THE TWO CHOICES ARE THE WHOLE FORM
 * --------------------------------------
 * A method needs a name, an icon, and — the part that is not cosmetic — which
 * family of money it represents. The last one is asked as a plain question
 * («كيف تُحصَّل؟») and the account family is DERIVED from the answer by the
 * database:
 *
 *   bank_transfer / cheque  ->  BANK    (يخرج عبر البنك)
 *   mobile_money            ->  WALLET  (محفظة)
 *   card                    ->  CARD
 *   cash                    ->  CASH
 *
 * Deriving it rather than offering it is what makes the feature safe. A
 * dropdown of account kinds would let a business point a wallet at the till and
 * silently overstate cash for as long as nobody looked. There is no such
 * dropdown here, and the RPC does not accept one either.
 */

import { useEffect, useMemo, useState } from "react";
import {
  Banknote,
  Check,
  CreditCard,
  FileCheck2,
  Landmark,
  LayoutGrid,
  Palette,
  Sparkles,
  Type,
  Wallet,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { toSystemDigits } from "@/lib/format-preferences";
import {
  CATALOG_BY_LEGACY_VALUE,
  paymentMethodLabel,
  PAYMENT_CONTEXTS,
  PAYMENT_CONTEXT_LABELS,
  PAYMENT_ICON_CHOICES,
  type LegacyPaymentValue,
  type PaymentContext,
} from "@/lib/payments/payment-methods";
import { useCreateTenantPaymentMethod, usePaymentMethods } from "@/hooks/use-payment-methods";
import {
  ChoiceCard,
  Field,
  FormError,
  FormSection,
  FormShell,
  IconInput,
} from "@/components/treasury/forms/form-kit";
import { PaymentMethodIcon } from "./payment-method-icon";

/**
 * كيف تُحصَّل النقود فعليًا. `credit` و`split` مستبعدان: الأول غياب تحصيل،
 * والثاني نتيجة تجزئة لا طريقة يختارها المستخدم.
 *
 * الأكواد تُقرأ من الكتالوج ولا تُكتب هنا (المحفظة 1131، والشيك 1221 برسم
 * التحصيل) — شرح خاطئ تحت زر الإنشاء ينتج طريقة مربوطة بحساب لا يطابق قيودها.
 */
const COLLECTION_OPTIONS: readonly {
  value: LegacyPaymentValue;
  icon: typeof Banknote;
  iconKey: string;
  descAr: string;
  descEn: string;
}[] = [
  {
    value: "bank_transfer",
    icon: Landmark,
    iconKey: "bank",
    descAr: "حوالة أو إيداع في حساب بنكي",
    descEn: "Transfer or deposit to a bank",
  },
  {
    value: "mobile_money",
    icon: Wallet,
    iconKey: "wallet",
    descAr: "جيب، فلوسك، ون كاش …",
    descEn: "Jaib, Floosak, One Cash …",
  },
  {
    value: "card",
    icon: CreditCard,
    iconKey: "card",
    descAr: "بطاقة عبر جهاز نقاط البيع",
    descEn: "Card on a POS terminal",
  },
  {
    value: "cheque",
    icon: FileCheck2,
    iconKey: "cheque",
    descAr: "يُسجَّل برسم التحصيل حتى صرفه",
    descEn: "Held for collection until cleared",
  },
  {
    value: "cash",
    icon: Banknote,
    iconKey: "cash",
    descAr: "نقدًا إلى الصندوق",
    descEn: "Cash into a till",
  },
];

const DEFAULT_CONTEXTS: PaymentContext[] = [
  "pos",
  "sales",
  "purchases",
  "expenses",
  "customer_collection",
];

export interface AddPaymentMethodDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (id: string) => void;
  /** Pre-select the collection way when the screen was opened from a family row. */
  initialLegacyValue?: LegacyPaymentValue;
}

export function AddPaymentMethodDialog({
  open,
  onOpenChange,
  onCreated,
  initialLegacyValue = "bank_transfer",
}: AddPaymentMethodDialogProps) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const { methods } = usePaymentMethods();
  const { create, isCreating } = useCreateTenantPaymentMethod();

  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [iconKey, setIconKey] = useState("bank");
  const [iconTouched, setIconTouched] = useState(false);
  const [legacyValue, setLegacyValue] = useState<LegacyPaymentValue>(initialLegacyValue);
  const [contexts, setContexts] = useState<PaymentContext[]>(DEFAULT_CONTEXTS);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setNameAr("");
    setNameEn("");
    setIconTouched(false);
    setLegacyValue(initialLegacyValue);
    setIconKey(COLLECTION_OPTIONS.find((o) => o.value === initialLegacyValue)?.iconKey ?? "wallet");
    setContexts(DEFAULT_CONTEXTS);
    setError(null);
  }, [open, initialLegacyValue]);

  // الأيقونة تتبع طريقة التحصيل حتى يختار المستخدم أيقونة بنفسه.
  useEffect(() => {
    if (iconTouched) return;
    const key = COLLECTION_OPTIONS.find((o) => o.value === legacyValue)?.iconKey;
    if (key && PAYMENT_ICON_CHOICES.some((c) => c.key === key)) setIconKey(key);
  }, [legacyValue, iconTouched]);

  const trimmed = nameAr.trim();
  const duplicate = methods.some((m) => m.nameAr.trim() === trimmed && m.isActive);
  const canSubmit = trimmed.length > 0 && trimmed.length <= 60 && contexts.length > 0 && !duplicate;
  const accountCode = CATALOG_BY_LEGACY_VALUE.get(legacyValue)?.defaultAccountCode ?? null;
  const familyLabel = useMemo(
    () => paymentMethodLabel(legacyValue, ar ? "ar" : "en"),
    [legacyValue, ar],
  );

  async function submit() {
    setError(null);
    try {
      const id = await create({
        nameAr: trimmed,
        nameEn: nameEn.trim() || null,
        iconKey,
        legacyValue,
        contexts,
      });
      onOpenChange(false);
      onCreated?.(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const toggleContext = (context: PaymentContext) =>
    setContexts((prev) =>
      prev.includes(context) ? prev.filter((c) => c !== context) : [...prev, context],
    );

  return (
    <FormShell
      open={open}
      onClose={() => !isCreating && onOpenChange(false)}
      onSubmit={() => void submit()}
      saving={isCreating}
      canSubmit={canSubmit}
      icon={<PaymentMethodIcon iconKey={iconKey} className="size-5" tone />}
      title={ar ? "إضافة طريقة دفع" : "Add a payment method"}
      subtitle={
        ar
          ? "طريقة تخصّ منشأتك — تظهر فورًا في الشاشات التي تختارها"
          : "A method of your own — it appears in the screens you choose"
      }
      submitLabel={ar ? "إضافة الطريقة" : "Add method"}
      maxWidthClassName="max-w-xl"
      footerNote={<FormError message={error} />}
    >
      {/* معاينة حيّة كما ستظهر في نقطة البيع */}
      <div className="flex items-center gap-3 rounded-2xl border border-border/70 bg-gradient-to-br from-primary/[0.06] to-transparent p-3.5">
        <span className="grid size-12 shrink-0 place-items-center rounded-full border border-primary/20 bg-background shadow-sm">
          <PaymentMethodIcon iconKey={iconKey} className="size-6" tone />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-foreground">
            {trimmed || (ar ? "اسم الطريقة" : "Method name")}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
            {familyLabel}
            {accountCode
              ? ` · ${ar ? "تُسوّى على" : "Settles to"} ${toSystemDigits(accountCode)}`
              : ""}
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">
          {ar ? "معاينة" : "Preview"}
        </span>
      </div>

      <FormSection icon={<Sparkles />} title={ar ? "البيانات الأساسية" : "Primary information"}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field
            label={ar ? "اسم الطريقة" : "Method name"}
            required
            error={
              duplicate
                ? ar
                  ? "توجد طريقة مفعّلة بهذا الاسم — عدّل اسمها بدل إضافة أخرى."
                  : "An active method already uses this name."
                : null
            }
          >
            <IconInput
              icon={<Type />}
              value={nameAr}
              onChange={(event) => setNameAr(event.target.value)}
              maxLength={60}
              autoFocus
              required
              placeholder={ar ? "مثال: حوالات الكريمي" : "e.g. Kuraimi transfers"}
            />
          </Field>
          <Field label={ar ? "الاسم بالإنجليزية" : "English name"}>
            <IconInput
              dir="ltr"
              value={nameEn}
              onChange={(event) => setNameEn(event.target.value)}
              maxLength={60}
              placeholder="Kuraimi transfers"
            />
          </Field>
        </div>
      </FormSection>

      <FormSection icon={<Landmark />} title={ar ? "كيف تُحصَّل النقود؟" : "How is it collected?"}>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {COLLECTION_OPTIONS.map((option) => {
            const Icon = option.icon;
            const code = CATALOG_BY_LEGACY_VALUE.get(option.value)?.defaultAccountCode;
            return (
              <ChoiceCard
                key={option.value}
                selected={option.value === legacyValue}
                onClick={() => setLegacyValue(option.value)}
                icon={<Icon />}
                title={paymentMethodLabel(option.value, ar ? "ar" : "en")}
                description={
                  <>
                    {ar ? option.descAr : option.descEn}
                    {code ? (
                      <span className="ms-1 font-mono font-bold text-primary/80">
                        · {toSystemDigits(code)}
                      </span>
                    ) : null}
                  </>
                }
              />
            );
          })}
        </div>
        <p className="text-[10px] leading-relaxed text-muted-foreground">
          {ar
            ? "عائلة الحساب المحاسبي تُستنتج من طريقة التحصيل ولا تُختار يدويًا — حتى لا تُوجَّه محفظة إلى الصندوق خطأً. يمكنك بعد الإنشاء ربطها بصندوق أو بنك أو محفظة محددة."
            : "The ledger family is derived from the collection way, never picked by hand. You can link a specific till, bank or wallet afterwards."}
        </p>
      </FormSection>

      <FormSection icon={<Palette />} title={ar ? "الأيقونة" : "Icon"}>
        <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8">
          {PAYMENT_ICON_CHOICES.map((choice) => {
            const selected = choice.key === iconKey;
            return (
              <button
                key={choice.key}
                type="button"
                onClick={() => {
                  setIconTouched(true);
                  setIconKey(choice.key);
                }}
                aria-pressed={selected}
                title={ar ? choice.labelAr : choice.labelEn}
                className={cn(
                  "relative grid aspect-square place-items-center rounded-2xl border transition",
                  selected
                    ? "border-primary bg-primary/10 text-primary ring-1 ring-primary/30"
                    : "border-border/70 bg-surface/60 text-muted-foreground hover:border-primary/40",
                )}
              >
                <PaymentMethodIcon iconKey={choice.key} className="size-5" tone={selected} />
                {selected ? (
                  <Check className="absolute -end-1 -top-1 size-3.5 rounded-full bg-primary p-0.5 text-primary-foreground" />
                ) : null}
              </button>
            );
          })}
        </div>
      </FormSection>

      <FormSection
        icon={<LayoutGrid />}
        title={ar ? "تظهر في" : "Shown in"}
        aside={
          <span className="text-[10px] font-semibold text-muted-foreground">
            {toSystemDigits(contexts.length)} / {toSystemDigits(PAYMENT_CONTEXTS.length)}
          </span>
        }
      >
        <div className="flex flex-wrap gap-1.5">
          {PAYMENT_CONTEXTS.map((context) => {
            const on = contexts.includes(context);
            return (
              <button
                key={context}
                type="button"
                aria-pressed={on}
                onClick={() => toggleContext(context)}
                className={cn(
                  "inline-flex h-8 items-center gap-1 rounded-full border px-3 text-[11px] font-semibold transition",
                  on
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border/60 text-muted-foreground hover:text-foreground",
                )}
              >
                {on ? <Check className="size-3" /> : null}
                {ar ? PAYMENT_CONTEXT_LABELS[context].ar : PAYMENT_CONTEXT_LABELS[context].en}
              </button>
            );
          })}
        </div>
        {contexts.length === 0 ? (
          <p className="text-[10px] font-semibold text-destructive">
            {ar ? "اختر شاشة واحدة على الأقل." : "Pick at least one screen."}
          </p>
        ) : null}
      </FormSection>
    </FormShell>
  );
}
