# تقرير تنفيذ جزء يونس (Y1–Y11) — معالجة عملات الخزينة

المرجع: `docs/plans/2026-12-24_plan_treasury-currency-remediation-team-split-ar.md`
الأساس: `main` عند `760632e5`. البرانش: `yunis/treasury-currency-y1-y11`. لم يُعدَّل أي migration ولا أي ملف واجهة (حسب توزيع الملكية).

## ما نُفّذ

| البند | التنفيذ | الملفات الرئيسية |
| --- | --- | --- |
| Y1 | التحويل بنفس العملة الأجنبية يرحّل سعر العملة والمبلغ الأصلي على السطرين | `treasury.service.ts` (`recordTreasuryTransfer`) |
| Y2 | الصرافة داخل الصندوق نفسه (عملتان مختلفتان): سطران على الحساب نفسه + سطر فرق العملة؛ رفض نفس الوعاء بنفس العملة | `treasury.service.ts`، `treasury.dto.ts` |
| Y3 | فحص اتساق عملة/سعر/أصلي كل سطر قيد (`ACCOUNTING_LINE_CONSISTENCY_MODE` = warn افتراضياً / reject / off) | `accounting.service.ts` |
| Y4 | صرف وارتداد الشيك يحتفظان بعملة الشيك وسعره المجمّد ومبلغه الأصلي في القيد ودفتر العميل | `treasury.service.ts` (`clearCheque`، `bounceCheque`) |
| Y5 | إزالة افتراض YER الصامت: قراءة صارمة للعملة الأساسية من `company_settings` | `common/money`، `currency.repository.ts`، `currency-wiring.ts`، `accounting.repository.ts` |
| Y6 | التقريب حسب منازل العملة من كتالوج `currencies` (مع ISO احتياطاً) | `common/money/money.ts` |
| Y7 | فحص كفاية الرصيد لكل (وعاء، عملة) من الأستاذ مع قفل: الصندوق block، البنك warn (قابل للتغيير بمتغيرات البيئة) | `vessel-balance.ts`، التحويل، السندات، المصروفات، المسحوبات |
| Y8 | إلزامية العملة الصريحة في التحويل والسندات وسداد المصروف والسداد الفوري | `treasury.service.ts`، `expenses.service.ts`، `expenses.dto.ts` |
| Y9 | عمولة التحويل: على المرسل/المستلم/طرف ثالث، حساب مصروف مُتحقَّق (افتراضي 5411)، تدخل في فحص الرصيد | `treasury.service.ts`، `treasury.dto.ts` |
| Y10 | API إدارة الأوعية: `POST /treasury/vessels/{cashboxes,bank-accounts}[/list|/update]`، `set-default`، `set-active` (يرفض تعطيل وعاء برصيد) | `treasury-vessels.*` |
| Y11 | `POST /treasury/vessels/balances`: رصيد أصلي + قيمة دفترية + قيمة حالية + فرق غير محقق لكل عملة، والحساب المشترك يُعدّ مرة واحدة | `treasury-vessels.service.ts` |

## التحقق

- `tsc --noEmit`: بلا أخطاء.
- `npm test` (backend): 304 اختباراً، 303 نجاح، 0 فشل.
- اختبارات جديدة: `treasury-currency-remediation.test.ts` (Y1/Y2/Y7/Y8/Y9)، `currency-helpers-and-vessels.test.ts` (Y3/Y5/Y6/Y8/Y11)، واختبار شيك USD (Y4).
- حُدّثت mocks اختبارات قائمة لتضبط العملة الأساسية صراحةً وتمرّر العملة، بما يتوافق مع Y5/Y8.

## [طلب-عقد] لموسى

1. **Y2:** القيد `treasury_transfers_distinct_vessels` في `20261220000001_treasury_transfers.sql` ما زال يمنع إدراج تحويل من الوعاء إلى نفسه. المطلوب migration يسمح بذلك فقط عند `from_currency_code <> to_currency_code`. حتى ذلك يرجع الخادم رسالة واضحة بدل خطأ قاعدة بيانات.
2. **المسحوبات الشخصية:** جدول `owner_drawings` بلا أعمدة عملة؛ لذلك بقيت بالعملة الأساسية ويُرفض حساب بنكي بعملة أجنبية. إضافة `currency_code / exchange_rate / original_amount` تسمح بدعمها لاحقاً.

## لعماد (الواجهة)

- التحويل والسندات وسداد المصروف تتطلب الآن `currencyCode` / `fromCurrencyCode` / `toCurrencyCode` صراحةً.
- حقول العمولة الجديدة في التحويل: `feeAmount`، `feeCurrencyCode`، `feeBorneBy`، `feeAccountCode`.
- مسارات Y10/Y11 أعلاه جاهزة للربط.
