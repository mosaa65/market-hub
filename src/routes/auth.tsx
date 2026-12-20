import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import { ArrowLeft, ArrowRight, Eye, EyeOff, Languages, Moon, Sun } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import { toast } from "@/components/ui/sonner";
import { useToastMessage } from "@/hooks/use-toast-message";
import { Button } from "@/components/ui/button";
import { CountrySelector } from "@/components/country-selector";
import { DEFAULT_COUNTRY, Country } from "@/lib/country-data";
import { formatPhoneE164, phoneToAuthEmail } from "@/lib/phone-utils";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "تسجيل الدخول — فورتيكس ERP" },
      {
        name: "description",
        content: "سجّل الدخول إلى نظام فورتيكس لإدارة المبيعات والمخزون والحسابات.",
      },
      { property: "og:title", content: "تسجيل الدخول — فورتيكس ERP" },
      {
        property: "og:description",
        content: "سجّل الدخول إلى نظام فورتيكس لإدارة المبيعات والمخزون والحسابات.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

type AuthMode = "phone" | "email";
type AuthError = { field?: "id" | "password"; message: string } | null;
const AUTH_MODE_KEY = "vortex_auth_mode";

function resolveCandidates(input: string, countryCode: string): string[] {
  const trimmed = input.trim();
  if (trimmed.includes("@")) {
    return [trimmed.toLowerCase()];
  }
  const digits = trimmed.replace(/\D/g, "");
  const candidates: string[] = [];
  const push = (value: string) => {
    const email = phoneToAuthEmail(value);
    if (!candidates.includes(email)) candidates.push(email);
  };

  // الرقم القادم بصيغة دولية كاملة يبدأ ببادئة الدولة (967…) — لا نلصق البادئة
  // مرة ثانية، وهذا حال من كُتب له الحساب مرقّماً بالصيغة الدولية.
  const dialDigits = countryCode.replace(/\D/g, "");
  if (digits.startsWith(dialDigits) && digits.length > dialDigits.length) {
    push(digits);
    push(digits.slice(dialDigits.length));
    push(`0${digits.slice(dialDigits.length)}`);
    return candidates;
  }

  // 1) الصيغة الدولية المعيارية (الأساس المسجل في النظام): +967771234567 → 967771234567
  // نضعها أولاً لتنجح فوراً بأول محاولة بدلاً من انتظار محاولات تفشل وتسبب بطء تسجيل الدخول
  const canonical = formatPhoneE164(digits, countryCode).replace(/\D/g, "");
  push(canonical);

  // 2) الرقم بدون أصفار بادئة كاحتياط في حال سجل بحساب محلي قديم
  const stripped = digits.replace(/^0+/, "");
  push(stripped || digits);

  // 3) الرقم الخام كما أُدخل (احتياط أخير)
  push(digits);

  return candidates;
}

/**
 * صيغ رقم الهاتف التي قد يكون الحساب مخزَّنًا بها، مرتّبةً بالأرجح.
 *
 * تُغذّي signInWithPassword({ phone })، وGoTrue يقارنها بعمود
 * auth.users.phone الذي نخزّنه **بلا علامة +** (مثل 967772217218). لذلك
 * الصيغة الأولى بلا +، وتُجرَّب بقيّة الصيغ احتياطًا لأن المستخدم قد يكتب
 * الرقم بإحدى صوره المتعارفة.
 */
function resolvePhoneCandidates(input: string, countryCode: string): string[] {
  const digits = input.replace(/\D/g, "");
  const out: string[] = [];
  const push = (value: string) => {
    const normalized = value.replace(/^\+/, "");
    if (normalized && !out.includes(normalized)) out.push(normalized);
  };

  const dialDigits = countryCode.replace(/\D/g, "");

  // الرقم مكتوب بصيغة دولية كاملة: 967772217218
  if (digits.startsWith(dialDigits) && digits.length > dialDigits.length) {
    push(digits);
    return out;
  }

  // الرقم محلي: 0772217218 أو 772217218 → نضيف بادئة الدولة
  push(`${dialDigits}${digits.replace(/^0+/, "")}`);
  push(digits);
  return out;
}

const phoneSchema = (isRtl: boolean) =>
  z.object({
    phone: z
      .string()
      .trim()
      .min(1, {
        message: isRtl ? "يرجى إدخال رقم الهاتف" : "Please enter phone number",
      })
      .max(32, {
        message: isRtl ? "رقم الهاتف طويل جداً" : "Phone number is too long",
      }),
    password: z
      .string()
      .min(6, {
        message: isRtl
          ? "كلمة المرور يجب أن تكون 6 أحرف على الأقل"
          : "Password must be at least 6 characters",
      })
      .max(72, {
        message: isRtl ? "كلمة المرور لا تزيد عن 72 حرفاً" : "Password too long",
      }),
  });

const emailSchema = (t: (key: string) => string, isRtl: boolean) =>
  z.object({
    email: z
      .string()
      .trim()
      .min(1, {
        message: isRtl ? "يرجى إدخال البريد الإلكتروني" : "Please enter your email",
      })
      .email({
        message: isRtl ? "يرجى إدخال بريد إلكتروني صحيح" : "Please enter a valid email address",
      })
      .max(255, { message: t("auth.email_too_long") }),
    password: z
      .string()
      .min(6, { message: t("auth.password_short") })
      .max(72, { message: t("auth.password_too_long") }),
  });

function AuthPage() {
  const { t, dir, lang, setLang } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const { session } = useAuth();
  const navigate = useNavigate();
  const isRtl = dir === "rtl";
  const tr = (ar: string, en: string) => (isRtl ? ar : en);

  const [authMode, setAuthMode] = useState<AuthMode>("phone");
  const [country, setCountry] = useState<Country>(DEFAULT_COUNTRY);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [emailAddress, setEmailAddress] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<AuthError>(null);
  // رسائل الدخول (بيانات خاطئة، شبكة، تحقق) تمر عبر محرك الإشعارات الموحد،
  // ويبقى إبراز الحقل الخاطئ باللون الأحمر في النموذج نفسه.
  useToastMessage(error?.message, "error", { id: "auth-error" });
  const idInputRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  // الانتقال للوحة التحكم يتم فقط بعد أن تصل الجلسة إلى سياق المصادقة.
  // كان الانتقال يتم فور نجاح الطلب، فيصل المستخدم للوحة قبل أن يعرف
  // التطبيق بالجلسة فيُعاد إلى هذه الصفحة، ويضطر للضغط على «دخول» مرة ثانية.
  const [awaitingSession, setAwaitingSession] = useState(false);
  useEffect(() => {
    if (session) navigate({ to: "/dashboard", replace: true });
  }, [session, navigate]);
  // احتياط: إن لم تصل الجلسة خلال 10 ثوانٍ نعيد الزر لحالته.
  useEffect(() => {
    if (!awaitingSession) return;
    const id = window.setTimeout(() => setAwaitingSession(false), 10_000);
    return () => window.clearTimeout(id);
  }, [awaitingSession]);

  // تذكّر آخر طريقة دخول استخدمها المستخدم (تُقرأ بعد التركيب لتفادي اختلاف SSR)
  useEffect(() => {
    try {
      const saved = localStorage.getItem(AUTH_MODE_KEY);
      if (saved === "phone" || saved === "email") setAuthMode(saved);
    } catch {
      // التخزين غير متاح — نبقى على الافتراضي
    }
  }, []);

  /**
   * حقل الهاتف يقبل الأرقام فقط (مع + في البداية). وإن ملأ المتصفح أو الحافظة
   * بريداً إلكترونياً فيه (الحساب المحفوظ بالبريد)، ننقله لوضع البريد بدل أن
   * يظهر في حقل الرقم.
   */
  function handlePhoneInput(raw: string) {
    if (error) setError(null);
    if (raw.includes("@")) {
      setPhoneNumber("");
      setEmailAddress(raw.trim());
      switchMode("email");
      return;
    }
    const toWestern = raw
      .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
    const plus = toWestern.trimStart().startsWith("+") ? "+" : "";
    setPhoneNumber(plus + toWestern.replace(/\D/g, ""));
  }

  function switchMode(mode: AuthMode) {
    if (mode === authMode) return;
    setAuthMode(mode);
    setError(null);
    try {
      localStorage.setItem(AUTH_MODE_KEY, mode);
    } catch {
      // تجاهل
    }
    requestAnimationFrame(() => idInputRef.current?.focus({ preventScroll: true }));
  }

  function getErrorMessage(err: unknown): string {
    console.error("[Auth] Login error:", err);
    let rawMsg = "";
    if (err instanceof Error) {
      rawMsg = err.message;
    } else if (typeof err === "object" && err !== null) {
      const e = err as { message?: string; msg?: string; error_description?: string };
      rawMsg = e.message ?? e.msg ?? e.error_description ?? JSON.stringify(err);
    } else {
      rawMsg = String(err);
    }

    const message = rawMsg.toLowerCase();
    if (message.includes("invalid login credentials") || message.includes("invalid_credentials")) {
      return authMode === "phone"
        ? tr("رقم الهاتف أو كلمة المرور غير صحيحة.", "Incorrect phone number or password.")
        : tr("البريد الإلكتروني أو كلمة المرور غير صحيحة.", "Incorrect email or password.");
    }
    if (message.includes("email not confirmed")) {
      return tr("الحساب بحاجة لتأكيد. يرجى مراجعة الإدارة.", "Account not confirmed yet.");
    }
    if (message.includes("network") || message.includes("fetch")) {
      return t("auth.network_error");
    }
    if (message === "no-session") {
      return tr("تعذّر تسجيل الدخول. حاول مرة أخرى.", "Couldn't sign in. Please try again.");
    }
    return (
      rawMsg || tr("تعذّر تسجيل الدخول. حاول مرة أخرى.", "Couldn't sign in. Please try again.")
    );
  }

  function onSuccess() {
    toast.success(t("auth.signin_success"));
    setAwaitingSession(true);
  }

  function failValidation(path: PropertyKey | undefined, message: string) {
    const field = path === "password" ? "password" : "id";
    setError({ field, message });
    (field === "password" ? passwordRef : idInputRef).current?.focus();
  }

  async function signInWithPhone() {
    const parsed = phoneSchema(isRtl).safeParse({ phone: phoneNumber, password });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      failValidation(issue?.path[0], issue?.message ?? "");
      return;
    }

    const trimmed = phoneNumber.trim();
    // نجرّب كل الصيغ المحتملة بالتوازي: أول نجاح يفوز، وزمن الدخول = زمن محاولة واحدة.
    const attempt = async (params: { email?: string; phone?: string }) => {
      const { data, error: authError } = await supabase.auth.signInWithPassword({
        ...params,
        password,
      } as Parameters<typeof supabase.auth.signInWithPassword>[0]);
      if (!authError && data?.session) return data;
      throw authError ?? new Error("no-session");
    };

    const results = await Promise.allSettled([
      ...resolvePhoneCandidates(trimmed, country.dialCode).map((phone) => attempt({ phone })),
      // احتياط: التوافق مع الحسابات القديمة المسجلة بالبريد الوهمي @vortex.local
      ...resolveCandidates(trimmed, country.dialCode).map((email) => attempt({ email })),
    ]);

    if (results.some((r) => r.status === "fulfilled" && r.value?.session)) {
      onSuccess();
      return;
    }
    const firstError = results.find((r) => r.status === "rejected") as
      PromiseRejectedResult | undefined;
    throw firstError?.reason ?? new Error("no-session");
  }

  async function signInWithEmail() {
    const parsed = emailSchema(t, isRtl).safeParse({ email: emailAddress, password });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      failValidation(issue?.path[0], issue?.message ?? "");
      return;
    }

    const { data, error: authError } = await supabase.auth.signInWithPassword({
      email: emailAddress.trim().toLowerCase(),
      password,
    });
    if (!authError && data?.session) {
      onSuccess();
      return;
    }
    throw authError ?? new Error("no-session");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setLoading(true);
    try {
      await (authMode === "phone" ? signInWithPhone() : signInWithEmail());
    } catch (err: unknown) {
      setError({ message: getErrorMessage(err) });
    } finally {
      setLoading(false);
    }
  }
  const busy = loading || awaitingSession;

  const ArrowIcon = isRtl ? ArrowLeft : ArrowRight;
  const idInvalid = error?.field === "id";
  const passwordInvalid = error?.field === "password";

  return (
    <div
      className="auth-screen relative flex min-h-dvh flex-col bg-background text-foreground"
      dir={dir}
    >
      <div
        className="auth-backdrop pointer-events-none absolute inset-0 overflow-hidden"
        aria-hidden
      />

      {/* أدوات صغيرة: اللغة والمظهر */}
      <div className="relative z-10 flex justify-end gap-1.5 p-3 sm:p-5">
        <IconAction
          label={lang === "ar" ? "English" : "العربية"}
          onClick={() => setLang(lang === "ar" ? "en" : "ar")}
        >
          <Languages className="size-4" aria-hidden />
          <span className="text-xs font-semibold">{lang === "ar" ? "EN" : "ع"}</span>
        </IconAction>
        <IconAction
          label={
            theme === "dark" ? tr("الوضع الفاتح", "Light mode") : tr("الوضع الداكن", "Dark mode")
          }
          onClick={toggleTheme}
        >
          {theme === "dark" ? (
            <Sun className="size-4" aria-hidden />
          ) : (
            <Moon className="size-4" aria-hidden />
          )}
        </IconAction>
      </div>

      <main className="relative z-10 flex flex-1 items-start justify-center px-4 pb-10 pt-2 sm:items-center sm:px-6 sm:pb-16">
        <div className="auth-enter w-full max-w-[25rem]">
          <div className="auth-card rounded-[1.75rem] border border-border/70 bg-card px-5 py-7 sm:px-8 sm:py-9">
            <header className="flex flex-col items-center text-center">
              <img
                src="/vortex-erp-mark.png"
                alt={t("app.name")}
                width={56}
                height={56}
                className="size-14 object-contain"
              />
              <h1 className="mt-5 text-[1.375rem] font-extrabold tracking-tight text-foreground">
                {tr("تسجيل الدخول", "Sign in")}
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {tr("مرحباً بعودتك إلى فورتيكس", "Welcome back to Vortex")}
              </p>
            </header>

            <SegmentedControl
              value={authMode}
              onChange={switchMode}
              disabled={busy}
              options={[
                { value: "phone", label: tr("الهاتف", "Phone") },
                { value: "email", label: tr("البريد", "Email") },
              ]}
              label={tr("طريقة الدخول", "Sign-in method")}
            />

            <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
              {authMode === "phone" ? (
                <Field label={tr("رقم الهاتف", "Phone number")} htmlFor="login-phone">
                  <div
                    dir="ltr"
                    className={cn(
                      "auth-input-group flex h-12 items-stretch",
                      idInvalid && "is-invalid",
                    )}
                  >
                    <CountrySelector
                      value={country}
                      onChange={(c) => {
                        setCountry(c);
                        idInputRef.current?.focus();
                      }}
                      disabled={busy}
                      variant="inline"
                    />
                    <span className="my-3 w-px bg-border" aria-hidden />
                    <input
                      ref={idInputRef}
                      id="login-phone"
                      value={phoneNumber}
                      onChange={(e) => handlePhoneInput(e.target.value)}
                      onPaste={(e) => {
                        const text = e.clipboardData.getData("text");
                        if (text.includes("@")) {
                          e.preventDefault();
                          handlePhoneInput(text);
                        }
                      }}
                      type="tel"
                      name="phone"
                      inputMode="tel"
                      autoComplete="tel-national"
                      pattern="[0-9+]*"
                      spellCheck={false}
                      disabled={busy}
                      aria-invalid={idInvalid || undefined}
                      className="min-w-0 flex-1 bg-transparent px-3 text-[15px] tracking-wide text-foreground outline-none placeholder:text-muted-foreground/70 disabled:cursor-not-allowed"
                      placeholder={country.placeholder}
                      maxLength={32}
                    />
                  </div>
                </Field>
              ) : (
                <Field label={tr("البريد الإلكتروني", "Email")} htmlFor="login-email">
                  <div className={cn("auth-input-group flex h-12", idInvalid && "is-invalid")}>
                    <input
                      ref={idInputRef}
                      id="login-email"
                      value={emailAddress}
                      onChange={(e) => {
                        setEmailAddress(e.target.value);
                        if (error) setError(null);
                      }}
                      type="email"
                      inputMode="email"
                      autoComplete="username email"
                      autoCapitalize="none"
                      spellCheck={false}
                      disabled={busy}
                      dir="ltr"
                      aria-invalid={idInvalid || undefined}
                      className="min-w-0 flex-1 bg-transparent px-4 text-[15px] text-foreground outline-none placeholder:text-muted-foreground/70 disabled:cursor-not-allowed"
                      placeholder="name@company.com"
                      maxLength={254}
                    />
                  </div>
                </Field>
              )}

              <PasswordField
                inputRef={passwordRef}
                value={password}
                onChange={(v) => {
                  setPassword(v);
                  if (error) setError(null);
                }}
                disabled={busy}
                invalid={passwordInvalid}
                label={t("common.password")}
                showLabel={tr("إظهار كلمة المرور", "Show password")}
                hideLabel={tr("إخفاء كلمة المرور", "Hide password")}
                capsLabel={tr("زر الأحرف الكبيرة (Caps Lock) مفعّل", "Caps Lock is on")}
              />

              <Button
                type="submit"
                size="lg"
                loading={busy}
                className="group h-12 w-full rounded-xl text-[15px] font-bold"
              >
                {busy ? (
                  tr("جارٍ الدخول…", "Signing in…")
                ) : (
                  <>
                    {tr("دخول", "Sign in")}
                    <ArrowIcon
                      className="size-4 transition-transform duration-200 group-hover:translate-x-0.5 rtl:group-hover:-translate-x-0.5 motion-reduce:transition-none"
                      aria-hidden
                    />
                  </>
                )}
              </Button>
            </form>
          </div>

          <p className="mt-5 text-center text-xs text-muted-foreground">
            {tr("الحسابات تُنشأ من قبل مسؤول النظام", "Accounts are issued by your administrator")}
          </p>
        </div>
      </main>
    </div>
  );
}

function IconAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="inline-flex h-9 min-w-9 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border/70 bg-card/70 px-2.5 text-muted-foreground backdrop-blur transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </button>
  );
}

function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  label,
  disabled,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  label: string;
  disabled?: boolean;
}) {
  const activeIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  return (
    <div
      role="tablist"
      aria-label={label}
      className="auth-segmented relative mt-7 grid h-11 rounded-xl bg-surface-2 p-1"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      <span
        aria-hidden
        className="auth-segmented-thumb absolute inset-y-1 start-1 rounded-[0.6rem] bg-card"
        style={{
          width: `calc((100% - 0.5rem) / ${options.length})`,
          ["--seg-index" as string]: activeIndex,
        }}
      />
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              "relative z-[1] cursor-pointer rounded-[0.6rem] text-sm font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed",
              active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function Field({
  label,
  htmlFor,
  children,
  trailing,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={htmlFor} className="text-[13px] font-semibold text-foreground/90">
          {label}
        </label>
        {trailing}
      </div>
      {children}
    </div>
  );
}

function PasswordField({
  inputRef,
  value,
  onChange,
  disabled,
  invalid,
  label,
  showLabel,
  hideLabel,
  capsLabel,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  label: string;
  showLabel: string;
  hideLabel: string;
  capsLabel: string;
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const [capsOn, setCapsOn] = useState(false);
  const checkCaps = (e: React.KeyboardEvent<HTMLInputElement>) =>
    setCapsOn(e.getModifierState?.("CapsLock") ?? false);

  return (
    <Field
      label={label}
      htmlFor={id}
      trailing={
        capsOn ? <span className="text-[11px] font-medium text-warning">{capsLabel}</span> : null
      }
    >
      <div className={cn("auth-input-group flex h-12 items-center", invalid && "is-invalid")}>
        <input
          ref={inputRef}
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyUp={checkCaps}
          onKeyDown={checkCaps}
          onBlur={() => setCapsOn(false)}
          type={visible ? "text" : "password"}
          autoComplete="current-password"
          autoCapitalize="none"
          spellCheck={false}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          className="auth-password min-w-0 flex-1 bg-transparent ps-4 text-[15px] text-foreground outline-none placeholder:text-muted-foreground/70 disabled:cursor-not-allowed"
          placeholder="••••••••"
        />
        <button
          type="button"
          onClick={() => {
            setVisible((v) => !v);
            inputRef.current?.focus({ preventScroll: true });
          }}
          onMouseDown={(e) => e.preventDefault()}
          className="me-1.5 grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
          aria-label={visible ? hideLabel : showLabel}
          aria-pressed={visible}
          disabled={disabled}
        >
          {visible ? (
            <EyeOff className="size-[18px]" aria-hidden />
          ) : (
            <Eye className="size-[18px]" aria-hidden />
          )}
        </button>
      </div>
    </Field>
  );
}
