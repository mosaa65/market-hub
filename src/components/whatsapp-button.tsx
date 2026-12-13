import { openWhatsApp, normalizeWhatsAppPhone } from "@/lib/whatsapp";
import { useI18n } from "@/lib/i18n";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { getCommunicationSettings } from "@/lib/communication/settings";
import type { CommunicationEventType } from "@/lib/communication/types";

/**
 * زر «واتساب» موحّد — يفتح محادثة برسالة جاهزة.
 * يتعطّل تلقائيًا عندما لا يوجد رقم جوال صالح.
 *
 * عند تمرير `eventKey` يُفحص أيضًا مفتاح حدث الرسائل من الإعدادات
 * (مثل debt_reminder أو supplier_notice)، فلا تُرسل رسالة الحدث
 * المعطّل حتى لو كانت قناة واتساب نفسها مفعّلة.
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
  const settings = getCommunicationSettings();
  const eventEnabled =
    eventKey === undefined || eventKey === null
      ? true
      : (settings.events[eventKey] ?? true) !== false;
  const enabled = settings.channels.whatsapp && eventEnabled && Boolean(message.trim());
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
        const current = getCommunicationSettings();
        const currentEventEnabled =
          eventKey === undefined || eventKey === null
            ? true
            : (current.events[eventKey] ?? true) !== false;
        if (current.channels.whatsapp && currentEventEnabled && message.trim()) {
          openWhatsApp(phone, message);
        }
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
