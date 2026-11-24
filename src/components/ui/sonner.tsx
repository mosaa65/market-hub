/* eslint-disable react-refresh/only-export-components */
import React, { useEffect, useState } from "react";
import { Toaster as Sonner, toast as sonnerToast, useSonner } from "sonner";
import { CheckCircle2, AlertTriangle, AlertOctagon, Info, Loader2, X } from "lucide-react";
import {
  playToastSound,
  getStoredToastPosition,
  DEFAULT_TOAST_POSITION,
  computeStackedDuration,
  getToastSwipeDirections,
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

type ToastData = Parameters<typeof sonnerToast.success>[1];
type ToastEmitter = typeof originalSuccess;

function getActiveToastsCount(): number {
  try {
    return sonnerToast.getToasts().length;
  } catch {
    return 0;
  }
}

/**
 * يمنع تكرار نفس الإشعار في المكدس، وإذا كان الإشعار نفسه مدفوناً في الخلف
 * يرفعه إلى المقدمة فوراً ليشعر المستخدم بالاستجابة بدل تحديثه بصمت.
 */
function emitWithDedupeAndBump(
  emitter: ToastEmitter,
  kind: string,
  baseDuration: number,
  message: Parameters<ToastEmitter>[0],
  data: ToastData,
) {
  const dedupeId =
    data?.id !== undefined
      ? data.id
      : typeof message === "string"
        ? `vortex:${kind}:${message}`
        : undefined;

  const active = (() => {
    try {
      return sonnerToast.getToasts();
    } catch {
      return [];
    }
  })();

  const duration = computeStackedDuration(baseDuration, active.length, data?.duration);
  const nextData: ToastData = {
    ...data,
    duration,
    ...(dedupeId !== undefined ? { id: dedupeId } : {}),
  };

  if (dedupeId !== undefined && active.length > 1) {
    const existingIndex = active.findIndex((t) => t.id === dedupeId);
    const frontToast = active[active.length - 1];
    if (existingIndex !== -1 && frontToast && frontToast.id !== dedupeId) {
      sonnerToast.dismiss(dedupeId);
      // نُعيد إطلاقه بمُعرّف جديد لنقله فوراً إلى مقدمة المكدس
      return emitter(message, { ...nextData, id: `${String(dedupeId)}:${Date.now()}` });
    }
  }

  return emitter(message, nextData);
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
    return emitWithDedupeAndBump(originalSuccess, "success", 3600, message, data);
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
      return emitWithDedupeAndBump(originalWarning, "warning", 4400, message, data);
    }

    try {
      playToastSound("error");
    } catch {
      /* ignore */
    }
    return emitWithDedupeAndBump(originalError, "error", 5200, message, data);
  };

  sonnerToast.warning = (message, data) => {
    try {
      playToastSound("warning");
    } catch {
      /* ignore */
    }
    return emitWithDedupeAndBump(originalWarning, "warning", 4400, message, data);
  };

  sonnerToast.info = (message, data) => {
    try {
      playToastSound("info");
    } catch {
      /* ignore */
    }
    return emitWithDedupeAndBump(originalInfo, "info", 3800, message, data);
  };
}

type ToasterProps = React.ComponentProps<typeof Sonner>;

/** نفس نقطة الكسر التي يعتمدها Sonner لتخطيط الجوال (≤ 600px). */
const MOBILE_QUERY = "(max-width: 600px)";

/**
 * عدد البطاقات المحتفظ بها في المكدس. في الوضع المطوي تظهر 3 طبقات صلبة متراكبة
 * مع شارة عدد (+N)، وعند التمرير/اللمس يتوسع المكدس ليعرض الجميع مع خيار مسح الكل.
 */
const MAX_STACKED_TOASTS = 6;

function readDocumentDir(): "rtl" | "ltr" {
  if (typeof document === "undefined") return "rtl";
  return document.documentElement.dir === "ltr" ? "ltr" : "rtl";
}

/**
 * مكون الإشعارات الموحد لنظام Vortex ERP
 * - بطاقات صلبة مرتفعة بإطار محايد ناعم (بدون تداخل ألوان أو شفافية مزعجة).
 * - تكديس عالمي محكم مع شارة عدد (+N) وزر إغلاق هادئ وزر «مسح الكل» عند التراكم.
 * - أعلى اليمين افتراضياً، ومتمركز بعرض الشاشة على الجوال مع السحب للأعلى.
 */
const Toaster = ({ ...props }: ToasterProps) => {
  const { theme } = useTheme();
  const { toasts } = useSonner();
  // القيم المخزنة تُقرأ بعد التحميل فقط لتفادي اختلاف الـ SSR عن المتصفح
  const [position, setPosition] = useState<ToastPositionType>(DEFAULT_TOAST_POSITION);
  const [isMobile, setIsMobile] = useState(false);
  const [dir, setDir] = useState<"rtl" | "ltr">("rtl");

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

  useEffect(() => {
    const syncDir = () => setDir(readDocumentDir());
    syncDir();
    const observer = new MutationObserver(syncDir);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["dir"] });
    return () => observer.disconnect();
  }, []);

  // على الجوال: أعلى الوسط دائماً (أو أسفل الوسط إذا اختار المستخدم موضعاً سفلياً)
  const effectivePosition: ToastPositionType = isMobile
    ? position.startsWith("bottom")
      ? "bottom-center"
      : "top-center"
    : position;

  const swipeDirections = getToastSwipeDirections(effectivePosition, isMobile);
  const activeCount = toasts.length;
  const hiddenBehindCount = Math.max(0, activeCount - 1);
  const showClearAll = activeCount >= 3;
  const isBottom = effectivePosition.startsWith("bottom");
  const isLeft = effectivePosition.endsWith("left");
  const isCenter = effectivePosition.endsWith("center");

  const toasterStyle = {
    "--width": "344px",
    "--vt-stack-label": hiddenBehindCount > 0 ? `"+${hiddenBehindCount}"` : "none",
  } as React.CSSProperties;

  return (
    <>
      {showClearAll && (
        <div
          className="vortex-toast-clear-wrap"
          data-y={isBottom ? "bottom" : "top"}
          data-x={isCenter ? "center" : isLeft ? "left" : "right"}
          dir={dir}
        >
          <button
            type="button"
            className="vortex-toast-clear-btn"
            onClick={() => sonnerToast.dismiss()}
            aria-label={dir === "rtl" ? "مسح جميع الإشعارات" : "Clear all notifications"}
          >
            <X className="size-3 shrink-0" strokeWidth={2.5} />
            <span>
              {dir === "rtl" ? `مسح الكل (${activeCount})` : `Clear all (${activeCount})`}
            </span>
          </button>
        </div>
      )}

      <Sonner
        dir={dir}
        className={`vortex-toaster-container${hiddenBehindCount > 0 ? " vortex-has-stack" : ""}`}
        theme={theme === "dark" ? "dark" : "light"}
        position={effectivePosition}
        swipeDirections={swipeDirections}
        /* مكدس مطوي افتراضياً — يتوسع عند التمرير أو اللمس ثم يعود */
        expand={false}
        richColors={false}
        /* زر إغلاق داخلي هادئ يظهر عند التمرير (وعلى اللمس بشكل خفيف) */
        closeButton={true}
        visibleToasts={MAX_STACKED_TOASTS}
        gap={8}
        offset={{
          top: showClearAll && !isBottom ? 44 : 18,
          right: 18,
          bottom: showClearAll && isBottom ? 44 : 18,
          left: 18,
        }}
        mobileOffset={{
          top:
            showClearAll && !isBottom
              ? "calc(env(safe-area-inset-top, 0px) + 42px)"
              : "calc(env(safe-area-inset-top, 0px) + 12px)",
          bottom:
            showClearAll && isBottom
              ? "calc(env(safe-area-inset-bottom, 0px) + 42px)"
              : "calc(env(safe-area-inset-bottom, 0px) + 12px)",
          left: 12,
          right: 12,
        }}
        style={toasterStyle}
        icons={{
          success: (
            <div className="vortex-toast-icon-badge vortex-toast-icon-success">
              <CheckCircle2 className="size-4 shrink-0" strokeWidth={2.3} />
            </div>
          ),
          error: (
            <div className="vortex-toast-icon-badge vortex-toast-icon-error">
              <AlertOctagon className="size-4 shrink-0" strokeWidth={2.3} />
            </div>
          ),
          warning: (
            <div className="vortex-toast-icon-badge vortex-toast-icon-warning">
              <AlertTriangle className="size-4 shrink-0" strokeWidth={2.3} />
            </div>
          ),
          info: (
            <div className="vortex-toast-icon-badge vortex-toast-icon-info">
              <Info className="size-4 shrink-0" strokeWidth={2.3} />
            </div>
          ),
          loading: (
            <div className="vortex-toast-icon-badge vortex-toast-icon-loading">
              <Loader2 className="size-4 shrink-0 animate-spin" strokeWidth={2.3} />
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
    </>
  );
};

export { Toaster, sonnerToast as toast, getActiveToastsCount };
export * from "@/lib/toast-sound";
