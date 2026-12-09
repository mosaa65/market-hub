import React, { useState } from "react";
import {
  Building2,
  ShieldCheck,
  Check,
  Copy,
  Phone,
  Mail,
  MapPin,
  Hash,
  Sparkles,
  Printer,
  Receipt,
  FileText,
  BadgeCheck,
  Coins,
  Share2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { formatFormalDate } from "@/lib/format-preferences";

export interface CompanyProfileData {
  id?: number | string;
  name?: string | null;
  name_ar?: string | null;
  name_en?: string | null;
  legal_name?: string | null;
  tax_number?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  logo_url?: string | null;
  currency?: string | null;
  currency_symbol?: string | null;
  [key: string]: unknown;
}

interface CompanyShowcaseCardProps {
  data: CompanyProfileData;
  isAr?: boolean;
  className?: string;
  showPrintPreviewToggle?: boolean;
}

export function CompanyShowcaseCard({
  data,
  isAr = true,
  className = "",
  showPrintPreviewToggle = true,
}: CompanyShowcaseCardProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [activePreviewMode, setActivePreviewMode] = useState<"showcase" | "a4" | "thermal">(
    "showcase",
  );

  const displayNameAr = data.name_ar || data.name || (isAr ? "اسم المنشأة" : "Company Name");
  const displayNameEn = data.name_en || (isAr ? "Enterprise Store" : "Official Company");
  const legalName = data.legal_name || displayNameAr;
  const taxNumber = data.tax_number || "";
  const phone = data.phone || "";
  const email = data.email || "";
  const address = data.address || "";
  const logoUrl = data.logo_url || null;
  const currencySymbol =
    data.currency_symbol ||
    (data.currency === "YER" ? "ر.ي" : data.currency === "SAR" ? "ر.س" : "ر.ي");

  const copyToClipboard = (text: string, key: string, label: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    toast.success(isAr ? `تم نسخ ${label}` : `Copied ${label}`);
    setTimeout(() => {
      setCopiedKey(null);
    }, 2000);
  };

  // Monogram initials for fallback logo
  const initials =
    displayNameAr
      .split(" ")
      .slice(0, 2)
      .map((w) => w[0])
      .join("") || "V";

  return (
    <div
      className={`overflow-hidden rounded-3xl border border-border/80 bg-card shadow-sm transition-all ${className}`}
      dir={isAr ? "rtl" : "ltr"}
    >
      {/* Top Controls Bar if preview toggle is enabled */}
      {showPrintPreviewToggle && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/30 px-5 py-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
            <Sparkles className="size-3.5 text-primary" />
            <span>{isAr ? "طريقة عرض الهوية والترويسة" : "Brand Identity & Header Preview"}</span>
          </div>

          <div className="flex items-center gap-1 rounded-xl border border-border/70 bg-background/80 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setActivePreviewMode("showcase")}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                activePreviewMode === "showcase"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Building2 className="size-3.5" />
              <span>{isAr ? "البطاقة التنفيذية" : "Executive Showcase"}</span>
            </button>
            <button
              type="button"
              onClick={() => setActivePreviewMode("a4")}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                activePreviewMode === "a4"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <FileText className="size-3.5" />
              <span>{isAr ? "ترويسة A4/A5 الرسمية" : "Official A4 Header"}</span>
            </button>
            <button
              type="button"
              onClick={() => setActivePreviewMode("thermal")}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                activePreviewMode === "thermal"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Receipt className="size-3.5" />
              <span>{isAr ? "ترويسة إيصال الكاشير" : "POS Receipt Header"}</span>
            </button>
          </div>
        </div>
      )}

      {/* Mode 1: Executive Showcase Card */}
      {activePreviewMode === "showcase" && (
        <div>
          {/* Header Banner with Rich Gradient */}
          <div className="relative overflow-hidden bg-gradient-to-r from-primary/95 via-primary to-slate-900 p-6 text-primary-foreground">
            {/* Subtle background decorative shapes */}
            <div className="pointer-events-none absolute inset-0 opacity-10 [background:radial-gradient(circle_at_20%_20%,#fff_0,transparent_50%)]" />
            <div className="pointer-events-none absolute -bottom-10 -left-10 size-40 rounded-full bg-white/10 blur-2xl" />
            <div className="pointer-events-none absolute -top-10 -right-10 size-40 rounded-full bg-white/10 blur-2xl" />

            <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
              {/* Logo & Main Title */}
              <div className="flex items-center gap-4">
                <div className="relative grid size-20 shrink-0 place-items-center rounded-2xl border-2 border-white/30 bg-background/95 p-2 shadow-xl ring-4 ring-white/10">
                  {logoUrl ? (
                    <img
                      src={logoUrl}
                      alt={displayNameAr}
                      className="max-h-full max-w-full object-contain"
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                        const parent = e.currentTarget.parentElement;
                        if (parent) {
                          const fallback = parent.querySelector(".logo-fallback");
                          if (fallback) (fallback as HTMLElement).style.display = "grid";
                        }
                      }}
                    />
                  ) : null}
                  <div
                    className={`logo-fallback grid size-full place-items-center rounded-xl bg-gradient-to-br from-primary to-primary/80 font-bold text-primary-foreground text-xl shadow-inner ${
                      logoUrl ? "hidden" : "grid"
                    }`}
                  >
                    <span>{initials}</span>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-black tracking-tight sm:text-2xl text-white">
                      {displayNameAr}
                    </h2>
                    <Badge className="border-emerald-400/40 bg-emerald-500/20 text-emerald-200 gap-1 text-[11px] font-medium backdrop-blur-xs">
                      <ShieldCheck className="size-3 text-emerald-300" />
                      <span>{isAr ? "منشأة معتمدة" : "Verified Store"}</span>
                    </Badge>
                  </div>

                  <p className="text-sm font-medium text-white/80">{displayNameEn}</p>

                  {data.legal_name && (
                    <div className="flex items-center gap-1.5 text-xs text-white/70">
                      <BadgeCheck className="size-3.5 text-amber-300" />
                      <span>
                        {isAr ? "الاسم القانوني:" : "Legal Name:"} {data.legal_name}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Currency & Quick Action Pill */}
              <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-semibold backdrop-blur-xs text-white">
                  <Coins className="size-3.5 text-amber-300" />
                  <span>
                    {isAr ? "العملة المعتمدة:" : "Currency:"} {currencySymbol} (
                    {data.currency || "YER"})
                  </span>
                </div>
                {taxNumber && (
                  <button
                    type="button"
                    onClick={() =>
                      copyToClipboard(taxNumber, "tax", isAr ? "الرقم الضريبي" : "Tax ID")
                    }
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-mono font-bold backdrop-blur-xs text-white hover:bg-white/20 transition-colors"
                  >
                    <Hash className="size-3.5 text-blue-300" />
                    <span>
                      {isAr ? "ضريبي:" : "Tax ID:"} {taxNumber}
                    </span>
                    {copiedKey === "tax" ? (
                      <Check className="size-3 text-emerald-300" />
                    ) : (
                      <Copy className="size-3 text-white/60" />
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Details & Contacts Grid */}
          <div className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4 bg-card">
            {/* 1. Tax Number Box */}
            <div className="group relative flex flex-col justify-between rounded-2xl border border-border/80 bg-muted/20 p-3.5 transition-all hover:border-primary/50 hover:bg-primary/[0.02]">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-muted-foreground">
                  {isAr ? "الرقم الضريبي الرسمي" : "Tax Registration No."}
                </span>
                <span className="grid size-7 place-items-center rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400">
                  <Hash className="size-3.5" />
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <span className="font-mono text-sm font-bold text-foreground">
                  {taxNumber || (isAr ? "غير محدد" : "Not Set")}
                </span>
                {taxNumber && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7 rounded-lg text-muted-foreground hover:text-primary"
                    onClick={() =>
                      copyToClipboard(taxNumber, "tax_card", isAr ? "الرقم الضريبي" : "Tax ID")
                    }
                    title={isAr ? "نسخ الرقم الضريبي" : "Copy Tax ID"}
                  >
                    {copiedKey === "tax_card" ? (
                      <Check className="size-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </Button>
                )}
              </div>
            </div>

            {/* 2. Official Phone Box */}
            <div className="group relative flex flex-col justify-between rounded-2xl border border-border/80 bg-muted/20 p-3.5 transition-all hover:border-primary/50 hover:bg-primary/[0.02]">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-muted-foreground">
                  {isAr ? "هاتف التواصل المعتمد" : "Contact Phone"}
                </span>
                <span className="grid size-7 place-items-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <Phone className="size-3.5" />
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <a
                  href={phone ? `tel:${phone}` : undefined}
                  className="font-mono text-sm font-bold text-foreground hover:text-primary hover:underline"
                  dir="ltr"
                >
                  {phone || (isAr ? "غير محدد" : "Not Set")}
                </a>
                {phone && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7 rounded-lg text-muted-foreground hover:text-primary"
                    onClick={() =>
                      copyToClipboard(phone, "phone_card", isAr ? "رقم الهاتف" : "Phone number")
                    }
                    title={isAr ? "نسخ رقم الهاتف" : "Copy Phone"}
                  >
                    {copiedKey === "phone_card" ? (
                      <Check className="size-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </Button>
                )}
              </div>
            </div>

            {/* 3. Official Email Box */}
            <div className="group relative flex flex-col justify-between rounded-2xl border border-border/80 bg-muted/20 p-3.5 transition-all hover:border-primary/50 hover:bg-primary/[0.02]">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-muted-foreground">
                  {isAr ? "البريد الإلكتروني الرسمي" : "Official Email"}
                </span>
                <span className="grid size-7 place-items-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
                  <Mail className="size-3.5" />
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <a
                  href={email ? `mailto:${email}` : undefined}
                  className="font-mono text-xs font-bold text-foreground hover:text-primary hover:underline truncate max-w-[140px]"
                  title={email}
                >
                  {email || (isAr ? "غير محدد" : "Not Set")}
                </a>
                {email && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7 rounded-lg text-muted-foreground hover:text-primary"
                    onClick={() =>
                      copyToClipboard(email, "email_card", isAr ? "البريد الإلكتروني" : "Email")
                    }
                    title={isAr ? "نسخ البريد" : "Copy Email"}
                  >
                    {copiedKey === "email_card" ? (
                      <Check className="size-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </Button>
                )}
              </div>
            </div>

            {/* 4. Official Address Box */}
            <div className="group relative flex flex-col justify-between rounded-2xl border border-border/80 bg-muted/20 p-3.5 transition-all hover:border-primary/50 hover:bg-primary/[0.02]">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-muted-foreground">
                  {isAr ? "العنوان والمقر الرئيسي" : "Headquarters Address"}
                </span>
                <span className="grid size-7 place-items-center rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-400">
                  <MapPin className="size-3.5" />
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <span
                  className="text-xs font-medium text-foreground truncate max-w-[160px]"
                  title={address}
                >
                  {address || (isAr ? "غير محدد" : "Not Set")}
                </span>
                {address && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7 rounded-lg text-muted-foreground hover:text-primary"
                    onClick={() =>
                      copyToClipboard(address, "address_card", isAr ? "العنوان" : "Address")
                    }
                    title={isAr ? "نسخ العنوان" : "Copy Address"}
                  >
                    {copiedKey === "address_card" ? (
                      <Check className="size-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mode 2: Official A4 Document Header Preview */}
      {activePreviewMode === "a4" && (
        <div className="p-6 bg-slate-50 dark:bg-slate-950/40">
          <div className="mx-auto max-w-3xl rounded-2xl border-2 border-dashed border-border/90 bg-background p-6 shadow-sm">
            <div className="flex items-center justify-between border-b-2 border-primary/40 pb-4">
              {/* Right Side: Arabic Details */}
              <div className="space-y-1 text-right">
                <h3 className="text-lg font-black text-foreground">{displayNameAr}</h3>
                {data.legal_name && (
                  <p className="text-xs text-muted-foreground font-medium">{data.legal_name}</p>
                )}
                {taxNumber && (
                  <p className="font-mono text-xs text-foreground font-bold">
                    {isAr ? "الرقم الضريبي:" : "Tax No:"}{" "}
                    <span className="text-primary">{taxNumber}</span>
                  </p>
                )}
                {phone && (
                  <p className="font-mono text-xs text-muted-foreground" dir="ltr">
                    {phone}
                  </p>
                )}
              </div>

              {/* Center: Official Logo */}
              <div className="grid size-16 place-items-center rounded-xl border border-border p-1 bg-white shadow-xs">
                {logoUrl ? (
                  <img
                    src={logoUrl}
                    alt={displayNameAr}
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <Building2 className="size-8 text-primary" />
                )}
              </div>

              {/* Left Side: English Details */}
              <div className="space-y-1 text-left" dir="ltr">
                <h3 className="text-lg font-black text-foreground">{displayNameEn}</h3>
                {email && <p className="font-mono text-xs text-muted-foreground">{email}</p>}
                {address && (
                  <p className="text-xs text-muted-foreground max-w-[180px] truncate">{address}</p>
                )}
                <p className="text-xs text-muted-foreground font-semibold">Official ERP Document</p>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between text-[11px] text-muted-foreground">
              <span>
                {isAr
                  ? "معاينة الترويسة الموحدة على فواتير المبيعات وسندات القبض والصرف"
                  : "Universal Header for Sales, Purchases & Vouchers"}
              </span>
              <span className="font-mono">{formatFormalDate(new Date(), { isRtl: isAr })}</span>
            </div>
          </div>
        </div>
      )}

      {/* Mode 3: Thermal POS Receipt Header Preview */}
      {activePreviewMode === "thermal" && (
        <div className="p-6 bg-slate-50 dark:bg-slate-950/40">
          <div className="mx-auto max-w-[320px] rounded-xl border border-border/80 bg-background p-4 text-center shadow-sm font-mono text-xs space-y-2">
            <div className="grid size-12 mx-auto place-items-center rounded-lg border border-border p-1 bg-white">
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt={displayNameAr}
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <Building2 className="size-6 text-primary" />
              )}
            </div>
            <div className="font-black text-sm text-foreground">{displayNameAr}</div>
            <div className="text-[11px] text-muted-foreground">{displayNameEn}</div>
            {taxNumber && (
              <div className="text-[11px] font-bold text-foreground">
                {isAr ? "الرقم الضريبي:" : "Tax ID:"} {taxNumber}
              </div>
            )}
            {phone && <div className="text-[11px] text-muted-foreground">{phone}</div>}
            {address && <div className="text-[10px] text-muted-foreground">{address}</div>}
            <div className="border-b border-dashed border-border pt-1" />
            <div className="text-[10px] text-muted-foreground">*** إيصال مبيعات نقطة البيع ***</div>
          </div>
        </div>
      )}
    </div>
  );
}
