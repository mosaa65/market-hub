# خطة توحيد وتنظيف واستكمال نظام التقارير — market-hub (Vortex ERP)

> **التاريخ:** 2026-12-31  
> **الأساس:** مراجعة خطة التقارير القديمة مقارنةً بحالة `main` عند الالتزام `fd3ccdb`.  
> **الفرع:** `emad/reports-unification-cleanup`  
> **التوزيع:** مقسّمة بين **المهندس الأول** (نُفِّذ في هذا الفرع) و**المهندس الثاني** (العمل المتبقي).

---

## 1. القرارات والمبادئ الحاكمة (معتمدة)

1. **التجميع في خادم التطبيق وليس في SQL:** تبقى قاعدة البيانات طبقة عروض مسطحة (`security_invoker`) وفهارس فقط؛ وتُكتب جميع دوال التجميع والنسب والإجماليات في `src/lib/reports/execution/` (Node/TypeScript). لا تُضاف دوال SQL جديدة بـ `GROUP BY ROLLUP` لتقارير المبيعات والمشتريات.
2. **قالب الطباعة الموحّد فقط:** الاعتماد على `src/lib/print/luxury-document.ts` و`src/lib/reports/export/print-engine.ts` (مع الإيصال الحراري للتقارير الداعمة)، وحذف القوالب والمحرّكات غير المستخدمة أو المكررة.
3. **إزالة مكون التصدير من جميع شاشات التقارير:** الإبقاء على مكون **الطباعة** فقط في شريط الأدوات وحوار الإخراج في كل شاشات التقارير، وإزالة أزرار/خيارات تصدير Excel وCSV من الواجهة.
4. **توحيد عرض شاشات التقارير:** استخدام المكوّنات الموحّدة في النظام في كل الشاشات:
   - `ReportLayout` + `ReportHeader`
   - `ReportToolbar` (شريط الأدوات الموحّد وحقل البحث الموحّد)
   - `PeriodControl` (نفس منتقي الفترة المستخدم في الكشوفات عبر الغلاف `StatementDateControls`)
   - `ReportDataTable` و`DashboardStatCard` و`RecordsFilterPanel`
5. **لا بيانات وهمية ولا أرقام ناقصة:** إزالة بقايا الفرع الوهمي، وحماية أعمدة التكلفة في الخادم لجميع التقارير بما فيها المشتريات، ومطابقة الطباعة لكامل البيانات المفلترة وليس الصفحة الحالية فقط.

---

## 2. عمل المهندس الأول (يُنفَّذ على هذا الفرع `emad/reports-unification-cleanup`)

| # | المهمة | النطاق والملفات الرئيسية | الحالة |
|---|---|---|---|
| **E0** | توثيق هذه الخطة وتقسيم المهام بين المهندسين | `docs/plans/2026-12-31_plan_reports-unification-cleanup-ar.md` | تم ✅ |
| **E1** | حذف مكون التصدير من جميع شاشات التقارير والإبقاء على الطباعة الموحّدة فقط | استبدال `report-export-dialog.tsx` بـ `report-print-dialog.tsx` (طباعة A4 بقالب `luxury-document.ts` + حراري عند الدعم)، إزالة `onExport` وزر «تصدير» من `report-toolbar.tsx` و`report-layout.tsx` (سطح المكتب والجوال)، وتحديث نصوص `stock-reconciliation-template.tsx` | تم ✅ |
| **E2** | حماية التكلفة والهامش في خادم تقارير المشتريات وتوحيد رمز العملة | إضافة `canViewReportCost` و`applyCostVisibility` في `purchases.functions.ts`، وحماية حقول التكلفة (`entered_unit_cost`, `inventory_cost`, `additional_costs`) عند عدم الصلاحية، واستبدال التكرار النصي `"ر.ي"` بثابت `BASE_CURRENCY_SYMBOL` في ملفات خادم التقارير والقوالب | تم ✅ |
| **E3** | إزالة بقايا الفرع الوهمي ومصدر `branches` غير الموجود | إزالة توليد `branch_id: "main"` و`branch_name: "الفرع الرئيسي"` من `sales.functions.ts`، وإزالة مصدر `branches` من `options.functions.ts` (لا يوجد جدول `branches`) | تم ✅ |
| **E4** | حذف المكوّنات اليتيمة غير المستخدمة في التقارير والكشوفات | حذف `src/components/statements/report-filter-menu.tsx` و`column-visibility-menu.tsx` و`account-insights.tsx` (0 استيراد فعلي في `src/`) | تم ✅ |
| **E5** | توحيد شريط الأدوات وحقل البحث ومنتقي الفترة في شاشة التسويات والجرد | تفعيل `showPeriod: true` (`PeriodControl` المشترك مع الكشوفات) و`showSearch: true` في `stock-reconciliation-template.tsx`، مزامنة الفترة والبحث مع الرابط (`useReportUrlState`)، وحذف حقلي `<input type="date">` الأصليين وحقل البحث المكرر | تم ✅ |
| **E6** | ضمان مطابقة الطباعة لكامل البيانات المفلترة وليس الصفحة الحالية فقط | إضافة أداة مساعدة `src/lib/reports/load-all-pages.ts` لجلب كل الصفحات عبر الخادم، وربط `loadFullExportPayload` في `detailed-table-template.tsx` و`grouped-ranking-template.tsx` و`daily-summary-template.tsx` و`chart-report-template.tsx` و`exceptions-template.tsx` (غير صحة المخزون) | تم ✅ |

---

## 3. عمل المهندس الثاني (نُفِّذ على نفس الفرع باستثناء توحيد شاشات المحاسبة المؤجّل)

### T1 — دمج مرتجعات المشتريات في الخادم (Node/TypeScript، لا SQL) — ✅ تم
- ربط `purchase_return_register` في `src/lib/reports/execution/purchases.functions.ts` لحساب صافي المشتريات بعد المرتجعات في خادم التطبيق بنفس أسلوب `sales.functions.ts`، مع خيار إظهار المرتجعات كعمود منفصل.

### T2 — إزالة محرّكات التصدير وقوالب الطباعة المكررة والمهجورة — ✅ تم (أُبقيت `lib/pdf.ts` و`lib/excel-export.ts` و`lib/statements/print.ts` و`custom-templates-store.ts` لاستخدامها خارج التقارير وللترحيل)
- حذف `src/lib/reports/export/csv-engine.ts` و`chunked-export.ts` و`excel-engine.ts` وتصديرها من `export/index.ts` (وتحديث `test:report-export-engine` و`package.json`) بعد التأكد النهائي من عدم الحاجة لتصدير Excel/CSV في التقارير.
- حذف محرّك الطباعة القديم `src/lib/print/report-print.ts` وملف `src/lib/reports/reports-export.ts` المعتمد عليه، وتحديث `src/lib/reports/__tests__/reports-export.test.ts` للتركيز على قالب الطباعة الموحّد `luxury-document.ts` + `src/lib/reports/export/print-engine.ts` فقط.
- تنظيف `src/lib/reports/custom-templates-store.ts` (التخزين القديم في `localStorage`) بعد التأكد من اكتمال ترحيل المستخدمين إلى جدول `saved_reports` على الخادم.
- توحيد ما تبقى من دوال طباعة منفصلة في `src/lib/statements/print.ts` و`src/lib/pdf.ts` و`src/lib/excel-export.ts` خلف واجهة طباعة موحّدة واحدة عند استخدامها في شاشات التقارير/الكشوفات.

### T3 — استكمال توحيد شاشات التقارير (توحيد شاشات المحاسبة: ⏸️ مؤجّل بطلب المستخدم)
- إضافة خصائص اختيارية في `PeriodControl` (`src/components/ui/period-control.tsx`):
  - وضع تاريخ واحد `asOf` لتقارير الأرصدة وتقييم المخزون وأعمار الذمم كما في تاريخ.
  - وضع مقارنة مخصصة `customPrevious`.
- نقل بقية الفلاتر اليدوية (`<select>`) داخل `stock-reconciliation-template.tsx` إلى `RecordsFilterPanel` الموحّد، ومراجعة `supplier-item-movement-template.tsx` و`movement-statement-template.tsx` لضمان تطابق الشكل والسلوك.
- **مؤجّل بطلب المستخدم:** نقل شاشات المحاسبة المنفصلة (`_app.trial-balance.tsx`، `_app.balance-sheet.tsx`، `_app.income-statement.tsx`، `_app.general-ledger.tsx`) إلى `ReportLayout` + `ReportToolbar` + `PeriodControl` + `ReportDataTable`.
- دمج طلب بطاقات المؤشرات (`use-report-kpis.ts`) مع استجابة التقرير الأساسية لضمان صدور الرقم من نفس اللقطة ومنع الطلبات المكررة.
- مراجعة دمج المسارات الستة (`_app.reports.*.tsx`) في مسار ديناميكي `/reports/$domain` أو إبقائها أغلفة خفيفة، وحذف أي بقايا غير مستخدمة بعد الدمج.

### T4 — تصحيح التقارير ذات الأسماء القديمة والعملة الديناميكية — ✅ تم
- تصحيح أو توحيد `rep-suppliers-payables` ليحسب المستحقات الفعلية من دفتر المورد والسداد والمرتجعات (بدل قراءته الحالية من `purchase_register` فقط) أو دمجه بـ `rep-suppliers-balances`.
- تصحيح `rep-customers-sales-turnover` ليجمع المتحصلات الفعلية من `customer_payments`/السندات لا من `paid_amount` على الفاتورة فقط، وتوضيح علاقته مع `rep-customers-balances` و`rep-customers-receipts`.
- قراءة رمز العملة ديناميكيًا في خادم التقارير من إعدادات المنشأة بدل الثابت `BASE_CURRENCY_SYMBOL`.
- إزالة تعريف `rep-sales-branch` من `registry/index.ts` و`groupby-registry.ts` (أو إبقائه مخفيًا حتى يُنشأ جدول فروع حقيقي في قاعدة البيانات).

### T5 — استكمال التقارير الناقصة من الفهرس (في الخادم، لا في SQL) — ✅ تم (5 تقارير تحليلية: الكاشير، تحليل المرتجعات، الأصناف الخاسرة، الساعات، أسعار الشراء؛ والباقي المتقدم في مرحلة لاحقة)
- **المبيعات:** المبيعات حسب الكاشير، تحليل المرتجعات حسب السبب والصنف والعميل، تقرير مستقل للأصناف المباعة بخسارة، والخريطة الحرارية حسب الساعة ويوم الأسبوع.
- **المشتريات:** تحليل أسعار الشراء (آخر/أدنى/أعلى/متوسط/نسبة تغيّر)، وتقرير التكاليف الإضافية (`Landed cost`).
- **المخزون:** أعمار المخزون والدفعات (`product_batches`)، وأرصدة وتقييم المخزون «كما في تاريخ».
- **الخزينة والمصروفات:** حركة الصناديق والبنوك، إقفال الصندوق اليومي حسب الكاشير، وضم تقارير المصروفات والمسحوبات الشخصية (`src/functions/reports/expense-reads.ts`) إلى فهرس التقارير.
- **الرقابة والضرائب:** الإقرار الضريبي، وتقرير مطابقة التقارير مع القيود المحاسبية.

### T6 — اختبارات المطابقة والقبول — ✅ تم (`engineer2-reports.test.ts` + تمرير `line-economics` و`report-period` و`report-kpis` و`calculation-rules`)
- مطابقة صافي المبيعات والمشتريات في الخادم مع رؤوس الفواتير والمرتجعات لنفس الفترة بتوقيت المنشأة (`Asia/Aden` UTC+3).
- ثبات الإجمالي عند تغيير الصفحة وحجمها والترتيب، ومطابقة إجماليات الطباعة للشاشة.
- التحقق الآلي من صلاحية التكلفة في تقارير المبيعات والمشتريات والمخزون والجرد.
- التأكد من خلو التقارير من النصوص الإنجليزية ومن أي استيراد لبيانات تجريبية.

### T7 — ميزات التميّز (اختياري بعد الإغلاق)
- تقرير افتراضي لكل دور وظيفي.
- جدولة إرسال التقارير (بريد/واتساب).
- تنبيهات من تقارير الاستثناءات في لوحة التحكم.
- تحليل ABC للأصناف (موجود للعملاء حاليًا فقط).
