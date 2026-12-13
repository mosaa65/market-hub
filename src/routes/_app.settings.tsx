import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { toast } from "@/components/ui/sonner";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { getMillingMode } from "@/lib/milling-mode";
import { SettingsLayout } from "@/components/settings/settings-layout";
import { SettingsSaveBar } from "@/components/settings/settings-blocks";
import { supabase } from "@/integrations/supabase/client";
import { setCompanySettingsCache } from "@/lib/format";
import { cacheCompanyProfile } from "@/lib/printing";
import { useCommunicationSettings } from "@/lib/communication/settings-store";

interface SettingsSnapshot {
  form: Record<string, unknown>;
  enablePosServiceFee: boolean;
}

function cloneSnapshot(value: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

export const Route = createFileRoute("/_app/settings")({
  head: () => ({ meta: [{ title: "الإعدادات — فورتيكس ERP" }] }),
  /*
   * `?section=` selects which settings screen opens.
   *
   * Without this the route accepted the parameter and silently ignored it, so
   * every settings link in the sidebar (/settings?section=printing, …) landed on
   * the settings hub and the operator had to find the section again by hand.
   * Validating it here means a bad or unknown value degrades to the hub rather
   * than rendering nothing.
   */
  validateSearch: (search: Record<string, unknown>) => ({
    section: typeof search.section === "string" && search.section ? search.section : undefined,
  }),
  component: SettingsPage,
});

function SettingsPage() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const { section: sectionFromUrl } = Route.useSearch();
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const canEdit = hasRole("owner") || hasRole("manager");
  const { settings: communicationSettings, isLoading: communicationSettingsLoading } =
    useCommunicationSettings({ enabled: canEdit });
  const [form, setForm] = useState<any>({
    name: "",
    legal_name: "",
    tax_number: "",
    currency: "YER",
    currency_symbol: "ر.ي",
    tax_rate: 0,
    address: "",
    phone: "",
    email: "",
    invoice_prefix: "INV-",
    purchase_invoice_prefix: "PO-",
    receipt_prefix: "REC-",
    payment_voucher_prefix: "PV-",
    invoice_number_period: "year_month",
    invoice_number_digits: 4,
    logo_url: null,
    barcode_enabled: true,
  });
  const [hasLoadedSettings, setHasLoadedSettings] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "error">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<SettingsSnapshot | null>(null);

  const [enablePosServiceFee, setEnablePosServiceFee] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("pos_enable_service_fee");
      return saved !== null ? saved === "true" : false;
    }
    return false;
  });

  useEffect(() => {
    if (sectionFromUrl === "expense-categories" || sectionFromUrl === "expense-cost-centers") {
      void navigate({
        to: "/expenses/setup",
        search: {
          section: "categories",
        } as any,
        replace: true,
      });
    }
  }, [navigate, sectionFromUrl]);

  useEffect(() => {
    supabase
      .from("company_settings")
      .select("*")
      .order("id")
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        let nextForm: Record<string, unknown> = form;
        let nextServiceFee = enablePosServiceFee;
        if (data) {
          nextForm = data as Record<string, unknown>;
          const catalog = ((data as any).catalog_modules as any) || {};
          if (catalog.enablePosServiceFee !== undefined) {
            nextServiceFee = Boolean(catalog.enablePosServiceFee);
          } else if ((data as any).enable_pos_service_fee !== undefined) {
            nextServiceFee = Boolean((data as any).enable_pos_service_fee);
          }
          setCompanySettingsCache({
            currency: data.currency,
          });
        }
        setForm(nextForm);
        setEnablePosServiceFee(nextServiceFee);
        setSavedSnapshot({
          form: cloneSnapshot(nextForm),
          enablePosServiceFee: nextServiceFee,
        });
        setHasLoadedSettings(true);
      });
  }, []);

  const isDirty = useMemo(() => {
    if (!savedSnapshot) return false;
    return (
      JSON.stringify(form) !== JSON.stringify(savedSnapshot.form) ||
      enablePosServiceFee !== savedSnapshot.enablePosServiceFee
    );
  }, [enablePosServiceFee, form, savedSnapshot]);

  useEffect(() => {
    if (!isDirty) return;
    const preventAccidentalExit = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", preventAccidentalExit);
    return () => window.removeEventListener("beforeunload", preventAccidentalExit);
  }, [isDirty]);

  const resetChanges = () => {
    if (!savedSnapshot || saveState === "saving") return;
    setForm(cloneSnapshot(savedSnapshot.form));
    setEnablePosServiceFee(savedSnapshot.enablePosServiceFee);
    setSaveState("idle");
    setSaveError(null);
  };

  const failSave = (message: string) => {
    setSaveState("error");
    setSaveError(message);
    toast.error(message);
  };

  const saveChanges = async () => {
    if (!hasLoadedSettings || !canEdit || !isDirty) return;

    const taxRate = Number(form.tax_rate ?? 0);
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
      failSave(
        isAr ? "نسبة الضريبة يجب أن تكون بين 0 و100%." : "Tax rate must be between 0 and 100%.",
      );
      return;
    }
    const email = String(form.email ?? "").trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      failSave(isAr ? "البريد الإلكتروني غير صحيح." : "Please enter a valid email address.");
      return;
    }

    setSaveState("saving");
    setSaveError(null);
    const currentCatalog = (form.catalog_modules as Record<string, unknown>) || {};
    const payload = {
      ...form,
      id: form.id ?? 1,
      tax_rate: taxRate,
      catalog_modules: {
        ...currentCatalog,
        millingMode: getMillingMode(),
        enablePosServiceFee,
        ...(communicationSettingsLoading ? {} : { communications: communicationSettings }),
      },
    };

    try {
      const result = form.id
        ? await supabase
            .from("company_settings")
            .update(payload)
            .eq("id", payload.id)
            .select()
            .single()
        : await supabase.from("company_settings").insert(payload).select().single();
      if (result.error) {
        failSave(result.error.message || (isAr ? "تعذر الحفظ" : "Could not save"));
        return;
      }

      const persisted = (result.data ?? payload) as Record<string, unknown>;
      if (typeof window !== "undefined") {
        localStorage.setItem("pos_enable_service_fee", String(enablePosServiceFee));
      }
      cacheCompanyProfile(persisted);
      setCompanySettingsCache({ currency: String(persisted.currency ?? "YER") });
      setForm(persisted);
      setSavedSnapshot({
        form: cloneSnapshot(persisted),
        enablePosServiceFee,
      });
      setSaveState("idle");
      toast.success(isAr ? "تم حفظ الإعدادات" : "Settings saved");
    } catch (error) {
      failSave(
        error instanceof Error && error.message
          ? error.message
          : isAr
            ? "تعذر الحفظ. تحقق من الاتصال وحاول مجدداً."
            : "Could not save. Check your connection and try again.",
      );
    }
  };

  if (sectionFromUrl === "expense-categories" || sectionFromUrl === "expense-cost-centers") {
    return null;
  }

  return (
    <div className="h-full min-h-0">
      <SettingsLayout
        form={form}
        setForm={setForm}
        enablePosServiceFee={enablePosServiceFee}
        setEnablePosServiceFee={setEnablePosServiceFee}
        canEdit={canEdit}
        lang={lang}
        initialSectionId={sectionFromUrl}
        footer={
          canEdit && hasLoadedSettings ? (
            <SettingsSaveBar
              lang={lang}
              dirty={isDirty}
              saving={saveState === "saving"}
              error={saveState === "error" ? saveError : null}
              onSave={saveChanges}
              onDiscard={resetChanges}
            />
          ) : null
        }
      />
    </div>
  );
}
