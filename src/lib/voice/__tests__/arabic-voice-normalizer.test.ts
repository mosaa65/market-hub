import assert from "node:assert/strict";
import {
  normalizeArabicSpeechTranscript,
  normalizeVoiceSearchQuery,
} from "../arabic-voice-normalizer";

assert.equal(normalizeVoiceSearchQuery("فاتورة 123."), "فاتورة 123");
assert.equal(normalizeVoiceSearchQuery("العميل، أحمد؟ "), "العميل، أحمد");
assert.equal(normalizeVoiceSearchQuery("نقطة البيع"), "نقطة البيع");
assert.equal(
  normalizeArabicSpeechTranscript("ابحث عن نقطة البيع", { convertPunctuation: false }),
  "ابحث عن نقطة البيع",
);
assert.equal(
  normalizeArabicSpeechTranscript("ابحث فاصلة عميل", { convertPunctuation: true }),
  "ابحث، عميل",
);

console.log("arabic-voice-normalizer: all assertions passed");
