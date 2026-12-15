/**
 * Send Policy — سياسة الإرسال الموحدة.
 *
 * الدخول الوحيد لفتح واتساب أو SMS أو نسخ رسالة تشغيلية.
 * لا يجوز لأي شاشة استخدام openWhatsApp / buildWhatsAppLink مباشرة
 * لرسالة تشغيلية؛ كلها تمر من هنا فيُمنع التجاوز.
 */

import {
  buildSmsLink,
  buildWhatsAppLink,
  openWhatsAppDirect,
  normalizeWhatsAppPhone,
} from "./phone";
import {
  renderMessage,
  isCommunicationEventEnabled,
  isEventChannelEnabled,
} from "./template-engine";
import { canonicalEventKey } from "./event-registry";
import { getCommunicationSettings } from "./settings";
import type { RenderedMessage, UnifiedCommunicationContext } from "./types";

export type SendBlockReason =
  "channel_disabled" | "event_disabled" | "invalid_phone" | "missing_phone" | "empty_message";

export interface PreparedSend {
  /** نتيجة المحرك الموحد الكاملة. */
  rendered: RenderedMessage;
  canSendWhatsApp: boolean;
  canSendSms: boolean;
  /** سبب المنع الأول إن وُجد. */
  reason?: SendBlockReason;
}

/** يجهّز الإرسال ويحسب سبب المنع إن وُجد — بلا آثار جانبية. */
export function prepareCommunicationSend(
  context: UnifiedCommunicationContext,
  settings?: Parameters<typeof renderMessage>[1],
): PreparedSend {
  const rendered = settings ? renderMessage(context, settings) : renderMessage(context);
  let reason: SendBlockReason | undefined;

  if (!rendered.canSendWhatsApp) {
    if (!rendered.eventEnabled) reason = "event_disabled";
    else if (!rendered.recipientPhone) reason = "missing_phone";
    else if (!rendered.isValidRecipient) reason = "invalid_phone";
    else reason = "channel_disabled";
  } else if (!rendered.text?.trim()) {
    reason = "empty_message";
  }

  return {
    rendered,
    canSendWhatsApp: rendered.canSendWhatsApp && Boolean(rendered.text?.trim()),
    canSendSms: rendered.canSendSms,
    reason,
  };
}

/** رسائل المنع بالعربية والإنجليزية. */
export function sendBlockMessage(
  reason: SendBlockReason | undefined,
  language: "ar" | "en",
): string | null {
  if (!reason) return null;
  const ar = language === "ar";
  switch (reason) {
    case "event_disabled":
      return ar
        ? "تم إيقاف هذا النوع من الرسائل من إعدادات المراسلات."
        : "This message type is disabled in communication settings.";
    case "channel_disabled":
      return ar
        ? "قناة الإرسال متوقفة من إعدادات المراسلات."
        : "The delivery channel is disabled in communication settings.";
    case "invalid_phone":
      return ar ? "رقم الجوال غير صالح للإرسال." : "Invalid phone number.";
    case "missing_phone":
      return ar ? "لا يوجد رقم جوال للجهة." : "No phone number for this party.";
    case "empty_message":
      return ar ? "نص الرسالة فارغ." : "Message text is empty.";
  }
}

/** يفتح واتساب من نتيجة مُجهّزة فقط. لا يُفتح أي رابط إن مُنِع الإرسال. */
export function openPreparedWhatsApp(prepared: PreparedSend): boolean {
  if (!prepared.canSendWhatsApp || !prepared.rendered.whatsAppUrl) return false;
  if (typeof window === "undefined") return false;
  window.open(prepared.rendered.whatsAppUrl, "_blank", "noopener,noreferrer");
  return true;
}

/** يفتح SMS من نتيجة مُجهّزة فقط. */
export function openPreparedSms(prepared: PreparedSend): boolean {
  const { rendered } = prepared;
  if (!prepared.canSendSms || !rendered.recipientPhone || !rendered.smsText) return false;
  const url = buildSmsLink(rendered.recipientPhone, rendered.smsText);
  if (!url) return false;
  if (typeof window === "undefined") return false;
  window.open(url, "_self");
  return true;
}

/** ينسخ نص الرسالة المُجهّزة إلى الحافظة (للاستخدام التشغيلي فقط بعد البوابة). */
export function copyPreparedMessage(prepared: PreparedSend): boolean {
  if (!prepared.canSendWhatsApp || !prepared.rendered.text) return false;
  if (typeof navigator === "undefined" || !navigator.clipboard) return false;
  void navigator.clipboard.writeText(prepared.rendered.text);
  return true;
}

/** يشارك النص عبر واجهة المشاركة الأصلية بعد البوابة. */
export function sharePreparedMessage(prepared: PreparedSend, title: string): boolean {
  if (!prepared.canSendWhatsApp || !prepared.rendered.text) return false;
  if (typeof navigator === "undefined" || !navigator.share) return false;
  void navigator.share({ title, text: prepared.rendered.text }).catch(() => undefined);
  return true;
}

/** إرسال مباشر مسموح فقط للحالات التشخيصية/اليدوية مع بوابة كاملة. */
export function sendWhatsAppThroughPolicy(context: UnifiedCommunicationContext): boolean {
  const prepared = prepareCommunicationSend(context);
  return openPreparedWhatsApp(prepared);
}

/**
 * فتح واتساب بنص جاهز من المتصل (قوالب whatsapp-templates) مع بوابة كاملة:
 * الحدث معطّل (V2) أو القناة معطلة أو الرقم غير صالح = لا يُفتح أي رابط.
 * هذه هي البوابة الوحيدة المسموح للأزرار التشغيلية استعمالها بنصها الخاص.
 */
export function openWhatsAppGated(input: {
  phone: string | null | undefined;
  message: string;
  eventKey?: string;
}): boolean {
  const { phone, message, eventKey } = input;
  if (!message.trim()) return false;
  const normalized = normalizeWhatsAppPhone(phone);
  if (!normalized) return false;
  if (eventKey) {
    const settings = getCommunicationSettings();
    if (
      !isEventChannelEnabled({ event: canonicalEventKey(eventKey) } as never, settings, "whatsapp")
    )
      return false;
    if (!isCommunicationEventEnabled({ event: canonicalEventKey(eventKey) } as never, settings))
      return false;
  }
  return openWhatsAppDirect(normalized, message);
}

/** كشف وصول مباشر للتوافق مع الاختبارات فقط. */
export const _internal = { buildWhatsAppLink, openWhatsAppDirect };
