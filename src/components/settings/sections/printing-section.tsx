import { PrintSettingsCard } from "@/components/print-settings-card";
import { useAuth } from "@/lib/auth";

interface PrintingSectionProps {
  canEdit: boolean;
  lang?: string;
}

export function PrintingSection({ canEdit, lang = "ar" }: PrintingSectionProps) {
  const { hasRole, isPlatformSuperadmin } = useAuth();
  const canEditPrinting = canEdit || hasRole("owner") || hasRole("manager") || isPlatformSuperadmin;

  return <PrintSettingsCard canEdit={canEditPrinting} lang={lang} />;
}
