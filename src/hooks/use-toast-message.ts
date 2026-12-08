import { useEffect, useRef } from "react";

import { toast } from "@/components/ui/sonner";

export type ToastMessageKind = "success" | "error" | "warning" | "info";

export interface ToastMessageOptions {
  /** Optional second line under the title. */
  description?: string;
  /** Adds an action button to the toast (e.g. "Retry"). */
  action?: { label: string; onClick: () => void };
  /** Stable toast id; defaults to one derived from the kind and the message. */
  id?: string;
}

/**
 * Bridges screen state (`error`, `notice`, `actionError`…) to the unified
 * notification engine (`@/components/ui/sonner`).
 *
 * Screens used to render their own coloured banners for these messages, so
 * every page had a different look, no sound, no stacking and no dedupe. With
 * this hook the screen keeps its state logic unchanged: whenever `message`
 * turns into a new non-empty value, it is emitted once through the engine.
 * Clearing the message (null/"") re-arms it, so the same failure repeated
 * after a retry is announced again.
 */
export function useToastMessage(
  message: string | null | undefined | false,
  kind: ToastMessageKind,
  options?: ToastMessageOptions,
) {
  const lastRef = useRef<string | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    const text = typeof message === "string" ? message.trim() : "";
    if (!text) {
      lastRef.current = null;
      return;
    }
    if (lastRef.current === text) return;
    lastRef.current = text;
    const opts = optionsRef.current;
    toast[kind](text, {
      ...(opts?.id ? { id: opts.id } : {}),
      ...(opts?.description ? { description: opts.description } : {}),
      ...(opts?.action ? { action: opts.action } : {}),
    });
  }, [message, kind]);
}

/** Reads a human message out of any thrown value / query error. */
export function errorText(err: unknown, fallback: string): string {
  if (!err) return fallback;
  if (typeof err === "string") return err || fallback;
  if (err instanceof Error) return err.message || fallback;
  if (typeof err === "object") {
    const e = err as { message?: unknown; error_description?: unknown };
    if (typeof e.message === "string" && e.message) return e.message;
    if (typeof e.error_description === "string" && e.error_description) return e.error_description;
  }
  return fallback;
}

/**
 * Drop-in replacement for a `const [error, setError] = useState<string|null>()`
 * pair that only existed to paint a banner: calling the setter with a message
 * emits it through the notification engine (every call, even when the text is
 * the same as last time); calling it with `null`/"" is a no-op.
 */
export function useToastSetter(kind: ToastMessageKind) {
  const ref = useRef<((message: string | null | undefined) => void) | null>(null);
  if (!ref.current) {
    ref.current = (message) => {
      const text = typeof message === "string" ? message.trim() : "";
      if (text) toast[kind](text);
    };
  }
  return ref.current;
}
