/**
 * Unified Communication Template Engine
 * Market-Hub ERP
 *
 * Renders channel-ready communication messages, honoring company settings,
 * enabled channels, and message styles.
 */

import { getCommunicationSettings, type CommunicationSettings } from "./settings";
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
  if (context.event === "milling_document_share") {
    if (settings.events.milling_document_share === false) return false;
    const stage = context.milling?.stage;
    if (stage === "intake") return settings.events.milling_intake ?? true;
    if (stage === "milled") return settings.events.milling_processing ?? true;
    if (stage === "delivery") return settings.events.milling_delivery ?? true;
    return true;
  }
  if (
    context.event === "milling_intake" ||
    context.event === "milling_processing" ||
    context.event === "milling_delivery"
  ) {
    return (
      (settings.events.milling_document_share ?? true) &&
      (settings.events[context.event] ?? true)
    );
  }
  return settings.events[context.event] ?? true;
}

export function renderMessage(
  context: UnifiedCommunicationContext,
  options?: RenderOptions,
): RenderedMessage {
  const settings = options?.settings ?? getCommunicationSettings();
  const language: MessageLanguage =
    options?.language ?? context.language ?? context.customer?.preferredLanguage ?? "ar";

  const eventEnabled = isCommunicationEventEnabled(context, settings);

  // Render primary message (WhatsApp / Share / Clipboard)
  const text = formatConfiguredMessage(context, language, settings, options?.forcedStyle);

  // Render SMS message (compact if preferred)
  const smsStyle: MessageStyle = settings.smsPreferCompact
    ? "compact"
    : options?.forcedStyle || context.style || settings.defaultStyle;
  const smsText = formatConfiguredMessage(context, language, settings, smsStyle);

  const rawPhone = context.customer?.phone;
  const normalizedPhone = normalizeWhatsAppPhone(rawPhone);
  const isValidRecipient = isValidWhatsAppPhone(rawPhone);

  const canSendWhatsApp = settings.channels.whatsapp && eventEnabled && isValidRecipient;
  const canSendSms = settings.channels.sms && eventEnabled && isValidRecipient;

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
