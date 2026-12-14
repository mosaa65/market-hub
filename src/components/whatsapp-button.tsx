import { useMemo } from "react";
import { useI18n } from "@/lib/i18n";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { canonicalEventKey } from "@/lib/communication/event-registry";
import {
  isCommunicationEventEnabled,
  isEventChannelEnabled,
} from "@/lib/communication/template-engine";
import { getCommunicationSettings } from "@/lib/communication/settings";
import { openWhatsAppGated } from "@/lib/communication/send-policy";
import { normalizeWhatsAppPhone } from "@/lib/communication/phone";
import type { CommunicationEventType } from "@/lib/communication/types";

/**
 * زر «واتساب» موحّد — يفتح محادثة برسالة جاهزة عبر بوابة الإرسال الموحدة
 * (openWhatsAppGated). يتعطّل تلقائيًا عندما لا يوجد رقم جوال صالح،
 * أو قناة واتساب معطلة، أو حدث الرسائل معطل (V2) — فلا يفتح أي رابط
 * يتجاوز إعدادات المراسلات.
 */
export function WhatsAppButton({
  phone,
  message,
  label,
  className = "",
  stopPropagation = true,
  eventKey,
}: {
  phone: string | null | undefined;
  message: string;
  /** نص بجانب الأيقونة (اختياري) */
  label?: string;
  className?: string;
  stopPropagation?: boolean;
  /** مفتاح حدث المراسلات في الإعدادات (اختياري لكنه مطلوب للرسائل التشغيلية) */
  eventKey?: CommunicationEventType;
}) {
  const { lang } = useI18n();
  const valid = normalizeWhatsAppPhone(phone) !== null;

  const enabled = useMemo(() => {
    if (!message.trim()) return false;
    const settings = getCommunicationSettings();
    if (!settings.channels.whatsapp) return false;
    if (eventKey) {
      const key = canonicalEventKey(String(eventKey));
      const gateCtx = { event: key } as never;
      if (!isEventChannelEnabled(gateCtx, settings, "whatsapp")) return false;
      if (!isCommunicationEventEnabled(gateCtx, settings)) return false;
    }
    return true;
  }, [eventKey, message]);
  const title = !enabled
    ? lang === "ar"
      ? "تم إيقاف هذا النوع من الرسائل من الإعدادات"
      : "This message type is disabled in settings"
    : valid
      ? lang === "ar"
        ? "إرسال عبر واتساب"
        : "Send via WhatsApp"
      : lang === "ar"
        ? "لا يوجد رقم جوال صالح"
        : "No valid phone number";

  return (
    <button
      type="button"
      disabled={!valid || !enabled}
      title={title}
      onClick={(e) => {
        if (stopPropagation) e.stopPropagation();
        openWhatsAppGated({
          phone,
          message,
          eventKey: eventKey ? canonicalEventKey(String(eventKey)) : undefined,
        });
      }}
      className={
        className ||
        `inline-flex h-8 items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 text-xs font-medium text-emerald-500 transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40 ${
          label ? "" : "w-8 justify-center px-0"
        }`
      }
    >
      <WhatsAppIcon className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}
