import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw, WifiOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/feedback";
import { cn } from "@/lib/utils";

/**
 * Connection awareness.
 *
 * Closes the audit's resilience gap: previously a dropped connection produced
 * either a silent empty list or a raw error toast, with no way for the user to
 * tell "there is nothing here" apart from "we could not reach the server".
 *
 * `useOnline()` reports connectivity; `ConnectionBanner` surfaces it at the top of
 * the app and offers a retry that refetches everything in the cache.
 */
export function useOnline(): boolean {
  const [online, setOnline] = React.useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  React.useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  return online;
}

export function ConnectionBanner() {
  const online = useOnline();
  const queryClient = useQueryClient();
  const wasOnline = React.useRef(online);

  const retry = React.useCallback(async () => {
    await queryClient.refetchQueries({ type: "active" });
  }, [queryClient]);

  /*
   * `online` is a connectivity monitor. When the browser reports that
   * the connection came back, active queries refresh their live data.
   *
   * The ref avoids an unnecessary refetch when the application first mounts
   * already connected. A transition from false → true runs exactly once.
   */
  React.useEffect(() => {
    if (!online) {
      wasOnline.current = false;
      return;
    }

    if (wasOnline.current) return;
    wasOnline.current = true;
    void retry();
  }, [online, retry]);

  // Keep reconnect refresh behavior, but do not show browser internet status
  // in the application header. A local installation can work without internet.
  return null;
}

/* ------------------------------------------------------------------ */
/*  Network-aware error state                                          */
/* ------------------------------------------------------------------ */

/**
 * Turns a raw query error into something a shop user can act on.
 * Distinguishes "you are offline" from "the server refused" from "this record
 * does not exist", because the remedy is different in each case.
 */
export function describeQueryError(error: unknown): {
  title: string;
  description: string;
  canRetry: boolean;
} {
  /*
   * Extracting a message from an unknown error is genuinely fiddly, and getting
   * it wrong is what printed "[object Object]" on the expense screen.
   *
   * A Supabase/PostgREST failure is a plain object — `{ message, details, hint,
   * code }` — not an Error instance, so `error.message` misses it and
   * `String(error)` renders the object's tag. It is read explicitly here.
   */
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : ((error as { message?: unknown } | null)?.message ?? "");
  const message = typeof raw === "string" ? raw : "";

  const status = (error as { status?: number } | null)?.status;
  const code = (error as { code?: string } | null)?.code;
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;

  /*
   * A technical message is never shown to an operator. "relation
   * public.expense_entries does not exist" is accurate and completely useless
   * to a cashier — and on an installation where the expense-module migration
   * has not been applied yet, it is the first thing they would see.
   */
  const looksTechnical =
    /relation|column|constraint|syntax error|pg_|postgrest|permission denied for|violates/i.test(
      message,
    );

  if (message && !looksTechnical) {
    // Already a sentence the reader can act on — a RAISE EXCEPTION message, or
    // a network phrase.
    // fall through to the checks below
  } else if (message) {
    // Keep the real text in the console for whoever is debugging, and give the
    // operator something they can do about it.
    console.error("Query failed", error);
  }

  if (offline || /failed to fetch|networkerror|load failed/i.test(message)) {
    return {
      title: "تعذّر الاتصال بالخادم",
      description: "تعذّر الوصول إلى الخادم المحلي. أعد المحاولة. لم يتم فقدان أي بيانات.",
      canRetry: true,
    };
  }

  if (status === 401 || /jwt|not authenticated|unauthorized/i.test(message)) {
    return {
      title: "انتهت صلاحية الجلسة",
      description: "يرجى تسجيل الدخول مرة أخرى للمتابعة.",
      canRetry: false,
    };
  }

  if (status === 403 || /permission denied|row-level security|violates row-level/i.test(message)) {
    return {
      title: "لا تملك صلاحية الوصول",
      description: "تواصل مع مدير النظام لمنحك الصلاحية المطلوبة.",
      canRetry: false,
    };
  }

  if (status === 404 || /not found|does not exist/i.test(message)) {
    return {
      title: "السجل غير موجود",
      description: "ربما تم حذفه أو نقله من مستخدم آخر.",
      canRetry: false,
    };
  }

  if (status === 409 || /duplicate key|unique constraint/i.test(message)) {
    return {
      title: "السجل موجود مسبقًا",
      description: "هذه القيمة مستخدمة بالفعل. جرّب قيمة أخرى.",
      canRetry: false,
    };
  }

  // A missing function or table is the signature of an incomplete deployment,
  // and it deserves its own sentence rather than "unexpected error".
  if (
    code === "42883" ||
    code === "42P01" ||
    /function .* does not exist|relation .* does not exist|could not find the function/i.test(
      message,
    )
  ) {
    return {
      title: "الوحدة غير مهيّأة بعد",
      description:
        "يبدو أن تحديث قاعدة البيانات الخاص بهذه الشاشة لم يُطبَّق على هذا النظام بعد. تواصل مع مدير النظام.",
      canRetry: false,
    };
  }

  if (typeof status === "number" && status >= 500) {
    return {
      title: "خطأ في الخادم",
      description: "حدثت مشكلة مؤقتة في الخادم. أعد المحاولة بعد قليل.",
      canRetry: true,
    };
  }

  /*
   * Fallback. Note there is no `message ||` here: a raw driver string must not
   * reach the operator, and the empty case is the one that used to render
   * "[object Object]".
   */
  return {
    title: "تعذّر تحميل البيانات",
    description:
      "حدث خطأ غير متوقع أثناء جلب البيانات. أعد المحاولة، وإن تكرر الخطأ تواصل مع مدير النظام.",
    canRetry: true,
  };
}

export interface QueryErrorStateProps {
  error: unknown;
  onRetry?: () => void;
  /** Renders a compact variant suitable for inside a panel/table body. */
  compact?: boolean;
  className?: string;
}

export function QueryErrorState({
  error,
  onRetry,
  compact = false,
  className,
}: QueryErrorStateProps) {
  const info = describeQueryError(error);

  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center gap-2.5 text-center",
        compact ? "px-6 py-10" : "px-6 py-16",
        className,
      )}
    >
      <div className="grid h-11 w-11 place-items-center rounded-2xl border border-danger-fg/25 bg-tone-danger text-tone-danger-fg">
        <WifiOff className="size-5" aria-hidden />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium">{info.title}</p>
        <p className="mx-auto max-w-sm text-xs leading-5 text-muted-foreground">
          {info.description}
        </p>
      </div>
      {info.canRetry && onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry} icon={<RefreshCw />}>
          إعادة المحاولة
        </Button>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Inline refreshing indicator (for infinite lists)                   */
/* ------------------------------------------------------------------ */

export function InlineRefreshing({ label = "جارٍ التحديث…" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
      <Spinner size="sm" />
      {label}
    </span>
  );
}
