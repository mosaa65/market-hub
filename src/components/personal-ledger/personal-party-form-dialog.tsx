import { useEffect, useRef, useState } from "react";
import {
  Check,
  FileText,
  Loader2,
  Phone,
  Sparkles,
  User,
  Wallet,
  X,
} from "lucide-react";
import { CountrySelector } from "@/components/country-selector";
import { CurrencySelect } from "@/components/currency/currency-select";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { AmountInput } from "@/components/ui/amount-input";
import { toast } from "@/components/ui/sonner";
import { VoiceInputButton } from "@/components/voice/voice-input-button";
import { useCurrencies } from "@/hooks/use-currencies";
import { usePersonalLedgerMutations } from "@/hooks/use-personal-ledger";
import { DEFAULT_COUNTRY, type Country } from "@/lib/country-data";
import { useI18n } from "@/lib/i18n";
import { attachFormNavigation } from "@/lib/keyboard/form-navigation";
import { formatPhoneE164 } from "@/lib/phone-utils";
import { todayKey } from "@/lib/time/business-date";
import { cn } from "@/lib/utils";
import type { PersonalLedgerParty } from "@/lib/personal-ledger/types";
import { parsePersonalPhone } from "./personal-ledger-utils";

export interface PersonalPartyFormDialogProps {
  open: boolean;
  onClose: () => void;
  /** الشخص المراد تعديله؛ مرّر null أو undefined لإضافة شخص جديد. */
  initial?: PersonalLedgerParty | null;
  onSaved?: () => void;
}

/**
 * PersonalPartyFormDialog — نفس تصميم وبنية فورم إضافة/تعديل العميل والمورد
 * (`CustomerFormDialog` / `SupplierFormDialog`) مع حقول الدفتر الشخصي:
 * الاسم، رقم الهاتف بمحدد الدولة، الملاحظات، حالة النشاط (عند التعديل)،
 * والرصيد الافتتاحي الاختياري (عند الإضافة).
 */
export function PersonalPartyFormDialog({
  open,
  onClose,
  initial,
  onSaved,
}: PersonalPartyFormDialogProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const formRef = useRef<HTMLFormElement | null>(null);
  const { activeCurrencies, baseCurrency } = useCurrencies();
  const { createParty, updateParty } = usePersonalLedgerMutations();

  const [name, setName] = useState("");
  const [country, setCountry] = useState<Country>(DEFAULT_COUNTRY);
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [openingEnabled, setOpeningEnabled] = useState(false);
  const [openingAmount, setOpeningAmount] = useState<number | null>(null);
  const [openingSide, setOpeningSide] = useState<"RECEIVABLE" | "PAYABLE">("RECEIVABLE");
  const [openingCurrency, setOpeningCurrency] = useState(baseCurrency);
  const [openingDate, setOpeningDate] = useState(todayKey());

  const editing = Boolean(initial?.id);
  const saving = createParty.isPending || updateParty.isPending;

  useEffect(() => {
    if (!open) return;
    setName(initial?.name ?? "");
    const parsed = parsePersonalPhone(initial?.phone);
    setCountry(parsed.country);
    setPhone(parsed.local);
    setNotes(initial?.notes ?? "");
    setIsActive(initial?.is_active ?? true);
    setOpeningEnabled(false);
    setOpeningAmount(null);
    setOpeningSide("RECEIVABLE");
    setOpeningCurrency(baseCurrency);
    setOpeningDate(todayKey());
  }, [open, initial, baseCurrency]);

  useEffect(() => {
    if (!open) return;
    const el = formRef.current;
    return el ? attachFormNavigation(el) : undefined;
  }, [open]);

  if (!open) return null;

  async function save() {
    if (saving) return;
    if (!name.trim()) {
      toast.error(isAr ? "اكتب اسم الشخص" : "Enter a name");
      return;
    }
    if (!editing && openingEnabled && !(openingAmount && openingAmount > 0)) {
      toast.error(
        isAr
          ? "أدخل رصيدًا افتتاحيًا أو أوقف خيار الرصيد الافتتاحي"
          : "Enter an opening amount or turn off the opening balance option",
      );
      return;
    }

    const finalPhone = phone.trim() ? formatPhoneE164(phone.trim(), country.dialCode) : null;
    try {
      if (editing && initial) {
        await updateParty.mutateAsync({
          partyId: initial.id,
          name: name.trim(),
          phone: finalPhone,
          notes: notes.trim() || null,
          isActive,
        });
        toast.success(isAr ? "تم تحديث بيانات الشخص بنجاح" : "Person updated successfully");
      } else {
        const chosenCurrency = activeCurrencies.some((c) => c.code === openingCurrency)
          ? openingCurrency
          : baseCurrency;
        const opening =
          openingEnabled && (openingAmount ?? 0) > 0
            ? {
                amount: openingAmount!,
                currencyCode: chosenCurrency,
                side: openingSide,
                date: openingDate,
              }
            : null;
        await createParty.mutateAsync({
          name: name.trim(),
          phone: finalPhone,
          notes: notes.trim() || null,
          requestKey: crypto.randomUUID(),
          openingBalance: opening,
        });
        toast.success(
          isAr ? "تمت إضافة الشخص إلى الدفتر الشخصي" : "Person added to the personal ledger",
        );
      }
      onSaved?.();
      onClose();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : isAr ? "تعذر حفظ الشخص" : "Could not save person",
      );
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/60 p-0 backdrop-blur-sm animate-in fade-in duration-200 sm:items-center sm:p-4"
      onClick={() => !saving && onClose()}
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-border/80 bg-background/95 p-5 shadow-2xl backdrop-blur-md animate-in slide-in-from-bottom-3 duration-200 sm:max-h-[90dvh] sm:rounded-3xl sm:p-7 sm:zoom-in-95"
        onClick={(e) => e.stopPropagation()}
        dir={isAr ? "rtl" : "ltr"}
      >
        {/* الرأس */}
        <div className="flex shrink-0 items-start justify-between border-b border-border/60 pb-4">
          <div className="flex items-center gap-3.5">
            <div className="grid size-11 place-items-center rounded-2xl border border-primary/20 bg-primary/10 text-primary shadow-sm">
              <User className="size-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold leading-tight text-foreground sm:text-xl">
                {editing
                  ? isAr
                    ? "تعديل بيانات الشخص"
                    : "Edit Person Profile"
                  : isAr
                    ? "إضافة شخص جديد"
                    : "New Person Registration"}
              </h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {isAr
                  ? "سجل البيانات الأساسية ومعلومات التواصل والرصيد الافتتاحي"
                  : "Fill in identity, contact info, and opening balance"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label={isAr ? "إغلاق" : "Close"}
            className="grid size-8 place-items-center rounded-full bg-surface-2 text-muted-foreground transition hover:text-foreground disabled:pointer-events-none disabled:opacity-50 cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <form
          ref={formRef}
          data-form-nav-scope
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          className="mt-4 flex min-h-0 flex-1 flex-col"
        >
          <div className="custom-scrollbar flex-1 space-y-4 overflow-y-auto pe-1">
            {/* Section 1: Identity */}
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Sparkles className="size-3.5 text-primary" />
                <span>{isAr ? "البيانات الأساسية" : "Primary Information"}</span>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-foreground">
                  {isAr ? "الاسم" : "Name"} <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute start-3.5 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
                  <input
                    data-form-nav
                    required
                    autoFocus
                    disabled={saving}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={200}
                    placeholder={isAr ? "اسم الشخص" : "Person Name"}
                    className="h-12 w-full rounded-2xl border border-border/80 bg-surface/80 ps-11 pe-12 text-sm font-medium transition placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60"
                  />
                  <div className="absolute end-2.5 top-1/2 z-10 -translate-y-1/2">
                    <VoiceInputButton
                      fieldLabel={isAr ? "اسم الشخص" : "Person Name"}
                      currentValue={name}
                      onTranscript={(text) => setName(text)}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Section 2: Contact & Notes */}
            <div className="space-y-3 pt-1">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Phone className="size-3.5 text-primary" />
                <span>{isAr ? "بيانات الاتصال والملاحظات" : "Contact & Notes"}</span>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-foreground">
                  {isAr ? "رقم الهاتف" : "Phone Number"}
                </label>
                <div className="flex gap-2">
                  <CountrySelector value={country} onChange={setCountry} disabled={saving} />
                  <div className="relative flex-1">
                    <Phone className="pointer-events-none absolute left-3.5 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
                    <input
                      data-form-nav
                      type="tel"
                      dir="ltr"
                      disabled={saving}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="770000000"
                      maxLength={15}
                      className="h-12 w-full rounded-2xl border border-border/80 bg-surface/80 pl-11 pr-4 text-left font-mono text-sm font-medium transition placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-foreground">
                  {isAr ? "ملاحظات" : "Notes"}
                </label>
                <div className="relative">
                  <FileText className="pointer-events-none absolute start-3.5 top-3.5 z-10 size-4 text-muted-foreground" />
                  <textarea
                    data-form-nav
                    disabled={saving}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    maxLength={2000}
                    rows={3}
                    placeholder={isAr ? "ملاحظات اختيارية حول الشخص..." : "Optional notes..."}
                    className="w-full resize-none rounded-2xl border border-border/80 bg-surface/80 ps-11 pe-12 py-3 text-sm font-medium transition placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  />
                  <div className="absolute end-2.5 top-2.5 z-10">
                    <VoiceInputButton
                      fieldLabel={isAr ? "ملاحظات" : "Notes"}
                      currentValue={notes}
                      onTranscript={(text) => setNotes(text)}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Section 3: Status (Edit) or Opening Balance (Create) */}
            <div className="space-y-3 pt-1">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Wallet className="size-3.5 text-primary" />
                <span>
                  {editing
                    ? isAr
                      ? "حالة التفعيل"
                      : "Activation Status"
                    : isAr
                      ? "الرصيد الافتتاحي"
                      : "Opening Balance"}
                </span>
              </div>

              {editing ? (
                <div className="flex items-center justify-between rounded-2xl border border-border/70 bg-surface/60 p-3.5">
                  <div>
                    <p className="text-xs font-bold text-foreground">
                      {isAr ? "حالة تفعيل الشخص" : "Person Active Status"}
                    </p>
                    <p className="mt-0.5 text-[10px] text-muted-foreground">
                      {isAr
                        ? "الشخص النشط يظهر تلقائياً عند إصدار السندات الشخصية"
                        : "Active people appear automatically when creating vouchers"}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isActive}
                    onClick={() => setIsActive((prev) => !prev)}
                    className={cn(
                      "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none",
                      isActive ? "bg-primary" : "bg-muted",
                    )}
                  >
                    <span
                      className={cn(
                        "pointer-events-none inline-block size-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out",
                        isActive ? "ltr:translate-x-5 rtl:-translate-x-5" : "translate-x-0",
                      )}
                    />
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between rounded-2xl border border-border/70 bg-surface/60 p-3.5">
                    <div>
                      <p className="text-xs font-bold text-foreground">
                        {isAr ? "تسجيل رصيد افتتاحي" : "Record opening balance"}
                      </p>
                      <p className="mt-0.5 text-[10px] text-muted-foreground">
                        {isAr
                          ? "إذا كان هناك رصيد سابق قبل استخدام النظام"
                          : "If there is a prior balance before using the system"}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={openingEnabled}
                      onClick={() => setOpeningEnabled((prev) => !prev)}
                      className={cn(
                        "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none",
                        openingEnabled ? "bg-primary" : "bg-muted",
                      )}
                    >
                      <span
                        className={cn(
                          "pointer-events-none inline-block size-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out",
                          openingEnabled ? "ltr:translate-x-5 rtl:-translate-x-5" : "translate-x-0",
                        )}
                      />
                    </button>
                  </div>

                  {openingEnabled ? (
                    <div className="grid gap-3 rounded-2xl border border-primary/20 bg-primary/[0.04] p-3.5 sm:grid-cols-2">
                      <div className="sm:col-span-2">
                        <span className="mb-1.5 block text-xs font-medium text-foreground">
                          {isAr ? "اتجاه الرصيد" : "Balance direction"}
                        </span>
                        <div className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-background p-1">
                          {(["RECEIVABLE", "PAYABLE"] as const).map((side) => (
                            <button
                              key={side}
                              type="button"
                              aria-pressed={openingSide === side}
                              onClick={() => setOpeningSide(side)}
                              className={cn(
                                "h-9 rounded-lg text-xs font-bold transition cursor-pointer",
                                openingSide === side
                                  ? side === "RECEIVABLE"
                                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                    : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                  : "text-muted-foreground hover:bg-muted",
                              )}
                            >
                              {side === "RECEIVABLE"
                                ? isAr
                                  ? "لي عنده (مدين)"
                                  : "Owes me"
                                : isAr
                                  ? "له عندي (دائن)"
                                  : "I owe"}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <label className="mb-1.5 block text-xs font-medium text-foreground">
                          {isAr ? "المبلغ" : "Amount"}
                        </label>
                        <AmountInput
                          value={openingAmount}
                          onValueChange={setOpeningAmount}
                          currency={openingCurrency}
                          showInWords={false}
                          className="h-12 rounded-2xl"
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-xs font-medium text-foreground">
                          {isAr ? "العملة" : "Currency"}
                        </label>
                        <CurrencySelect
                          value={openingCurrency}
                          onChange={(code) => {
                            if (code) setOpeningCurrency(code);
                          }}
                          showRate={false}
                          label={isAr ? "العملة" : "Currency"}
                          className="w-full"
                          triggerClassName="h-12"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1.5 block text-xs font-medium text-foreground">
                          {isAr ? "تاريخ الرصيد الافتتاحي" : "Opening balance date"}
                        </label>
                        <PosDatePicker
                          value={openingDate}
                          onChange={setOpeningDate}
                          lang={isAr ? "ar" : "en"}
                          label={isAr ? "تاريخ الرصيد الافتتاحي" : "Opening balance date"}
                          compactMobile={false}
                          className="w-full"
                        />
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </div>

          {/* Footer — exact match to CustomerFormDialog */}
          <div className="mt-3 flex w-full items-center gap-2 border-t border-border/60 pt-4">
            <button
              data-form-nav
              type="submit"
              disabled={saving}
              className="flex h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-foreground text-xs font-bold text-background shadow-lg shadow-foreground/15 transition hover:opacity-95 active:scale-[0.98] disabled:opacity-50 sm:text-sm"
            >
              {saving ? (
                <Loader2 className="size-4 animate-spin text-primary" />
              ) : (
                <Check className="size-4 text-primary" />
              )}
              <span>
                {saving
                  ? isAr
                    ? "جاري الحفظ..."
                    : "Saving..."
                  : editing
                    ? isAr
                      ? "حفظ التعديلات"
                      : "Save Changes"
                    : isAr
                      ? "إضافة شخص"
                      : "Add Person"}
              </span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="flex h-12 cursor-pointer items-center justify-center gap-1.5 rounded-2xl bg-muted/80 px-5 text-xs font-bold text-muted-foreground transition hover:text-foreground active:scale-[0.98] sm:px-6 sm:text-sm"
            >
              <span>{isAr ? "إلغاء" : "Cancel"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
