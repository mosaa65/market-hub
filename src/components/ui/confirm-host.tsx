/* eslint-disable react-refresh/only-export-components */
import { useEffect, useState } from "react";

import { ConfirmDialog } from "@/components/ui/modal";

/**
 * Imperative confirmation through the system's own `ConfirmDialog`.
 *
 * Replaces native `window.confirm()` — an unstyled, browser-labelled box that
 * ignores the app's language, theme and RTL — with a promise-based call:
 *
 *   if (!(await confirmAction("حذف هذا العميل؟"))) return;
 *
 * `<ConfirmHost />` is mounted once at the app root (next to `<Toaster />`).
 */
export interface ConfirmActionOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "default";
}

interface PendingConfirm extends ConfirmActionOptions {
  resolve: (ok: boolean) => void;
}

let hostMounted = false;
let current: PendingConfirm | null = null;
const listeners = new Set<(p: PendingConfirm | null) => void>();

function emit() {
  for (const l of listeners) l(current);
}

function isRtl() {
  return typeof document === "undefined" || document.documentElement.dir !== "ltr";
}

export function confirmAction(input: string | ConfirmActionOptions): Promise<boolean> {
  const options: ConfirmActionOptions = typeof input === "string" ? { title: input } : input;
  if (typeof window === "undefined") return Promise.resolve(false);
  if (!hostMounted) return Promise.resolve(window.confirm(options.title));
  // A newer request replaces an unanswered one (treated as cancelled).
  current?.resolve(false);
  return new Promise<boolean>((resolve) => {
    current = { tone: "danger", ...options, resolve };
    emit();
  });
}

function settle(ok: boolean) {
  const pending = current;
  current = null;
  emit();
  pending?.resolve(ok);
}

export function ConfirmHost() {
  const [pending, setPending] = useState<PendingConfirm | null>(current);

  useEffect(() => {
    hostMounted = true;
    listeners.add(setPending);
    return () => {
      listeners.delete(setPending);
      hostMounted = listeners.size > 0;
    };
  }, []);

  const rtl = isRtl();
  return (
    <ConfirmDialog
      open={pending !== null}
      title={pending?.title ?? ""}
      description={pending?.description}
      tone={pending?.tone ?? "danger"}
      confirmLabel={pending?.confirmLabel ?? (rtl ? "تأكيد" : "Confirm")}
      cancelLabel={pending?.cancelLabel ?? (rtl ? "إلغاء" : "Cancel")}
      onConfirm={() => settle(true)}
      onClose={() => settle(false)}
    />
  );
}
