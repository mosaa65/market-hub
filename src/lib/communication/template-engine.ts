/**
 * Unified Communication Template Engine
 * Market-Hub ERP
 *
 * Renders channel-ready communication messages, honoring company settings,
 * enabled channels, and message styles.
 */

import { getCommunicationSettings, type CommunicationSettings } from "./settings";
import { isMillingModeActive } from "@/lib/milling-mode";
import {
  eventChannelEnabled,
  eventEffectiveStyle,
  type CommunicationSettingsV2,
} from "./settings-v2";
import { toSettingsV2 } from "./migrations";
import { canonicalEventKey } from "./event-registry";
import { formatConfiguredMessage } from "./message-formatter";
import {
  buildWhatsAppLink,
  buildSmsLink,
  normalizeWhatsAppPhone,
  isValidWhatsAppPhone,
} from "./phone";
import type {
  MessageLanguage,
  MessageStyle,
  RenderedMessage,
  UnifiedCommunicationContext,
} from "./types";

export interface RenderOptions {
  language?: MessageLanguage;
  settings?: CommunicationSettings;
  forcedStyle?: MessageStyle;
}

export { buildWhatsAppLink, buildSmsLink, normalizeWhatsAppPhone, isValidWhatsAppPhone };

export function isCommunicationEventEnabled(
  context: UnifiedCommunicationContext,
  settings: CommunicationSettings,
): boolean {
  // الأولوية للنموذج V2: إعداد الحدث المستقل هو مصدر القرار.
  const v2 = toSettingsV2(settings as unknown);
  const eventKey = canonicalEventKey(context.event);
  const eventConfig = v2.events[eventKey];

  if (eventConfig && eventConfig.enabled === false) return false;

  // المطحنة: إذا كانت المنشأة مضبوطة على نمط تجاري عام تُمنع جميع رسائل المطحنة مركزياً.
  if (
    (context.event.startsWith("milling_") || context.moduleKey === "milling_custody") &&
    !isMillingModeActive()
  ) {
    return false;
  }

  // المطحنة: المفتاح العام يُعطّل كل المراحل، وكل مرحلة تُدار مستقلًا.
  if (
    context.event === "milling_intake" ||
    context.event === "milling_processing" ||
    context.event === "milling_delivery"
  ) {
    if ((settings.events.milling_document_share ?? true) === false) return false;
    return settings.events[context.event] !== false;
  }
  if (context.event === "milling_document_share") {
    if ((settings.events.milling_document_share ?? true) === false) return false;
    const stage = context.milling?.stage;
    if (stage === "intake") return settings.events.milling_intake !== false;
    if (stage === "milled") return settings.events.milling_processing !== false;
    if (stage === "delivery") return settings.events.milling_delivery !== false;
    return true;
  }
  return settings.events[context.event] ?? true;
}

/** يُعيد إعدادات V2 مع تحويل تلقائي من V1. */
export function getSettingsV2(settings?: CommunicationSettings): CommunicationSettingsV2 {
  return toSettingsV2(settings ?? getCommunicationSettings());
}

/** النمط الفعلي للحدث: إعداد الحدث ← إعداد الوحدة ← العام. */
export function resolveEventStyle(
  context: UnifiedCommunicationContext,
  settings: CommunicationSettings,
  forcedStyle?: MessageStyle,
): MessageStyle {
  if (forcedStyle) return forcedStyle;
  const v2 = getSettingsV2(settings);
  const eventKey = canonicalEventKey(context.event);
  if (eventKey in v2.events) {
    const eventStyle = eventEffectiveStyle(v2, eventKey);
    if (eventStyle !== (settings.defaultStyle as MessageStyle)) return eventStyle;
  }
  return context.style ?? settings.defaultStyle;
}

/** هل القناة مفعّلة لهذا الحدث بعد تجاوزات الحدث؟ */
export function isEventChannelEnabled(
  context: UnifiedCommunicationContext,
  settings: CommunicationSettings,
  channel: "whatsapp" | "sms",
): boolean {
  const v2 = getSettingsV2(settings);
  const eventKey = canonicalEventKey(context.event);
  if (eventKey in v2.events) return eventChannelEnabled(v2, eventKey, channel);
  return settings.channels[channel];
}

export function renderMessage(
  context: UnifiedCommunicationContext,
  options?: RenderOptions,
): RenderedMessage {
  const settings = options?.settings ?? getCommunicationSettings();
  const language: MessageLanguage =
    options?.language ?? context.language ?? context.customer?.preferredLanguage ?? "ar";

  const eventEnabled = isCommunicationEventEnabled(context, settings);

  // النمط الفعلي: forced ← نمط الحدث V2 ← سياق الشاشة ← العام.
  const effectiveStyle = resolveEventStyle(context, settings, options?.forcedStyle);

  // Render primary message (WhatsApp / Share / Clipboard)
  const text = formatConfiguredMessage(context, language, settings, effectiveStyle);

  // Render SMS message (compact if preferred)
  const smsStyle: MessageStyle = settings.smsPreferCompact ? "compact" : effectiveStyle;
  const smsText = formatConfiguredMessage(context, language, settings, smsStyle);

  const rawPhone = context.customer?.phone;
  const normalizedPhone = normalizeWhatsAppPhone(rawPhone);
  const isValidRecipient = isValidWhatsAppPhone(rawPhone);

  // تجاوزات القناة على مستوى الحدث (V2) تُطبّق قبل بوابة القناة العامة.
  const whatsappChannelOn = isEventChannelEnabled(context, settings, "whatsapp");
  const smsChannelOn = isEventChannelEnabled(context, settings, "sms");

  const canSendWhatsApp = whatsappChannelOn && eventEnabled && isValidRecipient;
  const canSendSms = smsChannelOn && eventEnabled && isValidRecipient;

  const whatsAppUrl = canSendWhatsApp && rawPhone ? buildWhatsAppLink(rawPhone, text) : null;

  const smsUrl = canSendSms && rawPhone ? buildSmsLink(rawPhone, smsText) : null;

  return {
    text,
    smsText,
    event: context.event,
    language,
    recipientPhone: rawPhone,
    normalizedPhone,
    isValidRecipient,
    eventEnabled,
    canSendWhatsApp,
    canSendSms,
    whatsAppUrl,
    smsUrl,
  };
}
