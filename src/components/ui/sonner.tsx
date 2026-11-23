/* eslint-disable react-refresh/only-export-components */
import React, { useEffect, useState } from "react";
import { Toaster as Sonner, toast as sonnerToast } from "sonner";
import { CheckCircle2, AlertTriangle, AlertOctagon, Info, Loader2 } from "lucide-react";
import {
  playToastSound,
  getStoredToastPosition,
  DEFAULT_TOAST_POSITION,
  type ToastPositionType,
} from "@/lib/toast-sound";
import { useTheme } from "@/lib/theme";

// =========================================================================
// التحقق الذكي: هل الرسالة قاعدة عمل / تحقق تشغيلي وليست خطأ فادحاً غير متوقع؟
// كاختيار عميل، تحديد طريقة دفع، كمية غير متوفرة، حقول مطلوبة
// =========================================================================
function isBusinessRuleNotice(msg: unknown): boolean {
  if (typeof msg !== "string") return false;
  const text = msg.toLowerCase();

  // أخطاء فنية واستثناءات غير متوقعة يجب أن تبقى حمراء
  const technicalErrors = [
    "database",
    "server error",
    "500",
    "crash",
    "network error",
    "failed to fetch",
    "تعذر الاتصال",
    "خطأ غير متوقع",
    "خطأ برمجي",
    "استثناء",
    "internal error",
  ];

  if (technicalErrors.some((kw) => text.includes(kw))) {
    return false;
  }

  // كلمات قواعد العمل والتحقق والملاحظات الإجرائية
  const ruleKeywords = [
    "يرجى",
    "الرجاء",
    "رجاء",
    "فضلاً",
    "فضلا",
    "يجب",
    "تأكد",
    "مطلوب",
    "تحديد",
    "اختر",
    "اختيار",
    "غير كاف",
    "غير متوفر",
    "لا يمكن",
    "لا يوجد",
    "أدخل",
    "ادخل",
    "أضف",
    "اضف",
    "تنبيه",
    "تحذير",
    "قواعد",
    "الحد الأدنى",
    "الحد الاقصى",
    "فارغ",
    "عميل",
    "طريقة الدفع",
    "الآجل",
    "الرصيد",
    "please",
    "required",
    "must",
    "cannot",
    "choose",
    "select",
    "insufficient",
    "missing",
  ];

  return ruleKeywords.some((kw) => text.includes(kw));
}

// =========================================================================
// اعتراض وتطوير دوال الإشعارات الموحدة للنظام بأكمله
// =========================================================================
const originalSuccess = sonnerToast.success;
const originalError = sonnerToast.error;
const originalWarning = sonnerToast.warning;
const originalInfo = sonnerToast.info;

// نفس الرسالة النصية من نفس النوع لا تتكرر في المكدس: تُحدَّث البطاقة القائمة بدلاً من
// إضافة بطاقة جديدة، فلا يمتلئ المكدس بنسخ متطابقة عند الضغط المتكرر على زر.
type ToastData = Parameters<typeof sonnerToast.success>[1];
function withDedupe(kind: string, message: unknown, data: ToastData): ToastData {
  if (data?.id !== undefined || typeof message !== "string") return data;
  return { ...data, id: `vortex:${kind}:${message}` };
}

// ضمان عدم التكرار إذا تم إعادة تحميل المكون
const INTERCEPTED_FLAG = "__vortex_toast_enhanced__";

if (!(sonnerToast as unknown as Record<string, boolean>)[INTERCEPTED_FLAG]) {
  (sonnerToast as unknown as Record<string, boolean>)[INTERCEPTED_FLAG] = true;

  sonnerToast.success = (message, data) => {
    try {
      playToastSound("success");
    } catch {
      /* ignore */
    }
    return originalSuccess(message, {
      duration: data?.duration ?? 3800,
      ...withDedupe("success", message, data),
    });
  };

  sonnerToast.error = (message, data) => {
    // إذا كانت الرسالة قاعدة عمل أو ملاحظة تمنع العملية (كالتحقق واختيار العميل)
    // نوجهها تلقائياً إلى تحذير برتقالي أنيق مع صوت التنبيه الهادئ
    if (isBusinessRuleNotice(message)) {
      try {
        playToastSound("warning");
      } catch {
        /* ignore */
      }
      return originalWarning(message, {
        duration: data?.duration ?? 4500,
        ...withDedupe("warning", message, data),
      });
    }

    try {
      playToastSound("error");
    } catch {
      /* ignore */
    }
    return originalError(message, {
      // إعطاء مدة أطول لرسائل الخطأ التقني غير المتوقع
      duration: data?.duration ?? 5500,
      ...withDedupe("error", message, data),
    });
  };

  sonnerToast.warning = (message, data) => {
    try {
      playToastSound("warning");
    } catch {
      /* ignore */
    }
    return originalWarning(message, {
      duration: data?.duration ?? 4500,
      ...withDedupe("warning", message, data),
    });
  };

  sonnerToast.info = (message, data) => {
    try {
      playToastSound("info");
    } catch {
      /* ignore */
    }
    return originalInfo(message, {
      duration: data?.duration ?? 4000,
      ...withDedupe("info", message, data),
    });
  };
}

type ToasterProps = React.ComponentProps<typeof Sonner>;

/** نفس نقطة الكسر التي يعتمدها Sonner لتخطيط الجوال (≤ 600px). */
const MOBILE_QUERY = "(max-width: 600px)";

/**
 * عدد البطاقات المحتفظ بها في المكدس. Sonner يخفي ما زاد عن هذا العدد ويُكمل عدّاده
 * في الخلفية فيختفي دون أن يُرى — لذلك نرفعه إلى 6. في الوضع المطوي تظهر 3 طبقات
 * فقط (عبر CSS) وعند التمرير/اللمس يتوسع المكدس ليعرض الجميع.
 */
const MAX_STACKED_TOASTS = 6;

/**
 * مكون الإشعارات الموحد لنظام Vortex ERP
 * مكدس حقيقي (طبقات متراكبة) يتوسع عند التمرير أو اللمس، أعلى اليمين افتراضياً،
 * ومتمركز بعرض الشاشة على الجوال.
 */
const Toaster = ({ ...props }: ToasterProps) => {
  const { theme } = useTheme();
  // القيم المخزنة تُقرأ بعد التحميل فقط لتفادي اختلاف الـ SSR عن المتصفح
  const [position, setPosition] = useState<ToastPositionType>(DEFAULT_TOAST_POSITION);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    setPosition(getStoredToastPosition());
    const handlePosChange = (e: Event) => {
      const customEvent = e as CustomEvent<{ position: ToastPositionType }>;
      if (customEvent.detail?.position) {
        setPosition(customEvent.detail.position);
      }
    };
    window.addEventListener("vortex-toast-position-change", handlePosChange);
    return () => window.removeEventListener("vortex-toast-position-change", handlePosChange);
  }, []);

  useEffect(() => {
    const media = window.matchMedia(MOBILE_QUERY);
    const update = () => setIsMobile(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  // على الجوال: أعلى الوسط دائماً (أو أسفل الوسط إذا اختار المستخدم موضعاً سفلياً)
  const effectivePosition: ToastPositionType = isMobile
    ? position.startsWith("bottom")
      ? "bottom-center"
      : "top-center"
    : position;

  return (
    <Sonner
      className="vortex-toaster-container"
      theme={theme === "dark" ? "dark" : "light"}
      position={effectivePosition}
      /* مكدس مطوي افتراضياً — يتوسع عند التمرير أو اللمس ثم يعود */
      expand={false}
      richColors={false}
      /* بدون زر X — الإغلاق بالسحب أو تلقائياً */
      closeButton={false}
      visibleToasts={MAX_STACKED_TOASTS}
      gap={12}
      offset={{ top: 20, right: 20, bottom: 20, left: 20 }}
      mobileOffset={{
        top: "calc(env(safe-area-inset-top, 0px) + 10px)",
        bottom: "calc(env(safe-area-inset-bottom, 0px) + 10px)",
        left: 12,
        right: 12,
      }}
      style={{ "--width": "380px" } as React.CSSProperties}
      icons={{
        success: (
          <div className="vortex-toast-icon-badge vortex-toast-icon-success">
            <CheckCircle2 className="size-4 shrink-0" strokeWidth={2.4} />
          </div>
        ),
        error: (
          <div className="vortex-toast-icon-badge vortex-toast-icon-error">
            <AlertOctagon className="size-4 shrink-0" strokeWidth={2.4} />
          </div>
        ),
        warning: (
          <div className="vortex-toast-icon-badge vortex-toast-icon-warning">
            <AlertTriangle className="size-4 shrink-0" strokeWidth={2.4} />
          </div>
        ),
        info: (
          <div className="vortex-toast-icon-badge vortex-toast-icon-info">
            <Info className="size-4 shrink-0" strokeWidth={2.4} />
          </div>
        ),
        loading: (
          <div className="vortex-toast-icon-badge vortex-toast-icon-loading">
            <Loader2 className="size-4 shrink-0 animate-spin" strokeWidth={2.4} />
          </div>
        ),
      }}
      toastOptions={{
        classNames: {
          toast: "vortex-toast-card",
          title: "vortex-toast-title",
          description: "vortex-toast-desc",
          actionButton: "vortex-toast-action-btn",
          cancelButton: "vortex-toast-cancel-btn",
          closeButton: "vortex-toast-close-btn",
          success: "vortex-toast-theme-success",
          error: "vortex-toast-theme-error",
          warning: "vortex-toast-theme-warning",
          info: "vortex-toast-theme-info",
          loading: "vortex-toast-theme-loading",
        },
      }}
      {...props}
    />
  );
};

export { Toaster, sonnerToast as toast };
export * from "@/lib/toast-sound";
