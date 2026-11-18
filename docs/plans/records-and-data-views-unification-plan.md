# خطة توحيد وتحسين واجهات السجلات والبيانات في Vortex ERP

> **نوع الوثيقة:** خطة تدقيق ومعمارية وتنفيذ مرحلي — لا تنفذ التعديلات ضمن إعداد هذه الوثيقة.  
> **تاريخ المراجعة:** 2026-11-16  
> **نطاق فحص المصدر:** مستودع `h:\em\market-hub`، ملفات مسارات `src/routes/_app*.tsx`، المكونات المشتركة، بعض تطبيقات الصفحات، Server Functions وقرارات البنية الموثقة.  
> **حالة Git وقت الفحص:** يوجد تعديل سابق/خارجي غير متعلق بهذه المهمة في `src/routeTree.gen.ts` (`M`). لم ألمسه.  
> **قاعدة مهمة:** أرقام الأسطر أدناه هي مراجع للمراجعة الحالية وقد تتغير مع تغييرات المصدر.

---

## 1. الملخص التنفيذي

المشروع يحتوي بالفعل على نواة مشتركة مهمة: `RecordsToolbar` و`TableToolbar`، و`SearchInput`، ولوحات `RecordsFilterPanel` و`RecordsSortPanel`، و`QuickFilterBar`، و`RecordsView` و`DataTable`، و`VortexMetricCard`، و`usePersistedViewMode`. هذه المكونات تخدم شاشات متعددة، لكن الاتساق ما زال جزئيًا:

- يوجد **مساران متوازيان لشريط الأدوات** بعقود وسلوك تركيب متقاربين لكن غير متطابقين؛ بعض الصفحات تستخدم `RecordsToolbar` وبعضها `TableToolbar`، وبعضها يبني شريطًا خاصًا.
- `RecordsView` يغطي البطاقات/القائمة/الجدول، لكنه ليس مستخدمًا على نطاق كل شاشات السجلات. المنتجات والمشتريات والتحويلات وبعض شاشات المطحنة تحتوي عروضًا يدوية أو جداول مباشرة؛ كما أن شاشة العملاء تحيط `RecordsView` بتركيب خاص.
- الاسم `ListPage` مضلل نسبيًا بالنسبة للهدف: المكون يركب `DataTable` وشريطًا فقط، ولا يملك عقود البطاقات/القائمة، ولا توجد له استخدامات route JSX مؤكدة في جرد المصدر.
- توجد قوائم تستخدم Supabase مباشرة داخل route مع تحميل محدود أو صفحـي، ثم تبحث/تفلتر/ترتب محليًا. بعضها يحمل 1000 سجل كحد، وبعضها صفحات 50 سجلًا؛ لذلك `filtered.length` قد يعني عدد ما هو محمل فقط، وليس المطابق على مستوى كامل قاعدة البيانات.
- بعض الشاشات تجمع مؤشرات عبر دوال/استعلامات خادمية (مثل KPI الدفعات)، وأخرى تحسبها من البيانات المحملة. في المنتجات، `productCount` خادمي لكن عدادات الحالة والحد الأدنى من الصفوف المحملة. وفي العملاء/الموردين توجد مؤشرات مالية تعتمد دفاتر أو بيانات مشتقة؛ يجب فحص مصدر الحقيقة لكل KPI بدل افتراض أن كل مؤشر يمكن جمعه من صفوف الشاشة.
- `DataTable` لديه آلية رأس منفصل متزامن أفقيًا على الجداول القابلة للتمرير وقياس عرض الرأس بـ`ResizeObserver`؛ هذا حل موجود ومقصود ويجب اختباره وتحسينه لا استبداله بهوامش محلية. مكوّن الجدول نفسه يرسم الرأس والصفوف من `visibleColumns` و`<table>/<thead>/<tbody>`، وهو أساس صحيح للمحاذاة، لكن رؤوسًا منفصلة/أغلفة overflow وأعمدة مخفية وأعمدة sticky تحتاج اختبارات تكامل فعلية.
- بعض الشاشات تستخدم تفاصيل جانبية/حوارية بصورة صحيحة، لكن تفاصيل الفواتير تُحمّل بنودًا عند الفتح، بعض تفاصيل السجلات مبنية كـoverlay يدوي، وبعض الصفوف لا تملك `onRowClick` أو لها أفعال خاصة. يجب التفريق بين فتح التفاصيل وإجراء المجال.
- `sticky` موجود في `TableToolbar`، وفي `DataTable` قياس ارتفاع toolbar لحساب موضع header؛ لكن ليست كل الشاشات تستخدمه، وبعضها يضع عناصر أو مؤشرات بين رأس الصفحة والشريط، وبعض الشرائح اليدوية لا تشارك بالضرورة في سطح sticky نفسه. يجب توحيد حدود sticky وارتفاعه وسياق التمرير على مستوى صفحة السجلات.
- hook حفظ وضع العرض يحفظ في `localStorage` بمفتاح الشاشة `vortex_view_mode:<screen>` بلا نطاق مستخدم/شركة، ويتحقق من القيم؛ يلزم اختبار تبديل الحساب على الجهاز المشترك. توجد شاشات لا تستخدمه أو تفرض قائمة أوضاع خاصة.

### النتيجة المستهدفة

إنشاء **هيكل تركيبي مرن واحد لصفحات السجلات** (الاسم النهائي قرار مرحلة P0؛ تطوير `RecordsView`/`ListPage` أو مكوّن مركب مقترح) يثبت مواقع المناطق المشتركة، ويوحد الشريط والحالات وطرق العرض والتفاعل والتمرير، مع slots/renderer/configuration لتفاصيل المجال وإجراءاته وأعمدته. تبقى الاستعلامات، الصلاحيات، تعريف المقاييس، ومعنى الفلاتر في طبقة المجال/الصفحة أو Server Functions المعتمدة؛ لا يوضع منطق DB داخل مكون UI.

لا توصي الخطة بتحويل كل استعلام تلقائيًا إلى Server Function جديدة أو إضافة فهارس تخمينية؛ قرارات النقل والفهارس تأتي بعد جرد كميات البيانات والاستعلامات والصلاحيات والمخطط واختبارات RLS، وبما يتوافق مع ADRs الحالية.

---

## 2. أهداف المشروع والنتيجة القابلة للقياس

1. كل شاشة سجل تتبع ترتيبًا مرجعيًا لمناطق الصفحة؛ يمكن غياب منطقة غير لازمة أو إضافة إجراء شاشة عبر slot معروف دون تغيير مكان المناطق القياسية.
2. الشريط، البحث، شرائح الفلاتر، زر الإجراء الرئيسي والثانوي لها design tokens وأنماط responsive مشتركة.
3. Cards/List/Table التي تدعمها الشاشة تستخدم حالة بيانات واحدة، وصلاحيات وأفعالًا موحدة، وحالات تحميل/فراغ/خطأ موحدة، مع renderers خاصة بكل كيان.
4. البحث/الفلترة/الترتيب/العدادات تعلن بدقة نطاقها: مجموعة كاملة خادمية أو نتائج محملة محليًا؛ لا تخلط `totalCount` و`filteredCount` و`loadedCount`.
5. أدوات التحكم مثبتة ضمن scroll ancestor الصحيح؛ رأس الجدول يظهر تحته مباشرة فقط في وضع الجدول، مع RTL وscroll أفقي بلا تداخل.
6. النقر على جسم السجل يتبع سياسة واضحة؛ الأفعال الداخلية مستقلة ولا تفتح تفاصيل أو تنفذ فعلًا بالخطأ.
7. الجداول ترسم الرأس والصفوف من تعريف أعمدة واحد، ولا تفقد المحاذاة عند إخفاء الأعمدة أو تغيير breakpoint أو التمرير.
8. حفظ تفضيلات العرض معزول حسب الشاشة وهوية المستخدم المناسبة، مع fallback آمن عند تعذر التخزين.
9. لا حذف ولا تعطيل لعمليات الأعمال الحالية أو حدود الصلاحيات وRLS أو التصدير والطباعة والعمليات المالية.

### مقاييس قبول عامة (تحدد baseline في P0)

- 100% من صفحات السجلات في جرد النطاق لها تصنيف موثق (مشتركة/مخصصة/استثناء وظيفي/غير سجل).
- 100% من أعداد النتائج المعروضة موصوفة في العقد بوصفها إجماليًا أو نتائج مطابقة أو صفوفًا محملة.
- لا توجد أخطاء تطابق Header/Body في مجموعة اختبارات DataTable التي تغطي 1 و2 و10 أعمدة، أعمدة مخفية، محتوى طويل، RTL والتمرير.
- صفر تداخل أو اختفاء في اختبارات sticky للـtoolbar والشرائح ورأس الجدول على desktop/mobile لكل scroll containers المرجعية.
- كل إجراء سجل داخلي يمر باختبار يثبت عدم انتشار click إلى الصف.
- كل شاشة مستهدفة لا تعلن عرضًا غير مدعوم، ولا تعرض KPI محليًا على أنه إجمالي خادمي.

---

## 3. الوضع الحالي والبنية التقنية المكتشفة

### 3.1 المنصة وحدود البنية الخلفية

- `package.json`: React 19، TanStack Start/Router، TanStack Query 5، Supabase JS، Kysely و`pg`، Tailwind 4. يوجد lint باسم `npm run lint`.
- `docs/architecture/adr/ADR-001-backend-in-tanstack-start.md`: قرار معتمد بأن Backend الداخلي يستخدم `createServerFn` بطبقات، وأن route/component لا يستدعي DB/RPC مباشرة حسب القواعد المعمارية المستهدفة.
- `ADR-004-database-access-kysely.md`: Kysely + `pg` في طبقة infrastructure؛ Supabase-js يبقى للـAuth/Storage وقراءات REST بسيطة أثناء الانتقال، ولا SQL خارج infrastructure.
- `ADR-005-authorization.md`: authorization في Backend وRLS طبقة دفاع ثانية.
- `ADR-006-testing-strategy.md`: اختبار domain/use case، التكامل، التكافؤ، وقبول SQL.
- رغم قرارات ADR، صفحات السجلات التي فُحصت ما زالت تحتوي استدعاءات `supabase.from(...)` في routes. هذا اختلاف بين الاتجاه المعماري المعتمد والتنفيذ المرئي حاليًا؛ خطة نقل الاستعلامات تحتاج تنسيقًا مع migration المشروع الأوسع، لا إنشاء مسار backend موازٍ.

### 3.2 المكونات المشتركة المستخدمة فعليًا

| المجال                 | الملف/المكون                                                                                    | ما ثبت من الكود                                                                                                                                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| شريط سجلات             | `src/components/ui/records-toolbar.tsx`                                                         | Search + filter action + sort action + view toggle + column picker + chips + action/end slots. يتيح sticky افتراضيًا ويضع children بعد صف الأدوات.                                                            |
| شريط أقدم/مختلف العقد  | `src/components/ui/table-toolbar.tsx`                                                           | Search + filter/sort panels + active filter chips + viewToggle/action/end + children. `sticky` اختياري وافتراضيه false. مفيد حاليًا في عدة صفحات.                                                             |
| البحث                  | `src/components/ui/search-input.tsx`                                                            | debounce اختياري؛ default size md (36px)، slash shortcut اختياري، voice افتراضيًا مفعّل، count suffix، clear/Escape.                                                                                          |
| بحث Vortex مستقل       | `src/components/vortex-ui/inputs/vortex-search-input.tsx`                                       | موجود ومستخدم في شاشات أخرى، منها المطحنة؛ لا يجوز حذفه دون حصر عقوده ومستخدميه.                                                                                                                              |
| لوحات الفلترة/الترتيب  | `src/components/ui/records-panels.tsx`                                                          | draft ثم Apply، reset، section controls، select few options كشرائح وإلا dropdown؛ يدعم date/text/boolean.                                                                                                     |
| فلاتر سريعة            | `src/components/ui/quick-filter-bar.tsx`                                                        | radio-like chips بألوان semantic/counts؛ presentation فقط والحالة عند caller. ليس كل route يستخدمه.                                                                                                           |
| تبديل العرض            | `src/components/ui/records-view-toggle.tsx`                                                     | زر دائري size-9 يدوّر على modes؛ يمكن تقييد modes.                                                                                                                                                            |
| scaffold العرض         | `src/components/ui/records-view.tsx`                                                            | cards/list/table مع renderers، حالات، pagination/empty/error، ويحيط الجدول بـ`panel-elevated`.                                                                                                                |
| الجدول                 | `src/components/ui/data-table.tsx`                                                              | جدول HTML دلالي؛ visibleColumns مشتركة للـhead/body؛ sort، hidden/hideBelow، minWidth، horizontal scroll، detached sticky header عند وجود scroll/minWidth، infinite loading.                                  |
| ListPage وSummaryStrip | `src/components/ui/list-page.tsx`                                                               | يركب Summary + DataTable مع TableToolbar؛ **لا JSX استعمال لـ`<ListPage>` في routes عند البحث الحالي**. `SummaryStrip` جزء من الملف ولا استخدام له ظاهر في app routes. لا يفترض أنه أساس مكتمل للثلاثة أوضاع. |
| بطاقات KPI             | `src/components/vortex-ui/finance/vortex-metric-card.tsx`                                       | responsive card formatter، tone/type/currency/trend/onClick. حساب البيانات ومساحة الشبكة عند المستهلك.                                                                                                        |
| عرض الأعمدة            | `src/components/ui/records-column-picker.tsx` و`src/lib/records/column-registry.ts`             | عمود visibility registry/picker مستخدم في بعض الشاشات؛ يجب تضمين الأذونات وترتيب الأعمدة إن كان مدعومًا بعد المراجعة.                                                                                         |
| حفظ العرض              | `src/hooks/use-persisted-view-mode.ts`                                                          | `localStorage`, key `vortex_view_mode:<screen>`, cards/list/table؛ ليس نطاق مستخدم أو شركة حاليًا.                                                                                                            |
| حالات السجل            | `src/components/ui/records-states.tsx`, `src/components/ui/connection.tsx`                      | `RecordsSkeleton`, `RecordsEmpty`, `QueryErrorState`, refresh states، تستخدمها بعض الأسطح المشتركة وبعض الشاشات على نحو مخصص.                                                                                 |
| تصميم الحقول/السطوح    | `src/design/styles.ts`, `src/styles.css`                                                        | `fieldSize`, surface recipes، `panel-elevated` utility والمتغيرات المركزية؛ عدة صفحات ما تزال تستخدم Tailwind literals.                                                                                       |
| تفاصيل                 | مكونات `Sheet`, `Dialog`, `VortexDrawerDialog`, `VortexFilterSheet` ومكونات المجال              | يوجد أكثر من shell؛ التفاصيل نفسها غالبًا مجالّية، وبعض overlay يدوي. يحتاج جرد route كامل قبل تصميم shell موحد.                                                                                              |
| Query cache/realtime   | `src/router.tsx`, `src/lib/realtime.ts`, key factories في `src/lib/query-keys.ts` ونظائر المجال | TanStack Query وRealtime مستخدمان في الشاشات؛ ليست كل الاستعلامات keyed/paged/aggregated بطريقة موحدة.                                                                                                        |

### 3.3 أرقام جرد استعمال JSX من البحث الحالي

الأرقام أدناه هي **عدد نتائج/استخدامات JSX التي أعادها البحث في `src/routes/_app.*.tsx`**، وليست عدد الشاشات أو عدد الظهورات النهائي بعد قراءة imports/branches:

| النمط                                 | نتائج الاستخدام الحالية | ملاحظة                                                                                                 |
| ------------------------------------- | ----------------------: | ------------------------------------------------------------------------------------------------------ |
| `RecordsToolbar` و`TableToolbar` معًا |                      21 | يشمل أشرطة متعددة داخل الصفحة، مثل أداة اختيار المنتج داخل المشتريات؛ ليس عدد الصفحات.                 |
| `<RecordsView>`                       |                      31 | وجوده لا يعني أن كل عروض الصفحة تستخدمه؛ بعض الصفحات تمزج معه عرضًا يدويًا.                            |
| `<DataTable>`                         |                      36 | قد يكون استعمالًا أساسيًا أو جدول اختيار داخل Dialog/Drawer.                                           |
| `<VortexMetricCard>`                  |                      69 | occurrences في routes؛ قد تتكرر بطاقات متعددة بالصفحة.                                                 |
| `<QuickFilterBar>`                    |                       9 | لا يشمل الشرائح اليدوية المتكررة.                                                                      |
| `<VortexSearchInput>`                 |                       5 | بعض هذه الاستخدامات خارج صفحات السجلات المركزية.                                                       |
| `<ListPage>`                          |                       0 | لا استخدام JSX في routes ضمن البحث الحالي؛ يحتاج تأكيد imports غير المباشرة قبل تقرير deprecation.     |
| ملفات `_app*.tsx`                     |                  نحو 77 | قد تتضمن صفحات ليست قوائم سجلات؛ نطاق الخطة الأساسي هو routes التشغيلية أدناه، مع استكمال الجرد في P0. |

> ليست أعداد JSX بديلًا عن مصفوفة الشاشة؛ البحث في النص قد يعد استخدامًا فرعيًا مرتين أو يفوّت wrapper غير مباشر. استخدم مصفوفة الخطط في §5، وأكمل التحقق آليًا في P0 قبل التنفيذ.

---

## 4. المشكلات والأسباب الجذرية المكتشفة

| الأولوية | المشكلة / السبب الجذري                                               | دليل ملموس من المصدر                                                                   | الأثر / ما يجب التحقق منه                                                                                            |
| -------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| P0       | لا يوجد سجل حالي authoritative لكل شاشة، وعقود Toolbar متعددة.       | `RecordsToolbar` و`TableToolbar` كلاهما موجودان ولهما props/دعم children/action مختلف. | قرارات توحيد بلا inventory قد تكسر شاشات داخلية غير واضحة الاستخدام. أنشئ جرد imports/JSX وsubroutes وdialogs أولًا. |
| P0       | توجيه Backend المعتمد لا يتطابق مع routes التي تجلب Supabase مباشرة. | ADR-001 يمنع DB في route/component مستهدفًا؛ `customers` يستخدم `supabase.from(        |
customers")`, `suppliers` `limit(1000)`, product/invoice `useInfiniteQuery`, inventory page enrichment. | يلزم تحديد نطاق كل ترحيل مع Backend الفريق القائم وownership للـrepositories؛ لا ننشئ Server Function واحدة ضخمة للقراءة. |
| P1 | `RecordsView` لا يمثل الحد المستخدم في كل شاشة، و`ListPage` حاليًا table-only وغير مستخدم. | المنتجات تعرض cards/list يدويًا مع DataTable مباشر؛ التحويلات كذلك؛ `ListPage` يعرض `DataTable` فقط. | لن تنتشر إصلاحات العرض إلى markup المخصص؛ ويصعب اختبار العناصر. حدد scaffold واحدًا، ثم migrate تدريجيًا. |
| P1 | العداد/النطاق غير موحد في العقود. | `RecordsToolbar` يقول result count match؛ `TableToolbar` يدعم `countMode` و`loadedCount`؛ صفحات تمرر `rows.length` أو `filtered.length`. المنتجات تستخدم count DB للكل وعدّادات أخرى للصفحات المحملة. | التباس للمستخدم وقد يقرر بناءً على أرقام غير كاملة. افصل counts typed وأعدّادات الـquery. |
| P1 | Local search/filter/sort فوق بيانات مقيدة/صفحات يمكن أن تكون غير مكتملة. | العملاء `limit(1000)` و`.select("*")`; الموردون `.limit(1000)`؛ المنتجات/invoices pages من 50 ثم فلترة داخل الذاكرة؛ `inventory` paginates item IDs ثم builds fuzzy index على loaded rows؛ `settlements` يبني options من `data`. | قد لا يجد السجل خارج حد/الصفحات، وقد توحي النتيجة بأنها شاملة. لكل شاشة قرر server/local مع scope واضح. |
| P1 | مؤشرات KPI قد تحسب scope مختلفًا عن اسمها أو عن شرائح الفلاتر. | المنتجات counts active/inactive/min stock من `products` المحملة، الكلي `productCount` من DB. الموردون count مبني rows حتى 1000 مع totals ledger. المخزون valuation يحمل cost rows `.limit(3000)` ويجمع مع positions. batches يستعمل `getBatchKpisFn` ثم fallback محلي. | يجب التحقق من cutoff، الشركة/الفرع/المستودع والعملة/التاريخ وpermissions؛ لا تعتبر الأرقام خاطئة قطعًا دون إثبات total scope. |
| P1 | تعريف فلتر واحد قد يختلف بين الاسم والمعيار. | products `has_min_stock`/label «له حد أدنى» يتحقق من `min_stock>0` لا من stock available؛ inventory يحسب state من `qtyFor` وmin؛ `batches` له KPI خادمي مع fallback rows. | وصف غير دقيق يعرض مفهومين مختلفين. عرّف المجال واستعمل quantity + warehouse scope إن كان المقصود low stock. |
| P1 | sticky لا يشمل بالضرورة المنطقة المرئية الكاملة في كل صفحة، و`RecordsToolbar` sticky افتراضيًا قد يكون مستقلًا عن `TableToolbar` sticky. | `DataTable` يقيس toolbar خاصًا داخل `DataTable` فقط عبر ResizeObserver؛ `RecordsView` يمرر الجدول بلا toolbar، لذا لا يرى DataTable شريط الصفحة؛ `TableToolbar` يستخدم sticky top-0 في مكان مستقل؛ `RecordsToolbar` sticky true. | جدول داخل `RecordsView` مع toolbar خارجه قد يحسب رأسه بلا ارتفاع شريط الصفحة؛ اختبر stack الفعلي. وجود sticky class لا يثبت بقاء جميع chips والرأس. |
| P1 | رأس الجدول المنفصل يكرر TableHead كعنصر DOM، ويحاذي عبر قياس widths والتزامن. | `data-table.tsx` 542-568 يخلق detached sticky header عندما `horizontalScroll || minWidth`، و`ResizeObserver` يقيس body head (حوالي 382-448)، ويزامن scroll. | خطأ عرض، أعمدة مخفية، sticky cells، fonts/resize/RTL قد يسبب فرق عرض؛ جذر المحاذاة ليس مثبتًا كخلل عام. يلزم اختبار DOM وvisual على DataTable نفسه وتثبيت head/body definition. |
| P1 | Parent وDataTable قد يملكان فرزًا مزدوجًا أو مصدرين للفرز. | DataTable يرتب rows داخليًا عبر `sort`; بعض routes ترتب `sortedRows` مسبقًا وتعيد تمرير sort؛ customers/suppliers/sales/purchases تفصل preset عن header sort. | ترتيب غير متوقع، duplicate CPU، header لا يعكس preset. عين مالكًا واحدًا وcontract يربط preset بالعمود. |
| P1 | سلوك row click غير متكافئ، مع حماية متفاوتة من nested controls. | `DataTable` يضع onClick على `<tr>`؛ `RecordsView.RecordActivation` ينفذ keyboard فقط إذا target=currentTarget؛ بعض cards تضع onClick بنفسها رغم wrapper؛ `milling.records` المثال يكرر click في parent والrenderer؛ supplier/customer renderers تنفذ actions. | قد تفتح التفاصيل مرتين أو لا تفتح، والأفعال قد تتسرب للصف. اختبر لكل renderer؛ اجعل التفعيل في owner واحد. |
| P1 | النقر على السجل لا يحمل قاعدة واحدة للفصل بين detail/action/navigation. | `settlements` لديه نافذة تفاصيل يدوية من اليمين (تعليق السطر 874+) بينما المطلوب UX مفضل يسار؛ الفواتير تحمل lines عند الفتح؛ `milling.customer-statement` له history modal وعمليات طحن/تسليم؛ بعض rows قد تنقل لشاشة. | توحيد shell فقط، لا توحيد مستوى workflow. صنف detail surface حسب aggregate/operation واحتفظ بإجراءات الصف مستقلة. |
| P1 | التجميعات والـjoins قد تزيد طلبات الصفحة أو تنفذ client aggregation على حدود مقيدة. | products إثراء page requests category/unit/brand؛ inventory عدة reads per page (product meta, positions, UOM)؛ sales details on open؛ suppliers/customer balance عبر debt index/ledger؛ settlements يجلب profiles إضافيًا. | لا يوجد دليل كافٍ على N+1 في كل الحالات؛ قس network/query plan ودمج/تأجيل enrichment فقط عند قياس أو فهم semantics. |
| P2 | quick filters مدمجة بدرجات متفاوتة، وبعضها manual أو KPI clickable بدل شريحة موحدة. | `customers` و`suppliers` تصنع chips من markup محلي؛ `milling.records` يصنع tabs؛ products/batches/transfers/debts تستخدم QuickFilterBar؛ بعض KPI cards تغير filter. | active counts/clear all لا تشمل دائمًا جميع أنواع الحالة. أنشئ filter state descriptor مشتركًا لا يفرض المظهر/المنطق على كل الشاشة. |
| P2 | responsive/reorder action layout يختلف ويعتمد على أخفاء end actions. | Toolbar يضع `end` ضمن `hidden ... xl:flex` في `RecordsToolbar` أو `hidden ... lg:flex` في `TableToolbar`; مكونات add تختلف بحجم/موضع؛ grid cards مختلفة. | بعض الإجراءات قد تختفي على الهاتف بلا بديل. وثّق responsive priority/actions overflow menu وقم باختبارات viewport. |
| P2 | تفاصيل العرض للبطاقات والقوائم متكررة ومتحررة من معيار shell واحد. | المنتجات/transfers لها markup خاص؛ الموردون لديهم `SupplierCard`/`SupplierListRow` مع `RecordsView`; settlement/batches لها renderers typed. | يجب توحيد غلاف التفاعل والحاويات فقط، لا محتوى المجال. |
| P2 | حالات تحميل/خطأ/empty متضاربة بين أطر مشتركة ومسارات مخصصة. | `RecordsView` يدعم QueryError/Empty/Skeleton؛ products يعالج error بسلوك مختلف؛ بعض routes تعتمد `toast` وتستمر بيانات empty، و`ListPage` يمرر error إلى DataTable. | التمييز بين initial error، refresh error مع بيانات، empty data، no matches ضروري؛ لا تفقد retry state. |
| P2 | حفظ العرض ليس موحدًا للمستخدم أو كل الصفحات. | hook يخزن per-screen فقط في localStorage؛ `opening-balances` useState table؛ routes تستخدم hooks متفاوتة وmodes محدودة. | على جهاز مستخدم مشترك، اختيار العرض يمكن أن ينتقل بين المستخدمين؛ SSR/storage failures وscreen key migration مطلوبة. |
| P2 | إمكانية الوصول غير متكافئة. | `RecordsView` يضيف role=button لrenderer، بينما renderer يمكن أن يحتوي role/button إضافيًا؛ `VortexMetricCard` clickable div له `role=button`, لكن لا يظهر في الجزء المقروء keyboard handler؛ `QuickFilterBar` radio roles دون roving arrow behavior ظاهر. | اختبر semantics، Space/Enter، focus return للdrawer، nested actions؛ لا تضف wrappers تخلق عناصر تفاعلية متداخلة. |
| P3 | Design tokens موجودة لكنها لا تغطي بالضرورة slots/layout، وكثير من المسافات literals. | `src/design/styles.ts` فيها `fieldSize` و`surface`; `.panel-elevated` في styles.css؛ route classes صريحة متعددة. | أضف tokens فقط للقيم المتكررة المثبتة؛ لا تستبدل اختلافات مجال لازمة بمتغير عالمي. |
| P3 | الأداء المرئي عند تراكم الصفحات غير معروف بلا قياس. | DataTable infinite appends pages؛ cards/list render جميع loaded rows؛ inventory indexes loaded rows. | لا تضف virtualization قبل profiling، وتحقق من طباعة/تحديد/RTL/keyboard إذا احتاجت. |

---

## 5. جرد الشاشات الفعلي (مستوى الفرز الأولي)
**مفتاح:** `RT` = RecordsToolbar، `TT` = TableToolbar، `RV` = RecordsView، `DT` = DataTable. «محلي/مقيد» يعني توجد معالجة محلية أو تحميل محدود ظاهر في route؛ لا يدعي أن الصفحة لا تستدعي خدمة أخرى. وصف التفاصيل مرشح جرد أولي يُستكمل بفحص بقية route/components قبل الترحيل.

| الشاشة / route | شريط الأدوات المستخدم | نوع البحث | طريقة الفلترة/الترتيب | مصدر البيانات | نوع العرض | التفاصيل/التفاعل | حالة التوحيد الأولية |
|---|---|---|---|---|---|---|---|
| المنتجات `src/routes/_app.products.tsx` | RT | fuzzy local فوق صفحات products؛ حقول name/name_ar/SKU/barcode | `applyFilters` وquick status وsort محلي | React Query `useInfiniteQuery` 50، Supabase route reads + count وlookups | بطاقات وقائمة custom؛ DataTable مباشر | Sheet تفاصيل المنتج؛ actions داخل البطاقة/جدول | جزئي؛ KPI counts بعضها من المحمل، لا RV في العرض الرئيسي؛ صفوف يدويًا |
| العملاء `src/routes/_app.customers.tsx` | TT | includes محلي في dataset | filter/search/sort محلي + quick chips يدوية | useQuery Supabase `select('*').limit(1000)`؛ debt index/ledger | RV، table/card/list | اختيار عميل + activity/collection state؛ details shell يفحص كاملًا | جزئي؛ سقف 1000، أدوات/شرائح manual، KPI بحاجة source audit |
| الموردون `src/routes/_app.suppliers.tsx` | TT | name/phone/email/address local | filter/sort محلي، quick chips manual | useQuery Supabase `select('*').limit(1000)`؛ supplier keys، realtime invalidate | RV؛ card/list components وcolumns | `selectedSupplier` وactivity؛ row click `openSupplier` | جزئي؛ KPIs على loaded rows/ledger semantics تحتاج تحقق |
| المبيعات `src/routes/_app.sales.tsx` | TT (وDataTable داخليًا من العرض) | stream 50 ثم client filters/search (تحقق بقية route) | preset + sort header منفصلان | `useInfiniteQuery` Supabase invoices range؛ count total منفصل | Cards/List/Table مع أجزاء custom حسب route | `openInvoice` يجلب lines lazy؛ print/collection منفصلة | جزئي؛ البحث المحلي على loaded stream، observer خاص، total vs match |
| المشتريات `src/routes/_app.purchases.tsx` | TT رئيسي + TT داخل منتقي المنتجات | query الشاشة/منتقي المنتج؛ يلزم التفريق | local state/filters؛ يراجع باقي route | تحميل يدوي أو React Query حسب أجزاء؛ قراءة items عند فتح detail | جدول أساسي مباشر ظاهر عند 1378؛ card/list يلزم تتبع | Invoice detail، items، print؛ dialog داخلي | استثناء مركب؛ للصفحة نفسها ولحوار منتقي المنتجات عقدان مختلفان |
| مرتجعات المبيعات `src/routes/_app.sales-returns.tsx` | TT | route-specific، يجب فحص query/controls | local/filters حسب بقية الملف | `useQuery`, Supabase، Server Fn لإنشاء المرتجع | RV حسب imports؛ columns | تفاصيل/عمليات مرتجع/طباعة | أكثر قربًا للمشترك؛ search scope/KPI/totals تحقق |
| مرتجعات المشتريات `src/routes/_app.purchase-returns.tsx` | TT | route-specific | local/server حسب query | route query؛ Supabase | RV | تفاصيل/إنشاء/طباعة حسب route | جزئي؛ يحتاج تدقيق counts/actions وserver filtering |
| المخزون `src/routes/_app.inventory.tsx` | TT | fuzzy local على rows المحملة | stock-state filters، warehouse/data filters، sort local | infinite query من item IDs؛ product/positions/UOM separate reads | RV / cards/list/table | الصفوف تعرض المخزون؛ detail/action تحقق route كاملًا | جزئي؛ البحث على loaded IDs؛ KPI valuation يحد المنتجات 3000 ويجمع client-side |
| الدفعات `src/routes/_app.batches.tsx` | TT | search local على rows | expiry/warehouse/date local، sort local | Query + `getBatchKpisFn` KPI مع fallback محلي | RV | batch dialogs/details حسب route | أفضل فصل KPI جزئيًا؛ الفلاتر/القائمة وحسابات fallback توثق |
| المستودعات `src/routes/_app.warehouses.tsx` | جرد JSX يستكمل؛ `RecordsView`/`DataTable` مستعملان في route | local name/code/address | local filter/sort/quick | `useQuery` قائمة warehouses بغير limit؛ realtime invalidate | RV / card-list-table components | edit/delete/default، detail حسب route | توحيد عرض جيد؛ business self-repair effect يحتاج عدم نقله إلى UI shared |
| التحويلات `src/routes/_app.transfers.tsx` | TT | query محلي على loaded pages غالبًا؛ تحقق موضع searched | quick/status filters وsort بالعميل | infinite query/range؛ pagination | Cards/List custom؛ DataTable مباشر | row/detail behavior يحتاج حسم؛ actions منفصلة | غير متسق؛ custom cards/list، `panel-elevated` table؛ KPI محلي من rows |
| التسويات/حركات المخزون `src/routes/_app.settlements.tsx` | TT | `.filter/includes` محلي على query data | خيارات filters تُشتق من `data`؛ date/status local | Supabase query + profiles enrichment؛ `canManageSettlement` gate | RV | overlay detail يدوي من اليمين؛ adjustment dialog إجراء منفصل | غير موحد في detail side/toolbar sticky؛ تأكد scope query وpermission |
| الخزينة `src/routes/_app.treasury.tsx` | TT (لا يظهر `sticky` في المقطع) | local filtering حسب query/filters؛ راجع كامل المسار | local state + entity filter | Queries متعددة للوعاء والحركة | RV؛ view modes محدودة `table/cards` | selected movement + panel details في route | استثناء مجال مقبول للأوعية؛ أدوات السجل قد تكون غير sticky، details تحتاج معيار |
| الأرصدة الافتتاحية `src/routes/_app.opening-balances.tsx` | RT | local (`searchQuery`) | kind/filters/sort local | route queries؛ عدة أنواع خطوط افتتاحية | RV؛ افتراضي table عبر useState وليس persisted hook | سجل متعدد المجالات/إجراءات opening | يجب تمييز شاشة إنشاء/تعديل عن list؛ لا تفرض KPI/action layout على workflow |
| الديون `src/routes/_app.debts.tsx` | RT | filteredRows local حسب route | filter + quick filters، sort local | debt overview/hook؛ detail fetch | RV | `openDetail`, `VortexCollectionSheet` | مشتركة نسبيًا؛ Clear All يجمع search/quick/advanced وهو سلوك مختلف صالح ليُعمم بوضوح |
| منتجات الأمانات/المطحنة `src/routes/_app.milling.products.tsx` | RT | local/mode-dependent | query/quick filters | DB/query حسب route | DataTable مباشر مع عروض أخرى مخصصة؛ لا يفترض RV | اختيار المنتج وعمليات domain | خليط custom/shared، كتالوج custody له semantic/permissions مستقلة |
| سجلات المطحنة `src/routes/_app.milling.records.tsx` | شريط خاص + `RecordsViewToggle` | `VortexSearchInput` ومقاييس/فلترة route | tabs يدوية، advanced sheet، server metrics جزئيًا | route-specific queries | RV لكن renderCard يضيف click ثانويًا | setSelectedRecord/detail/print/quick operation | غير موحد شريطيًا؛ خطر duplicate row click؛ KPI وتبويبات مجال |
| كشف أمانات عميل المطحنة `src/routes/_app.milling.customer-statement.tsx` | TT + QuickFilterBar | بحث route state | advanced filters + quick chips | Query hooks بحسب statement / outputs / customers | RV | History modal/Quick Milling/Delivery/print؛ actions عمليات مستقلة | تركيبة جيدة نسبيًا مع domain flows؛ يحتاج sticky/layout وscope كامل |
| الكتالوج `src/routes/_app.catalog.tsx` | RT | local على tab rows | tab-specific make filter في children؛ sort محلي | query حسب تبويب/metadata | RV مع `CatalogCard`/`CatalogListRow` | editor/delete/copy | مرن، لكن make filter ليس من active filter contract العام؛ query scope per-tab |
| POS / اختيار منتج في المبيعات `src/routes/_app.purchase-pos.tsx` وغيرها | RT/TT داخل overlays أو Dialogs | محلي في catalog المحمل غالبًا | فلترة تعتمد product picker | lookups/product cache/domain hooks | عرض picker/جدول/قائمة حسب المسار | اختيار سجل لا يعني detail؛ select-product action | استثناء وظيفي يجب فصله عن list-page shell؛ لا تفتح Drawer عند اختيار صنف |
| المصروفات `src/routes/_app.expenses.tsx` | يلزم فحص استعمال JSX الفعلي؛ ضمن نطاق البحث كمرشح | غير مثبت هنا | غير مثبت | route/queries لم يتم قراءة تفاصيله كاملة | لا يصنف قبل فحص | غير مثبت | P0: أكمل المصفوفة من imports/JSX ومكونات الشاشة قبل ترحيل |
| نتائج/كشوف وتقارير تشغيلية أخرى ضمن `src/routes/_app.*.tsx` | متفاوتة/قد لا تكون سجل CRUD | حسب الشاشة | حسب المجال | queries أو RPC/Server Functions | قد تكون جداول تقرير فقط | الصف قد يفتح source transaction أو تقرير | توسع النطاق بعد جرد آلي كامل؛ لا تفرض Record actions على تقرير/lookup |

### حدود الجرد
- جرى فحص استعمالات JSX للمكونات الرئيسية في routes، وقراءة تفصيلية لصفحات المنتجات، العملاء، الموردين، المبيعات، المشتريات، inventory، batches، warehouses، transfers، settlements، treasury، debts، opening balances، catalog، milling records وcustody statement ومقتطفات إضافية.
- لم تُقرأ كل 77 صفحة `_app*.tsx` من أولها إلى آخرها، ولا كل مكونات كل route أو كل dialog/picker. لذلك المصفوفة **جرد هندسي أولي موثق وليست شهادة أن كل الشاشات فُحصت سطرًا سطرًا**. P0-002 يتطلب إكمال الفحص الآلي واليدوي وملء جميع الحقول قبل اعتماد قائمة ترحيل نهائية.
- لا توجد قياسات من production، ولا تأكيد لاستعلامات `EXPLAIN ANALYZE`/indexes، ولا فحص شامل لمخطط RLS أو أدوار كل screen في هذه المراجعة؛ تُعامل كمهام/مخاطر يجب تحققها، لا نتائج مثبتة.

---

## 6. معايير التصميم والتخطيط الموحدة (Design Standards)
هذه معايير مرجعية تتبناها Tasks UI؛ ليست ادعاءً بأن كل قيمة حُسمت. في P0-003 تُراجع tokens الحالية والتباين ونقاط breakpoint، وتثبت الأرقام النهائيّة كـtokens/recipes بدل تكرار literals.

| المنطقة | القاعدة المستهدفة | مرونة الشاشة |
|---|---|---|
| Page Header | منطقة أعلى الصفحة: عنوان/وصف في طرف، primary action واضح في الطرف المقابل حسب RTL/LTR. الإجراء الرئيسي واحد، والثانوي/overflow بعده. | Slots `primaryAction`, `secondaryActions`, `headerEnd`; أي صفحة تضيف استيرادًا/تصديرًا/طباعة دون تغيير موضع العنوان. |
| Primary Actions | استعمال `PrimaryAction` أو Button variant/token قياسي: ارتفاع/حشو/أيقونة/خط/rounded/focus/disabled/loading موحد. لا ننسخ classes كل route. | النص والأيقونة والتأكيد/الصلاحية مسؤولية المجال. |
| Secondary Actions | button/icon-button tokens ذات ارتفاع touch target مناسب، أولوية أقل؛ على mobile تجميع الإجراءات الأقل استخدامًا في overflow بدل إخفائها بلا بديل. | export/import/refresh/print/custom actions slots مفتوحة. |
| Metric area | شبكة قياسية responsive، gap موحد، بطاقات `VortexMetricCard` حسب النوع، وتحديد clickable state accessible. العدد ليس لازمًا يكون نفسه. | عدد/محتوى/ترتيب البطاقة/نقرها optional؛ لا تفرض 4 KPI. |
| Search | `SearchInput` wrapper contract واحد، ارتفاع field size من `fieldSize`; عرض مرن، icon/clear/count؛ debounce فقط عند network query. `aria-label` وصيغة count واضحة. | search fields والـnormalizer يحددها domain query؛ local datasets الصغيرة مسموحة. |
| Toolbar | صف أدوات موحد order: search، filters، sort، view، columns/actions؛ ترتيب DOM/Bidi يختبر RTL. على الهاتف: إبقاء البحث وأدوات أساسية؛ الباقي wrap/overflow مدروس. | slots `beforeControls`, `quickFilters`, `actions`, `toolbarEnd`, `belowToolbar`. لا toolbar يعرف business fields. |
| Quick filters | radio/segmented chip recipe واحد، selected/unselected، badge digits، horizontal overflow، labels/accessibility. | عدد الشرائح، ألوان semantic، counts، exclusivity وسلوكها تحددها الصفحة. لا تشترط شريحة All إن كانت semantics مختلفة وتوثق. |
| Advanced filters | panel shared، draft/apply/reset، active criterion chips قابلة للإزالة، count على زر الفلتر. قِيم filter descriptors typed وليست SQL fragments. | controls/options/validation/date semantics من المجال. filter facets لا تُشتق من صفوف page إن كان ذلك يحد من options. |
| Cards | grid shell/spacing/interaction/state مشتركة؛ content `renderCard` خاص بالكيان؛ ترتيب قراءة عام هو الهوية ثم metadata ثم status/value/actions. | لا توحيد قسري للحقول أو تصميم card؛ supports modes فقط إذا renderer متوفر. |
| List | shell/row spacing, divider/focus/activation/actions قياسي؛ render row typed خاص بالكيان. | كثافة/حقول/secondary actions configuration معقولة. |
| Table | `DataTable` هو الجدول الأساسي؛ native table semantics، رأس/Body من `visibleColumns` نفسه، widths/visibility مشتركة، `scope=col`, sort labels، numeric alignment/end + `dir=ltr` عند القيم التي تتطلب ذلك. | الأعمدة خاصة بالشاشة، قابلة للترتيب/الإخفاء/الفرز عبر definitions، بما فيها actions/permission gating. |
| Sticky controls | sticky shell واحد يملك toolbar والشرائح، top offset موثق من scroll container، measured height CSS variable عند تغير wrapping. Header table top = measured stack height. | تعطيل sticky مسموح لتطبيق embedded/overlay أو workflow محدد مع توثيق. |
| Details surface | Drawer/Sheet مرجعي يحدد side وفق locale/قرار تجربة المنتج (الطلب الحالي يرجّح الجهة اليسرى كما في النظام، لكنه يجب أن يعمل RTL بلا تناقض). focus trap/restore, Escape, scroll lock, title, close button. | route-level full detail أو domain modal مقبول إذا workflow معقد/إجراء؛ موثق في interaction registry. |
| Empty | Empty state موحد بصريًا، يميز «لا توجد سجلات» عن «لا تطابق المعايير»، slot icon/text/action. |
| Loading | skeleton أولي مناسب mode، inline refreshing يبقي البيانات، load-more منفصل، لا spinner مكان الصفحة كاملة بلا داع. |
| Error | خطأ أولي مستقل عن background refresh error، retry يحافظ query state/rows حيث آمن، رسائل مترجمة بلا تسريب تفاصيل DB. |
| Responsive | targets xs/sm/md/lg/2xl من breakpoints الحالية؛ no hidden-only action; table strategy يختبر scroll/min-width, controls do not cover shell. |
| Design tokens | استخدم `src/design/styles.ts` وCSS variables (`--surface-elevated`, `--radius-panel`, `--shadow-panel`) عند مناسبتها؛ اقترح tokens جديدة فقط لقيمة متكررة موثقة. `panel-elevated` سطح بصري لا component/behavior. |

### تخطيط صفحات السجلات المرجعي
```text
RecordsPage (composition مقترح، الاسم/API يقرره P0)
├─ PageHeader
│  ├─ title + description
│  ├─ primaryAction (اختياري)
│  └─ secondaryActions / overflow (اختياري)
├─ MetricsSlot (اختياري؛ من 0 إلى N)
├─ RecordsControls (بحث + أدوات + view + columns + actions)
│  ├─ QuickFiltersSlot (اختياري؛ داخل sticky stack)
│  └─ Active criteria chips (عند انطباقها)
├─ RecordsContent
│  ├─ cards renderer
│  ├─ list renderer
│  └─ DataTable
└─ detail/operation surfaces (مملوكة للroute/domain، خارج الصف عند الحاجة)
```
لا يفرض هذا wrapper أن تحمل كل صفحة كل المناطق، ولا يفرض ترتيب زر خاص واحد؛ لكنه يجعل وجود المنطقة وموقعها واضحين. لا تنشئ مكوّنًا مركبًا ثالثًا حتى يقرر P0 هل تعديل `RecordsView`/`ListPage` أو إنشاء `RecordsPage` مقترح أقل كلفة وأقل ازدواجًا.

---

## 7. البنية المعمارية المستهدفة
### حدود المسؤولية
1. **Route/Domain controller أو hook للمجال:** query keys، data fetching، filters/sort descriptors، authorization/capability، KPI query، mutations، formatters، تفاصيل السجل، row actions.
2. **Server Function/Use Case عند انطباقه:** مدخلات validated + authorization + استدعاء application/domain/repository؛ لا منطق SQL داخل React، ولا يتجاوز ADR/Kysely/RLS. القراءة البسيطة المؤقتة بـSupabase REST تظل ضمن قواعد الانتقال الحالية.
3. **Records page composition (مقترح):** layout regions, sticky stack, Toolbar, view selection, shared states, content slots, metrics slot. لا وصول Supabase ولا query key.
4. **Toolbar واحد مرجعي:** إما توحيد `RecordsToolbar` و`TableToolbar` مع wrapper توافق مؤقت أو API واحدة خلف composition. لا تُكسر consumers دون migration map.
5. **`RecordsView`:** اختيار renderer المتاح، states، activation contract، load-more. Cards/list domain renderers. لا يحوي domain fields.
6. **`DataTable`:** المصدر الواحد لبناء header/body، widths/visibility/sort state، scroll/virtualization إن أثبتت القياسات الحاجة.
7. **Detail shell (مقترح بعد جرد):** يملك mechanics/accessibility/placement فقط؛ detail panels تظل components خاصة بالكيان/العملية.

### تدفق البيانات المقترح
```mermaid
flowchart LR
  U[Toolbar / quick filters / table header] --> S[Screen state + validated criteria]
  S --> Q[React Query key: identity scope + criteria + sort + cursor]
  Q --> SF[Existing Server Function / approved REST read]
  SF --> AUTH[Authorization + RLS policy]
  AUTH --> REPO[Domain repository / Kysely infrastructure or approved Supabase REST]
  REPO --> DB[(PostgreSQL)]
  DB --> R[Rows + pageInfo + total/filtered count]
  DB --> M[Aggregated metrics contract]
  R --> V[RecordsView: cards/list/DataTable]
  M --> KPI[VortexMetricCard / summary slot]
  V --> D[Screen-owned detail surface]
```
المخطط هو target direction؛ وجود `Server Function` أو metrics contract جديدة للشاشة **مقترح** ويعتمد على فحص الخدمات الحالية في P0. لا يعني أن UI تستدعي repository مباشرة.

### Query contract مقترح (لا يوجد عقد عام مثبت بهذا الشكل حاليًا)
توحيد TypeScript contract للداتا يمكن أن يحمل، بحسب المجال:
- `items` أو cursor page data.
- `nextCursor`/`hasMore`، `loadedCount`.
- `filteredCount` عندما يدعم المصدر إحصاءً دقيقًا/مناسبًا للتكلفة.
- `totalCount` فقط إذا كان إجمالي scope واضحًا.
- sort فعلي stable + unique tie-breaker.
- Error/permission semantics من Server Function الحالية.

لا تعِد total count expensive في كل key stroke بلا قياس. إذا count تقريبية/غير متاحة، اشرح ذلك بصراحة ولا تسمّ loaded rows «كل النتائج».

### قرار عزل البيانات والتخزين
- راجع query keys الموجودة وAuth/query lifecycle. أي user/company/branch/warehouse scope يؤثر على النتيجة يجب أن ينعكس في key أو cache isolation وفق الممارسة القائمة، مع إزالة البيانات الحساسة عند logout/switch. لا تضف بيانات سرية إلى key.
- view preference محلية per-screen حاليًا؛ دراسة تضمين user ID أو تنظيف/namespace عند تغيير المستخدم. preference غير حساسة وقد تكون الجهازية مقصودة؛ حسمها product/security في P0.
- `RecordsColumnPicker` وcolumn visibility registry: تحقق هل keys per screen/account/user، هل hidden columns تلتزم permissions في data contract، وهل ترتيب الأعمدة مدعوم. لا تحاول تخزين order قبل التحقق من الاحتياج والـregistry.

---

## 8. استراتيجية البحث والفلترة والترتيب والـPagination
### 8.1 قرار محلي/خادمي حسب الحجم والمعنى
| نوع البيانات | القاعدة |
|---|---|
| خيارات ثابتة أو facets صغيرة محملة كـmetadata (مثل قائمة وحدات محدودة) | يمكن local filter/select؛ لا تعاملها كبحث في سجل أعمال. |
| مجموعة كاملة صغيرة ومقيدة بوضوح (معروف حد أقصى ومحمّل كاملًا) | local search/filter/sort مقبول؛ توثق الشاشة أن كل النتائج محملة، مع tests للحد. |
| سجلات أعمال paged/capped/ledger/inventory/transactions | عمليات criteria التي يفترض أن تشمل كامل dataset تنفذ في Backend/DB أو خدمة domain معتمدة، لا بعد الصفحة المحملة. |
| fuzzy/Arabic matching | UX helper محلي فوق subset/shortlist مقبول كتحسين، لكنه لا يعوض عن server query الشامل. اتفق على تطبيع عربي وحقول وكلمات prefixes؛ لا تحوّل fuzzy implementation إلى SQL دون تصميم/قياس. |

### 8.2 بحث الخادم للبيانات الكبيرة
لكل domain عرف `searchFields` whitelist typed أو parameter semantic، لا يسمح للمستخدم بإرسال أسماء أعمدة SQL/fragment. يشمل ما يلزم: bilingual names، SKU، barcode، invoice/document number، phone/reference؛ يحدد Domain fields الحساسة أو المقيدة. استخدم normalization مناسبًا للعربية والـIME. لا تَعِد typo tolerance server-side إلا عند وجود استراتيجية DB/extension/function فعليًا.

### 8.3 debounce وإلغاء النتائج القديمة
- input يعرض القيمة فورًا، وquery criteria المؤجلة منفصلة عند network search.
- debounce configurable per domain (تحدد قيمته بعد baseline؛ لا قيمة موحدة تعطل scan/barcode). يمكن تعطيل debounce لتدفق scanner أو submit صريح.
- عند المعايير الجديدة، ألغِ signal/تجاهل نتائج request قديم عبر TanStack Query/Server Function حسب الدعم. لا تُظهر نتائج قديمة على أنها جديدة؛ stale rows يجوز إبقاؤها visually dim مع label refreshing.
- query key يضم scope الهوية/الشركة/المستودع عند التأثير، normalized search، filters، sort، cursor/page. إعادة page 1 عند تغيير المعايير.

### 8.4 الفلاتر والترتيب
- جميع الفلاتر ذات تأثير على dataset الكبير تطبق في مصدر البيانات قبل pagination.
- الترتيب server-side قبل pagination، deterministic مع `id`/tie-breaker ثابت. ثبّت معنى null placement واللغة/locale. قيم sort تأتي من whitelist domain، لا SQL input.
- رأس DataTable وsort dropdown يملكان state واحدًا. اختيار preset يحدّث sort model/header أو يزيل sort header بوضوح. لا ترتب rows مرتين.
- facets/options تُحمّل من domain lookups أو query مستقل مناسب؛ لا تشتق جميع خيارات filter من الصفحة الأولى فقط.
- Range dates تشمل نهاية اليوم/Timezone business date حسب Domain helper الموجود، لا تستنسخ logic لكل route.

### 8.5 Pagination وتدفق الصفحات
- توحيد واجهة presentation: `hasMore`, `loadMore`, `loadingMore`, `loadedCount`, optional filtered/total counts. يمكن backend domains تبقى cursor/offset مختلفة داخليًا.
- قيّم keyset/cursor للـdatasets الكبيرة والمتغيرة (invoices/products/stock movements)؛ لا تحوّل كل استعلام دون benchmark. إن بقي offset، ترتيب unique، واحسب أثر insert/delete بين الصفحات.
- تغيير search/filter/sort يبدل query identity ويبدأ الصفحات من جديد؛ لا تخلط pages بمعايير سابقة. يمنع duplicate load عند sentinel ظاهر.
- قياس `count: exact` منفصل عن page; لا يطلق لكل حرف بلا حاجة. cache aggregate/count بkey/invalidation ملائم.

### 8.6 الأداء، الأمن، وفهارس DB
- كل read يختار الحقول اللازمة فقط، ويتجنب `.select('*')` للواجهات كبيرة النطاق ما لم يكن هناك مبرر type/privacy موثق.
- اجمع related lookups بشكل دفعة واحدة على page IDs، أو Server Function/repository join/aggregate حسب architecture؛ لا N+1 loop. اجعل detail-only enrichment lazy إذا ثبت عدم حاجة list.
- cache keys تشمل كل criteria؛ invalidation mutation محدد للـlist/count/metrics/lookups التابعة فقط. قس شبكة React Query/Realtime قبل وبعد.
- احترم RLS/authorization في count/list/metrics والبحث؛ إخفاء column في UI ليس authorization.
- لا توصي بمؤشر DB إلا بعد جمع الاستعلام الفعلي، `EXPLAIN (ANALYZE, BUFFERS)` في بيانات ممثلة/آمنة، selectivity، order/filter combinations، تكاليف الكتابة والتخزين، ووجود indexes. تقدم migrations فقط بعد مراجعة DBA/domain.
- لا تستخدم interpolation لنص SQL. اتبع ADR Kysely parameterization وrepository ownership.

---

## 9. استراتيجية الملخصات والأعداد (Server-Side Metrics)
### عقد المقاييس المطلوب توثيقه لكل شاشة
لكل بطاقة/رقم أكتب descriptor في route inventory/metric spec: `id`, label, unit (currency/count/quantity/percent), exact definition, source, scope, affectedBy (search/advanced filters/quick filter/date/warehouse), permission, refresh invalidation, consistency/freshness, loading/error.

| المفهوم | معناه الملزم في UI/API |
|---|---|
| `totalCount` | كل السجلات ضمن user/company/module/warehouse scope الأساسي قبل البحث/الفلاتر، ما لم يعلن العنوان غير ذلك. |
| `filteredCount` | عدد السجلات المطابقة لجميع معايير العرض الحالية في backend. |
| `loadedCount` | عدد عناصر pages الموجودة في الذاكرة الحالية فقط. |
| `metricTotal` | KPI له تعريف محاسبي/مخزني مستقل؛ لا يساوي تلقائيًا count أو filtered rows. |

### مبدأ الحساب
- `COUNT`, `SUM`, aggregates تجري في SQL/repository/server function مناسبة عندما تعمل على سجل كبير/دفتر/مخزون أو تحتاج دقة كاملة. اختَر query واحدة aggregated أو عدة queries بحسب التكلفة والحدود والـcache بعد القياس.
- استعمل نفس scope والـRLS/authorization والـfilters التي تصرح بها البطاقة. وضح هل KPI يتأثر بفلاتر الصفحة أم لا؛ لا تجعل بحثًا نصيًا يغير KPI عالميًا دون توقع واضح.
- لا يمنع ذلك local counts عند تأكد أن كامل dataset صغير ومحمّل. اعرض indicator/label loaded-scope إن لم يكن كاملًا.
- الصفر الحقيقي يختلف عن loading/error/unknown؛ لا تعرض 0 قبل حصول الإجابة إذا كانت قيمة غير معروفة. بطاقة KPI الفاشلة لا ينبغي أن تعطل قائمة السجلات.
- حسابات مالية/دفترية تحتاج مصدر ledger authoritative وcurrency/date/side semantics؛ لا تجمع cached display fields عشوائيًا.

### الحالات المراد التحقيق فيها قبل اعتماد التنفيذ
- products: `productCount` full DB منفصل، بينما active/inactive/min threshold من `products` المحملة؛ تعريف threshold ليس low-stock comparison. حسم KPI scope والتسمية وتعريف المخزون.
- suppliers/customers: `rows.length` و`totalOwed/payable/advance` قد يستندان إلى rows/ledger index؛ حدد completeness وcompany/date/currency semantics.
- inventory: stock value الحالي في route يجلب products active `.limit(3000)` ثم يجمع costs محليًا مقابل positions؛ تحقق truncation، warehouse/owner scope، صلاحية التكلفة وvaluation policy. لا تعمم هذا على KPI مخزون server-side قبل مطابقة costing engine.
- batches: `getBatchKpisFn` وfallback local؛ حدد هل fallback محدود/مستند إلى نفس warningDays/timezone/scope، وإلا أظهر KPI error/unknown بدل رقم متعارض.
- transfers/treasury/milling: بعض المقاييس `rows.filter(...).length` أو `metrics` من hook؛ افحص المصدر الكامل والpagination; لا تتعامل مع كل KPI كـCOUNT جدول.

---

## 10. استراتيجية إصلاح الجداول والمحاذاة
### الوضع الحالي المرئي
`DataTable` يرشح `visibleColumns` مرة ويستخدمها للرأس والصفوف، ويبني `<colgroup>` من القائمة نفسها. هذا بنيويًا أفضل من بناء header/body مستقلين داخل كل route. عند `minWidth` أو `horizontalScroll` وstickyHeader، ينشئ detached header table ثانية، يقيس عروض `<th>` عبر `ResizeObserver` ثم يضبط `colgroup` للرأس المنفصل. الأعمدة تتلقى `width` كقاعدة/min-width، والـbrowser يستخدم `table-layout:auto` أولًا؛ detached قد يتحول إلى fixed بعد القياس.

هذا يفسر موضع التحقيق الأول: لا نفترض أن كل misalignment ناتج عن تعريف الأعمدة في الصفحة؛ نتحقق من DOM الفعلي في وضع detached، responsive classes، `colgroup`, hidden columns، font load، scroll sync، sticky first column، borders/padding، table width/overflow، الأعمدة الديناميكية والتفاعلات. لا توجد في التدقيق الحالي لقطة browser/DOM أو قائمة إعادة إنتاج موثقة تثبت سببًا واحدًا؛ السبب النهائي **يُحسم باختبارات P0/P1**.

### قاعدة التنفيذ
1. اجعل `DataTableColumn[]` المصدر المنفرد لتعريف ترتيب/ظهور/width/alignment/sort للـheader والbody والskeleton، بما في ذلك actions.
2. عند header detached، استخدم نفس visible column model والwidth measurements/colgroup للنسختين؛ امنع تباين media query في DOM table twin، وراجع أهمية إعادة رسم `<thead>` مرتين وإمكانية تحسينه دون كسر sticky+horizontal pan.
3. قياس width بعد web fonts، locale switch، column picker، viewport resize، load skeleton → data، تغيير بيانات طويلة، وdynamic visibility. لا تخزن widths قديمة عبر change دون invalidation.
4. افحص `hideBelow`: تعليق DataTable يقول sm<640/md<768/lg<1024، لكن visibility code يقارن breakpoint order؛ تأكد من تعريف `useBreakpoint()` (xs/sm/md values) وأن React filter وCSS `hidden sm:table-cell` متطابقان. mismatch بين شروط JS/CSS قد يخلق track مخفي/عرض غير متوقع.
5. افحص قواعد sticky cell `start-0` مع RTL/column pinning، رأس detached والصفوف؛ table `direction`, left/right logical properties، scrollbar position، and hit-testing. اختبر long RTL labels and ltr numbers.
6. افحص العناوين الطويلة والقيم الطويلة والـwrap/truncate وcolSpan في empty state/skeleton/footer/selection rows. لا تضف `margin-left` أو عرض خاص بكل route لعلاج انحراف بنيوي.
7. تحقق من آلية `sort` الواحدة: الرأس يعرض `aria-sort` ونفس active state الذي يمثله toolbar.
8. اختبر جدولًا فيه 0/1/2/10/20 عمودًا، action column، hidden permission column، hideBelow، long values، no rows/error/skeleton، scroll and pinned first column. مرر شاشة RTL وشاشة LTR.

### قاعدة قبول محاذاة
- في كل breakpoint، لكل عمود مرئي `headerRect.left/width` و`body cell rect` للصفوف الأولى/الوسط/الأخيرة تتطابق ضمن tolerance تحدده أداة الاختبار (مثلاً 1 CSS px بعد rounding)؛ الرأس المنفصل والجدول body متطابقان في `scrollLeft` وcolumn geometry.
- لا توجد خلايا header/rows بعدد أو ترتيب مختلف؛ `aria-hidden` للرأس الأصلي في detached mode لا يترك تكرارًا لقارئ الشاشة.
- لا تتغير محاذاة الأعمدة أو مواضع الإجراءات عند hide/show/reorder, resize, language/RTL toggle.

---

## 11. استراتيجية Sticky Controls
### مشكلة التصميم الحالي المطلوب حسمها
- `TableToolbar` sticky يثبت نفسه، وتعرض شرائحه كـchildren داخله؛ إذا احتوت chips في children فهي ضمن العنصر sticky، لكن لو صارت صفوف إضافية بعد toolbar أو خارج wrapper فهي ليست مضمونة.
- `RecordsToolbar` يثبت نفسه افتراضيًا (`sticky=true`) ويعرض chips/children أسفله داخل الحاوية.
- `DataTable` يقيس فقط toolbar إن كان `toolbar` prop له. في استعمالات route الحالية، Toolbar غالبًا أخ sibling خارج `RecordsView`, بينما `RecordsView` لا يمرر toolbar إلى `DataTable`; لذلك قيمة `--ds-toolbar-h` المحلية لجدول الصفحة قد لا تمثل toolbar الأعلى. هذا يتطلب فحص DOM/CSS scroll parent، وقد يكون الجدول يستخدم sticky header داخليًا أو detached حسب `minWidth`; لا تفترض أن offset يربط تلقائيًا بالأخ الأعلى.
- وجود `overflow-hidden/clip/auto` في wrappers أو app shell قد يغيّر sticky containing block/clip. افحص `src/routes/__root.tsx`/app layout وmain scrolling ancestor قبل تعديل top/z-index.

### التصميم المستهدف
1. إنشاء sticky stack واحد لصفحة السجلات يضم toolbar + quick filters + active chips وأي row إضافي تريد بقاءه. Header tool slot واحد موثق height source.
2. تحديد `stickyTop` من root scroll container الحقيقي (غالبًا main في shell، لكن يجب التحقق من DOM/CSS). لا تستخدم قيمة AppHeader إذا كان sibling وليس ضمن scroll ancestor.
3. تسجيل ارتفاع stack الإجمالي بـ`ResizeObserver` عند تغيير chips/search wrap/breakpoint/expanded state، وتخزين CSS variable على ancestor مشترك يقرأه `DataTable` (الآلية المقترحة؛ verify SSR/layout/observer loops).
4. في table mode، رأس DataTable يثبت مباشرة أسفل controls stack؛ في cards/list لا يثبت table head (لا توجد head). عند detached horizontal scroll، الـscroll header يتبع stack نفسه ومزامنة body الأفقية تستمر.
5. اختيار z-index ladder معلن: shell/header، toolbar stack، table head, pinned first cells, popovers/sheets. يضمن أن popover/filter sheet لا يختبئ وراء sticky regions، ولا يتجاوز sidebar overlays.
6. عدم خلق jump: reserve layout height طبيعيًا؛ sticky لا يغير positioning flow. قياس ResizeObserver لا يسبب React state loop؛ DOM CSS variable عند الإمكان.
7. على الهاتف، حد أقصى معقول للـsticky stack؛ إذا زاد ارتفاعه، حدد rows التي تثبت و/أو اختصر toolbar بaccessible controls. لا تجعل chips تختفي لمجرد أن صفين.
8. عند embedded table في dialog/product picker، يسمح config بـscroll container خاص/top offset؛ لا يطبق top الصفحة الجذرية.

### سيناريوهات القبول
- scroll من أعلى وأسفل وبالعكس؛ sticky stack ثابت فقط داخل منطقة page scroll وبلا gap يغطي أول سجل.
- chips تضيف صفًا أو تزال، toolbar يلف عند 320px، language changes، scrollbar/resize، الخطوط تحمل؛ header يظل تحته.
- cards/list لا تعرض رأسًا sticky غير موجود؛ table fixed header لا يتداخل مع controls.
- أفقيًا: تحريك detached head أو table body يزامن الآخر في RTL/LTR؛ أول عمود pin لا يعبر فوق toolbar.
- افتح filter Popover/Sheet أثناء scroll، أعد ضبط، Escape/close؛ z-index صحيح، scroll lock لا يفسد page sticky بعد الإغلاق.
- افتح dialog داخل صفحة/منتقي فيه toolbar آخر؛ يتصرف كـembedded scope مستقل.

---

## 12. سياسة تفاصيل السجل والتفاعل
### معيار القرار لكل نوع شاشة
| نوع السياق | سلوك افتراضي مقترح | الاستثناء المبرر |
|---|---|---|
| دليل كيان (عميل/مورد/منتج/مستودع) | تفعيل row/card/list يفتح detail Drawer عبر route-owned state; actions المستقلة تبقى داخل الصف. | route detail مطلوب لبيانات/تبويبات عميقة أو shareable URL. |
| مستند معاملات مالية (فاتورة/مرتجع/تسوية) | row click يعرض read-only/transaction detail، ويمكنه lazy-load lines؛ زر print/collect/approve مستقل. | workflow state transition قد يفتح wizard/full page فقط من action صريح. |
| حركة مخزون/سجل تدقيق | row click يعرض immutable event/source context؛ زر تسوية/فتح المصدر action صريح مستقل. | فتح مستند مصدر عند action/link، لا body click إذا يسبب تنفيذًا أو workflow غير متوقع. |
| POS/selector | اختيار الصف يختار item ويغلق picker/يحدّث cart؛ ليس detail drawer افتراضيًا. | زر تفاصيل منفصل إن احتاج المستخدم. |
| aggregate statement / custody | تفاعل الصف قد يفتح history/details أو اختيار context حسب معنى row. | طحن/تسليم/collection إجراءات تشغيلية واضحة بأزرار مستقلة، ولا يُستنتج منها فتح details. |
| تقرير/lookup read-only | إظهار detail أو الانتقال لـsource وفق navigation contract. | وثق عدم clickable إذا لم توجد تفاصيل، واجعل ذلك مرئيًا دون cursor مضلل. |

### معايير تنفيذ
- عند فتح Drawer يُمرر `recordId` (المفضل لبيانات متغيرة/كبيرة) أو typed minimal row snapshot إذا يكفي؛ detail query keyed بالهوية والنطاق، ويحترم الصلاحيات. لا يعتمد detail content على الصف cache إذا البيانات قديمة بلا indicator.
- حافظ على query/filter/sort/page/scroll state عند الإغلاق أو الرجوع. إذا navigation route، استخدم route/search state عند مناسبته ولا تعيد تحميل القائمة بلا سبب.
- detail shell (مقترح بعد inventory) يملك placement, close/escape/backdrop, focus trap/restore, scroll lock, RTL, responsive width. محتوى details لكل كيان يبقى مملوكًا له.
- `DataTable` row activation يوضع مرة واحدة؛ nested interactive controls لا بد أن تكون أزرار/روابط دلالية، وتوقف propagation عند الاحتياج. لا تضع handler مكررًا على `RecordActivation` وrenderer child.
- custom cards/list التي تُلف داخل `RecordsView` لا تضع role/button/tabIndex ثانٍ إذا wrapper يقدم التفعيل. إن كان card يحتوي روابط/أزرار متعددة، حدد نقطة تفعيل واضحة ولا تلف كامل card كزر متداخل.
- permission actions: server authorization/RLS يظل authoritative؛ العرض يخفي/يعطل أفعالًا حسب capability، وتختبر النتيجة في كل view/Drawer.
- استثناء route navigation أو modal لإجراء يكتب البيانات يسجل في `record-interaction-registry` المقترح أو manifest الاختبارات، مع السبب واسم owner.

---

## 13. شرائح الفلاتر السريعة والفلترة المتقدمة
1. اعتمد object حالة criteria واحدًا لكل route/domain (advanced filters, quick filter, search, sort), أو اجعل فصلهم explicit في query key/clear behavior. لا تفرض دمج business logic في `QuickFilterBar`.
2. quick filter descriptor مقترح: id، label، tone، count contract، `criteriaPatch` أو screen callback. لا تمرر SQL ولا predicates عامّة إلى component.
3. count لكل chip يحدد dataset/scope بوضوح: كامل scope أم result بعد advanced filter؟ default يفضل count في نفس scope المعلن للبطاقة/الشريحة، وليس loaded rows إن كانت القائمة paged.
4. زر clear-all يزيل criteria التي يقولها label: `clearSearch`, `clearAdvanced`, `clearQuick`, `clearAll` منفصلة أو semantics موحدة مكتوبة. إذا quick filter مستقل عمدًا، لا يُترك active غير مرئي بعد clear all.
5. active criteria chips تشتق من state الحقيقي، تشمل quick filter عند انطباقها، وتسمح بإزالة معيار مفرد؛ يحتفظ بالمعايير الأخرى. search chip اختياري بحسب UX.
6. تغيير العرض لا يبدل query criteria ولا يمسح الفلاتر. تغيير filter/sort/search يعيد query page/cursor ويحدث counts المناسبة فقط.
7. منع double filtering نفس predicate في server وlocal إلا لسبب؛ normalization/label يجب أن تعكس القيمة التي أرسلت.
8. كل quick chips يظلون مرئيين داخل sticky stack في cards/list/table، إلا عند تصميم mobile compact موثق يحافظ على وصول المستخدم (horizontal scrolling/accessibility).

---

## 14. حالات التحميل والفراغ والخطأ والتصدير والهاتف والوصول
### Loading/error/empty
- **Initial loading:** `RecordsSkeleton` يتبع mode، ارتفاعه قريب من محتوى الشاشة، وTable skeleton يملك نفس columns/visibility.
- **Refreshing with rows:** لا تمحُ النتائج؛ inline refreshing/opacity state مع accessible announcement. query error بالخلفية يعرض تنبيهًا غير حاجب مع retry banner.
- **Load more:** disabled/latch، spinner موضعي، نهاية/عدد محمّل؛ لا يعرض total كأنه filtered.
- **Empty scope vs empty filtered:** رسالة وإجراء إنشائي في الأول؛ تعديل/مسح معايير في الثاني. حفظ search/filter عند retry.
- **Error first load:** message localized وRetry، لا `console` فقط ولا تحويله إلى empty. لا تسرّب error stack/SQL.

### إجراءات export/import/print
- Primary action مكانه في Header؛ الإجراءات المتكررة/الثانوية في `secondaryActions` أو end/overflow حسب المساحة. لا تكرر New action في header وtoolbar إلا قرار UX موثق.
- راجع لكل عملية هل تصدر dataset كاملًا أم الصفحات المحملة أو filtered dataset؛ count/export query يجب أن يطابق النص/criteria والصلاحية.
- disable state/loading/error accessible؛ الطباعة تظل قادرة على تحميل التفاصيل/lines independently من row click.
- mobile actions لا تختفي من CSS بلا بديل؛ اختبر menus وترتيب RTL.

### Responsive/Accessibility
- focus rings من `focusRing`, button/input sizes من design tokens، target hit-area مناسب للمس.
- Radio group/segments: keyboard arrow/space semantics بحسب اختيار component primitives الحالية؛ aria-label وaria-checked؛ count badges `aria-hidden` أو suffix accessible.
- header sort buttons label localized، `aria-sort`; non-string header يوفر label صريح بدل `Sort"` العام لكل عمود.
- clickable card semantics: لا interactive nested buttons داخل button; focus restoration عند غلق Sheet/Drawer؛ Escape يعمل مرة واحدة؛ scroll lock ينظف بعد unmount.
- فحص screen reader/keyboard وRTL/LTR والـzoom 200% وviewport 320px.

---

## 15. قرارات البنية التي يجب حسمها في P0
1. **المكوّن المركب المرجعي:** تطوير `RecordsView` مع toolbar/metrics slots؟ تطوير `ListPage`؟ أم إنشاء `RecordsPage` جديد (مقترح وليس موجودًا)؟ معيار القرار: يقلل API duplication، لا يضيف wrapper ثالثًا، يعزل business، يدعم 3 modes/cursor/actions/errors/slots. `ListPage` الحالي table-only لا يحقق الهدف كما هو.
2. **Toolbar:** تحويل `TableToolbar` إلى adapter للـ`RecordsToolbar` أو العكس، مع deprecation مرحلي typed props. راجع الفرق في `sticky` default، filter chips، sort API، columns, action/end responsive. لا تحذف أي مكون قبل صفر consumers مثبتة.
3. **الـsticky owner:** page shell يقيس كامل stack ويبلغ DataTable؛ لا يعيد DataTable قياس toolbar محلي ناقص عندما toolbar خارج مكونه.
4. **server read transition:** هل domain له Server Function موجودة؟ الملفات في `src/functions/` و`src/server/` بحاجة mapping. توحيد UI ليس مبررًا لتكرار endpoint أو كسر خطة Kysely migration.
5. **counts semantics:** مؤشرات لكل شاشة هل تتبع filters أو لا؛ نوع accurate/exact/stale/approximate؛ count query cost.
6. **تفاصيل السجل:** `Drawer` side على RTL: هل «يسار الشاشة» قرار ثابت حرفيًا أم logical start/end؟ يوثق product owner، ويجب الحفاظ على نمط النظام الحالي مع تجربة locale متسقة. لا تعميم modal لكل operations.
7. **localStorage scope:** جهاز مشترك/حسابات متعددة؛ هل preference global device أم user-specific؟ قرر key migration/cleanup.
8. **Column registry:** هل order محفوظ؟ هل مخفي permission gating؟ ما علاقته بالـDataTable responsive hideBelow؟
9. **Table alignment:** reproduce screenshots/DOM قبل إصلاح؛ لا يوجد سبب واحد مؤكد حتى الآن.
10. **Virtualization:** لا تدخلها إلا بعد baseline أكبر بيانات فعلية أو load test.

---

## 16. خطة الأولويات والمراحل
```mermaid
flowchart TD
  P0[P0: baseline + inventory + decisions + defect reproduction] --> P1A[P1: UI composition + Toolbar API + design tokens]
  P0 --> P1B[P1: DataTable alignment + sticky stack + interaction contract]
  P1A --> P3A[P3: migrate representative screens + remaining routes]
  P1B --> P3A
  P0 --> P2A[P2: domain query/count contracts + server-side search/filter/sort]
  P2A --> P2B[P2: aggregates, pagination, indexes after measurement]
  P1A --> P3B[P3: states, preferences, accessibility, responsive polish]
  P1B --> P3B
  P2A --> P3A
  P2B --> P3A
  P3A --> FINAL[Final regression + acceptance]
  P3B --> FINAL
```

### P0 — تأسيس وحسم الجذور (لا يبدأ migration الشامل قبله)
- اكتمال inventory route/components/data sources/details/sticky/counters.
- تثبيت خط baseline `npm run lint`، typecheck/build scripts المتاحة والاختبارات المناسبة؛ لا تفترض نتيجة لم تنفذ.
- repro وتصنيف table alignment وsticky وسلوك row click في شاشتين على الأقل، مع screenshots/viewport metadata عند التنفيذ.
- الاتفاق على standards وarchitecture decisions أعلاه، وعقد counts/data.

### P1 — بنية العرض الأساسية
- scaffold/toolbar API واحدة ومرنة؛ shared controls/buttons/tokens.
- sticky stack واحد والرأس الثابت aligned.
- column geometry test/repair على DataTable أساسًا.
- interaction/detail shell contract وحماية actions.
- prototype في شاشة دليل وشاشة معاملات لاختبار مرونة العقد قبل كل route.

### P2 — صحة البيانات والأداء
- تصنيف كل list query bounded/cursor/local، وربط البحث والفلترة والترتيب الخادمي لليست الكبيرة عبر architecture المعتمدة.
- فصل count/metrics scopes؛ استعلامات aggregate مع authorization وcache invalidation.
- pagination stable/consistent، تحليلات index بعد EXPLAIN ممثل.

### P3 — تعميم وتحسين جودة
- ترحيل باقي routes تدريجيًا مع preservation للـbusiness actions.
- إزالة ازدواجية قديمة فقط بعد صفر consumer/test/import ديناميكي.
- حفظ العرض/accessibility/states/responsive polish، قياس virtualization عند الحاجة.
- regression/visual/e2e واعتماد rollout.

---

## 17. المهام التنفيذية التفصيلية (Tasks)
**الحالة الافتراضية لكل task: `Not Started`.** الملفات غير الموجودة حاليًا والمقترح إنشاؤها تميز بوضوح. أحجام العمل تقديرات نسبية فقط، لا تقدير زمني.

### المرحلة P0 — خط الأساس والقرارات
#### Task ID: UI-001
**اسم المهمة:** إنشاء inventory نهائي لجميع شاشات السجلات ومستهلكي المكونات.  
**الأولوية:** P0  
**الحالة:** Not Started  
**وصف المشكلة:** عدد route files يقارب 77 ونتائج grep تعطي usages لكنها لا تبين إن كان DataTable مستعملًا كسجل رئيسي أو Dialog picker ولا تحدد query scope/details.  
**الهدف:** سجل كامل قابل للتحديث لكل شاشة وسطح سجلات داخلها.  
**نطاق التنفيذ:** جميع `src/routes/_app*.tsx`، components المستوردة، `src/functions/**`, `src/server/**`, query keys, realtime, column registry, modal/drawer.  
**الملفات المحتمل تأثرها:** لا تعديل برمجي؛ ملف الخطة الحالية فقط عند التنفيذ المستقبلي. artifact inventory إضافي مقترح إذا احتاج المشروع (لا ينشأ الآن).  
**الخطوات التنفيذية:**
1. ابحث بالـglob/import graph عن toolbar/table/search/KPI/view/detail/filters في routes/components غير routes.
2. لكل route افحص المصدر الفعلي والـquery keys والـ`useQuery`/manual fetch، pagination/count، local operations، permissions وmutations.
3. حدد usage لكل surface بما فيه Dialog picker وtabs والـchild routes، لا route label وحده.
4. سجل detail type (drawer/modal/route/none/action)، sticky owner/ancestor، quick filters, metrics scope, RTL/mobile.
5. اكتب قائمة استثناءات/غير متحقق وحدث §5 قبل implementation.
**الاعتماديات:** لا شيء.  
**معايير القبول:** كل route في نطاق الوحدة مصنف؛ كل مكوّن رئيسي له consumer list أو no consumer proof؛ لا يوصف search server-side من الاسم فقط؛ أي غير مفحوص يوسم صراحة.  
**الاختبارات المطلوبة:** آلية static inventory/checklist، مقارنة imports بالـJSX والبحث؛ مراجعة يدوية لعينة كل domain؛ لا unit tests.  
**المخاطر المحتملة:** dynamic imports أو wrappers قد تفوت grep؛ تطور routes يولد inventory stale.  
**النتيجة المتوقعة:** لا يبدأ ترحيل قبل معرفة كل المستهلكين ومسارات البيانات.  
**حجم العمل:** Large.

#### Task ID: UI-002
**اسم المهمة:** تسجيل baseline والتحقق من regressions الحالية.  
**الأولوية:** P0  
**الحالة:** Not Started  
**وصف المشكلة:** لم تشغل هذه المراجعة lint/build/visual/e2e؛ يوجد تغيير Git سابق في `src/routeTree.gen.ts`.  
**الهدف:** فصل المشكلات السابقة عن الجديدة وإعادة إنتاج الملاحظات بأدلة.  
**نطاق التنفيذ:** repo status، `npm run lint`، scripts typecheck/build المعتمدة، الشاشات representative.  
**الملفات المحتمل تأثرها:** لا تعديل تطبيق؛ test artifacts/screenshot إن كان سير العمل يحفظها.  
**الخطوات التنفيذية:**
1. سجل `git status --short` واحفظ status الحالي؛ لا checkout/reset/stash لمسار المستخدم.
2. شغل `npm run lint`، اكتشف typecheck من scripts/CI، build وtests المعتمدة وسجل exit/results.
3. احصل على fixtures/seed-safe data (empty, >50, >1000 إن أمكن, Arabic/English, long cells, roles).
4. صور/repro sticky, header alignment, click row/actions عند 320px/tablet/desktop RTL/LTR.
5. سجل قياس requests/DOM/render only if instrumentation is available; لا تدعي production performance من local baseline.
**الاعتماديات:** UI-001.  
**معايير القبول:** baseline موثق مع الأوامر والنتائج/القيود؛ screenshots تحتوي viewport/lang/mode وsteps؛ لا تعديل تغييرات المستخدم.  
**الاختبارات المطلوبة:** lint/typecheck/build/unit/e2e المتاحة قبل التنفيذ، visual manual/browser.  
**المخاطر المحتملة:** fixtures أو env غير متاح؛ native data/credentials.  
**النتيجة المتوقعة:** backlog مبني على reproductions بدل التخمين.  
**حجم العمل:** Medium.

#### Task ID: UI-003
**اسم المهمة:** حسم عقود التخطيط وToolbar وRecord view والـslots.  
**الأولوية:** P0  
**الحالة:** Not Started  
**وصف المشكلة:** `RecordsToolbar`, `TableToolbar`, `RecordsView`, `ListPage` تقدم واجهات متداخلة وغير مكتملة بمستويات مختلفة؛ `ListPage` table-only وغير مستعمل route JSX.  
**الهدف:** قرار معماري واحد يبقي API مرنة ولا يصنع مكونًا عامًا ضخمًا.  
**نطاق التنفيذ:** تصميم props/types فقط بعد inventory.  
**الملفات المحتمل تأثرها:** `src/components/ui/{records-toolbar,table-toolbar,records-view,list-page}.tsx`; types جديدة مقترحة فقط إذا لزم.  
**الخطوات التنفيذية:**
1. قارن استعمال props وسلوك sticky/actions/chips/count/view modes/columns لكل consumer.
2. اختر base موجود أو `RecordsPage` مقترحًا (لا تنشئه قبل القرار)، وقرّر adapter/deprecation window.
3. صمم named slots: header actions, metrics, toolbar extras, quick filter, active criteria, cards/list renderers, details outside content.
4. صمم `views` capabilities كي لا يظهر mode بلا renderer؛ primary/secondary action open-ended.
5. عرف data state contract independent from query library and record fields؛ typed count semantics.
6. اعمل RFC/decision record ومصفوفة compatibility props للمستهلكين.
**الاعتماديات:** UI-001, UI-002.  
**معايير القبول:** كل consumer له migration mapping؛ لا فقد action/filter/mode؛ لا DB dependencies؛ لا API عامة تتطلب الحقول التجارية؛ القرار يمنع third competing scaffold.  
**الاختبارات المطلوبة:** API type fixtures/compile examples، review consumers list، no code migration in decision-only task.  
**المخاطر المحتملة:** over-abstraction/large generic props؛ semver internal consumers.  
**النتيجة المتوقعة:** تصميم مشترك قابل للتركيب بدل تصميم نهائي مفروض.  
**حجم العمل:** Medium.

#### Task ID: UI-004
**اسم المهمة:** قرار خطة قراءات السجلات المتماشية مع ADRs وRLS.  
**الأولوية:** P0  
**الحالة:** Not Started  
**وصف المشكلة:** ADRs تنص على Server Functions/Kysely layer، بينما routes الفعلية في النطاق تستدعي Supabase مباشرة وتنفذ local processing؛ service coverage متفاوتة.  
**الهدف:** خارطة انتقال data queries/aggregates بلا backend موازي ولا bypass للصلاحيات.  
**نطاق التنفيذ:** map كل list/count/detail function إلى `src/functions`, `src/server`, repository, SQL schema/RLS ومجالها.  
**الملفات المحتمل تأثرها:** `docs/architecture/adr/ADR-001...`, `ADR-004...`, `ADR-005...`; code changes لاحقًا في routes وexisting functions/domain/repositories حسب موجود.  
**الخطوات التنفيذية:**
1. ربط queries بكل server function الحالية/repository/infrastructure؛ لا تستنتج من وجود folder فقط.
2. افحص ownership, authorization, tenant/company/warehouse scope, RLS, aggregates current source.
3. حدد incremental read migration backlog لكل domain، وما يبقى approved REST read ضمن الانتقال.
4. افصل UI consolidation عن database migration، واكتب compatibility/parity requirement لكل query.
5. اربط أي index proposal بEXPLAIN/production-safe measurements لا بتوقعات عامة.
**الاعتماديات:** UI-001, UI-002.  
**معايير القبول:** لكل query كبيرة owner/source/auth path وmigration decision/exception؛ لا endpoint duplicate؛ RLS remains.  
**الاختبارات المطلوبة:** مراجعة Architecture/security، equivalence tests حيث server function تحل محل logic موجود، SQL/RLS tests المتاحة.  
**المخاطر المحتملة:** backend migration قائم بالتوازي؛ اختلاف financial source of truth.  
**النتيجة المتوقعة:** خريطة انتقال متسقة مع backend architecture المعتمدة.  
**حجم العمل:** Large.

#### Task ID: UI-005
**اسم المهمة:** إغلاق definitions الخاصة بـcounts وKPIs لكل شاشة.  
**الأولوية:** P0  
**الحالة:** Not Started  
**وصف المشكلة:** metric card موحدة الواجهة لا تعني أن metric source/scope موحد؛ بعض counts محسوبة محليًا وبعضها query/fn.  
**الهدف:** مواصفات حساب قابلة للاختبار قبل نقل أي عداد.  
**نطاق التنفيذ:** كل `VortexMetricCard`, counts بجانب search/quick filter، KPI hooks/functions والدفاتر.  
**الملفات المحتمل تأثرها:** routes/domain hooks, query keys, existing server functions/repositories; spec table في docs أو typings مقترحة بعد decision.  
**الخطوات التنفيذية:**
1. سجل المعادلة، dataset scope، filters applied، currency/date/warehouse, permissions, stale time, owner لكل indicator.
2. تتبع products active/threshold, customer/supplier balances, inventory valuation, batches KPI fallback, transfers/milling/treasury metrics إلى source of truth.
3. قارن counts بالـDB aggregate/representative fixtures، وحدد approximate/loaded labeling.
4. عرّف invalidation لكل mutation/realtime event.
**الاعتماديات:** UI-001, UI-004.  
**معايير القبول:** لا مؤشر بلا formula/source/scope؛ counts لا تخلط total/matching/loaded؛ KPI مالي/مخزون يطابق authoritative source على fixtures معروفة.  
**الاختبارات المطلوبة:** domain metric unit tests، integration/SQL aggregate parity، permission/RLS.  
**المخاطر المحتملة:** تغير معنى KPI يغير قرار المستخدم؛ aggregate مكلف أو stale.  
**النتيجة المتوقعة:** مواصفة أرقام موثوقة قبل تحسين الشكل.  
**حجم العمل:** Large.

#### Task ID: UI-006
**اسم المهمة:** إعادة إنتاج محاذاة DataTable وتحليل root cause.  
**الأولوية:** P0  
**الحالة:** Not Started  
**وصف المشكلة:** وردت أمثلة mismatch لكن لا يوجد في هذه المراجعة reproduction أو evidence يثبت bug عامًا أو route-specific.  
**الهدف:** تحديد ما إذا كان السبب في shared DataTable/detached header أو definitions/overflow/RTL/route.  
**نطاق التنفيذ:** `DataTable`, `ColumnDefinition`, column picker, representative routes.  
**الملفات المحتمل تأثرها:** `src/components/ui/data-table.tsx`; `records-column-picker.tsx`; `src/lib/records/column-registry.ts`; routes reproducing issue.  
**الخطوات التنفيذية:**
1. سجل browser viewport, locale, scroll axes, active columns, breakpoint, data row fixture.
2. قارن DOM and rect widths header/body/colgroup في attached وdetached cases.
3. افحص JS `hideBelow` breakpoint mapping مقابل CSS classes، `ResizeObserver` refresh، font load، pinFirst/RTL، table minWidth/layout.
4. صنف السبب shared vs route definition vs state timing، ثم وثق fix design قبل CSS patch.
**الاعتماديات:** UI-001, UI-002.  
**معايير القبول:** repro deterministic أو documented non-repro؛ root cause evidence-backed؛ test requirements في UI-018.  
**الاختبارات المطلوبة:** browser devtools/DOM geometry, screenshots, existing unit tests.  
**المخاطر المحتملة:** سلوك مختلف في Safari/touch, dynamic columns.  
**النتيجة المتوقعة:** إصلاح طبقة السبب بدل margins لكل route.  
**حجم العمل:** Medium.

#### Task ID: UI-007
**اسم المهمة:** تحديد scroll ancestors وsticky stacking context لكل route archetype.  
**الأولوية:** P0  
**الحالة:** Not Started  
**وصف المشكلة:** toolbar وchips ورأس DataTable لا يشتركون دائمًا في measuring ancestor؛ overlays والoverflow قد يغيران sticky.  
**الهدف:** map مثبت للـapp shell scroll container وembedded/modal tables وz-index ladder.  
**نطاق التنفيذ:** root/app shell, route wrappers, toolbar/DataTable compositions.  
**الملفات المحتمل تأثرها:** `src/routes/__root.tsx`, app shell component (يحدد بعد inventory), `records-toolbar.tsx`, `table-toolbar.tsx`, `records-view.tsx`, `data-table.tsx`, styles/tokens.  
**الخطوات التنفيذية:**
1. افحص CSS overflow/height/min-height/sticky ancestors وmain scrolling element في root shell.
2. خرّط routes ذات nested scroll/table/dialog/picker.
3. وثق stack heights and z-index ordering وtop offsets للأصل والembedded.
4. قرر API/config للـsticky stack و`DataTable` link بعد نتيجة P0-003.
**الاعتماديات:** UI-001, UI-002, UI-003.  
**معايير القبول:** كل archetype له scroll root/top/z-index documented؛ لا value guessed من header sibling.  
**الاختبارات المطلوبة:** browser geometry at desktop/mobile, popover/dialog overlay and sticky screenshots.  
**المخاطر المحتملة:** CSS containing block غير ظاهر في route؛ virtual scroll container.  
**النتيجة المتوقعة:** contract قابل للتطبيق لكل sticky view.  
**حجم العمل:** Medium.

### المرحلة P1 — البنية المشتركة وUX الأساسية
#### Task ID: UI-008
**اسم المهمة:** توحيد تخطيط صفحة السجلات ومناطق الإجراءات عبر composition مرن.  
**الأولوية:** P1  
**الحالة:** Not Started  
**وصف المشكلة:** PageHeader/actions/metrics/toolbar/quick filters/content موزعة بترتيبات ومسافات مختلفة؛ مطلوب تثبيت المواقع بلا تقييد وظائف الصفحات.  
**الهدف:** تطبيق تخطيط مرجعي slots-based على مكون مستقر بعد UI-003.  
**نطاق التنفيذ:** shell/compound components لمناطق records، لا CRUD.  
**الملفات المحتمل تأثرها:** `src/components/page-header.tsx`, `src/components/ui/list-page.tsx`, `records-toolbar.tsx`, `records-view.tsx`; **مكون RecordsPage مقترح فقط** إذا قرر UI-003 إنشاءه.  
**الخطوات التنفيذية:**
1. نفذ API slots/children واضحًا بحسب القرار المعماري؛ لا تقبل قائمة إجراء مغلقة.
2. افصل title/header actions عن toolbar actions، وmetrics/quickfilter/content/detail surfaces.
3. حدد gap/alignment/order logical start/end باستخدام tokens.
4. لا تثبت KPI presence أو action type أو number of columns.
5. حافظ على API عبر adapter/alias انتقالية عند الحاجة وسجل deprecation.
**الاعتماديات:** UI-003, UI-007.  
**معايير القبول:** page archetype يطابق ترتيب المناطق؛ صفحات تضيف export/import/print دون تعديل component؛ عدم مضاعفة New action؛ no DB import.  
**الاختبارات المطلوبة:** component tests slots optional/multiple, RTL order, responsive layout, visual baseline.  
**المخاطر المحتملة:** shell كبير/مرن أكثر من اللازم أو PageHeader consumer regression.  
**النتيجة المتوقعة:** layout واحد مع الإبقاء على تفاصيل كل route.  
**حجم العمل:** Large.

#### Task ID: UI-009
**اسم المهمة:** دمج API لـRecordsToolbar وTableToolbar دون كسر المستهلكين.  
**الأولوية:** P1  
**الحالة:** Not Started  
**وصف المشكلة:** duplicate toolbar contracts وdifferent sticky default، count/chip/panel APIs.  
**الهدف:** toolbar presentation/interaction مرجعي مع migration adapters مؤقتة.  
**نطاق التنفيذ:** كل 21 ظهورًا الحالية، nested pickers، `SearchInput`, panel controls.  
**الملفات المحتمل تأثرها:** `records-toolbar.tsx`, `table-toolbar.tsx`, `search-input.tsx`, `records-panels.tsx`, `records-view-toggle.tsx`, consumers in routes.  
**الخطوات التنفيذية:**
1. اكتب prop mapping لكل consumer: search, filters, sort, view modes, columns, action/end, children, count mode, sticky.
2. اعتمد one layout component; adapter maps old APIs until all consumers migrated.
3. وحّد labels/i18n، active filter chips and clear semantics, sort state, result counts, icon/text breakpoints.
4. preserve search focus ref, scanner Enter, voice search behavior, slash shortcut, compact mode, mobile layout.
5. migrate pilot customers/suppliers or products after data state criteria do not change.
6. remove adapter only after grep/import/dynamic tests show no consumer.
**الاعتماديات:** UI-003, UI-008, UI-013.  
**معايير القبول:** لا شاشة تغير معنى query؛ same action and mode capabilities; no hidden mobile actions; all old props supported or migrated.  
**الاختبارات المطلوبة:** toolbar unit/component tests, keyboard, mobile layout, localization, all consumer compile, grep zero legacy usage before removal.  
**المخاطر المحتملة:** focus loss, barcode scan behavior, old filter panel semantics.  
**النتيجة المتوقعة:** شريط مرئي واحد وAPI متسق.  
**حجم العمل:** Large.

#### Task ID: UI-010
**اسم المهمة:** تثبيت Design Tokens للأحجام والمسافات والأزرار والملخصات.  
**الأولوية:** P1  
**الحالة:** Not Started  
**وصف المشكلة:** design recipes موجودة لكن صفحات كثيرة تحدد height/radius/padding/color مباشرة؛ KPI grid and primary action variants differ.  
**الهدف:** قواعد control/record surface مع exceptions موثقة.  
**نطاق التنفيذ:** `design/styles.ts`, button/primary action/icon button, search/filter chips, KPI cards, table/action controls.  
**الملفات المحتمل تأثرها:** `src/design/styles.ts`, `src/styles.css`, `button.tsx`, `primary-action.tsx`, `icon-button.tsx`, `vortex-metric-card.tsx`, toolbars/filters.  
**الخطوات التنفيذية:**
1. اجمع قيم الاستخدامات عبر grep/visual baseline وقارن design system recipes.
2. عرف tokens named by role (recordControlSize, toolbar gap, metrics gap) فقط للقيم المتكررة، مع variants sm/md/touch.
3. حدد primary/secondary/icon button state matrix hover/active/focus/disabled/loading.
4. وحّد KPI density/typography/icon sizing while card count/content remain free.
5. استبدل literals في shared components أولًا، ثم routes ضمن ترحيل pilot؛ لا bulk replace غير آمن.
**الاعتماديات:** UI-002, UI-003, UI-008.  
**معايير القبول:** visual tests تقارن أزرار primary في 3 domains، search/tools alignment، KPI cards RTL/mobile; contrast/focus passes.  
**الاختبارات المطلوبة:** visual snapshots, axe/accessibility checks، lint.  
**المخاطر المحتملة:** تغيير عام في tokens يطال forms خارج scope؛ scope CSS classes careful.  
**النتيجة المتوقعة:** مظهر متناسق من recipes مشتركة لا literals.  
**حجم العمل:** Medium.

#### Task ID: UI-011
**اسم المهمة:** تطبيق sticky stack موحد لأدوات السجلات وشرائح الفلاتر.  
**الأولوية:** P1  
**الحالة:** Not Started  
**وصف المشكلة:** sticky prop منفصل و`RecordsToolbar` default sticky، بينما children/toolbar placement/scroll ancestor تختلف.  
**الهدف:** تثبيت toolbar وquick/active filter rows مع قياس ارتفاع stack ومراعاة root vs embedded contexts.  
**نطاق التنفيذ:** layout composition، `RecordsToolbar`/adapter، shell، `DataTable` top offset contract.  
**الملفات المحتمل تأثرها:** `records-toolbar.tsx`, `table-toolbar.tsx`, `records-view.tsx`, `data-table.tsx`, app/root layout, `styles.css`.  
**الخطوات التنفيذية:**
1. نفذ حسب scroll map UI-007: sticky top/root and CSS variable owner.
2. ضم quick filters/chips إلى sticky container، وأبق metrics/header خارج sticky حسب standard؛ لا تجعل كل KPI stack ثابتًا بلا سبب.
3. استعمل ResizeObserver على outer controls stack (toolbar + filter rows)، cleanup stable، DOM CSS var بلا state loop.
4. مرر measured stack height إلى DataTable حتى عندما toolbar sibling خارجه؛ وضح embedded override.
5. اختبر filter sheet, column picker, responsive wrapping, focus/scroll overlays, z-index.
**الاعتماديات:** UI-007, UI-008, UI-009.  
**معايير القبول:** controls+chips تبقى؛ لا محتوى مغطى؛ height changes تحدث offset؛ list/cards no false header; embedded dialog isolated.  
**الاختبارات المطلوبة:** E2E scroll tests at 320/768/1280, RTL/LTR, table scroll, popovers/sheets; visual snapshots.  
**المخاطر المحتملة:** sticky ancestors/overflow clip، mobile height eats viewport.  
**النتيجة المتوقعة:** كل أدوات تحكم السجلات accessible during browse.  
**حجم العمل:** Large.

#### Task ID: UI-012
**اسم المهمة:** إصلاح DataTable column geometry/header-body contract.  
**الأولوية:** P1  
**الحالة:** Not Started  
**وصف المشكلة:** detached header measurement/hidden column responsive width and logical pinning تحتاج proof؛ defect root cause في UI-006.  
**الهدف:** header/body/skeleton/footer columns use identical ordered visible model and stable widths.  
**نطاق التنفيذ:** DataTable + column registry/picker + responsive mapping; لا route-specific spacing patch.  
**الملفات المحتمل تأثرها:** `src/components/ui/data-table.tsx`, `records-column-picker.tsx`, `src/lib/records/column-registry.ts`, `src/design/breakpoints.ts`, failing routes only.  
**الخطوات التنفيذية:**
1. حول repro UI-006 إلى failing component/browser test.
2. طابق JS visibility filter مع CSS `hideBelow`/breakpoint mapping؛ قرر single source of truth أو test parity.
3. اجعل header/body colgroups/column order widths تستهلك descriptor/measurement واحدة؛ invalidation عند fonts/language/visibility/resize/data.
4. أصلح detached header/body horizontal scroll syncing / scrollbar geometry / RTL sticky first column طبقًا للسبب المقاس.
5. اختبر `<colgroup>`, empty/skeleton/rows/actions/all hidden except mandatory; maintain semantic table and screen reader.
6. قيّم fixed-vs-auto layout and width recipe؛ لا تعدّل minWidth per route إلا كمتطلب أعمدة حقيقي.
**الاعتماديات:** UI-006, UI-007.  
**معايير القبول:** rect geometry tolerance محددة وتنجح؛ no ghost columns; sort header/body correct; long text/hidden/pinned columns maintain alignment all viewports.  
**الاختبارات المطلوبة:** unit column visibility, component geometry, browser visual/e2e horizontal sync, RTL/LTR, dynamic resize.  
**المخاطر المحتملة:** sticky header/table layouts تختلف بين browsers، fixed layout alters wrapping.  
**النتيجة المتوقعة:** علاج في الأساس المشترك يستخدمه كل DataTable consumer.  
**حجم العمل:** Large.

#### Task ID: UI-013
**اسم المهمة:** توحيد quick filter/advanced filter state وعرض الحالة النشطة.  
**الأولوية:** P1  
**الحالة:** Not Started  
**وصف المشكلة:** QuickFilterBar مستخدم في بعض الصفحات فقط؛ customers/suppliers/milling tabs يدوي؛ Clear All semantics غير متساوية.  
**الهدف:** shared chip styling + state/clear/count contract مرن، دون إدخال domain predicate في UI.  
**نطاق التنفيذ:** Toolbar, QuickFilterBar, filter panels/chips، all routes inventoried.  
**الملفات المحتمل تأثرها:** `quick-filter-bar.tsx`, `records-panels.tsx`, toolbars, customer/supplier/milling routes, filter state helpers proposed if needed.  
**الخطوات التنفيذية:**
1. عرّف quick filter descriptors and criteria state ownership, selected, count scope.
2. migrate manual chips to QuickFilterBar where semantics are compatible; keep domain-specific tabs as slot if selection isn’t a simple filter.
3. expose active quick criterion and advanced criteria; filter badge counts exact active criteria per standard.
4. define separate clear behavior and clear-all action; ensure selection reset is intentional.
5. preserve filters on view-mode toggle; query key reset only when criteria change.
**الاعتماديات:** UI-003, UI-009, UI-005.  
**معايير القبول:** no hidden active filter; label/count semantics visible; clear individual/clear all tested; no extra DB fetch for presentation-only view change.  
**الاختبارات المطلوبة:** unit state transitions, chip keyboard/a11y, integration per customers/suppliers/product.  
**المخاطر المحتملة:** old chip behaviors tied to KPIs/tabs not equivalent to generic radio chip.  
**النتيجة المتوقعة:** visually and semantically coherent filter strips with domain flexibility.  
**حجم العمل:** Medium.

#### Task ID: UI-014
**اسم المهمة:** تعريف record activation and action propagation contract.  
**الأولوية:** P1  
**الحالة:** Not Started  
**وصف المشكلة:** DataTable `tr` click, RecordActivation wrapper, renderer click, nested buttons, toolbar callbacks differ; بعض screens row click acts as operation.  
**الهدف:** activation owner single and keyboard-accessible, independent from row actions.  
**نطاق التنفيذ:** RecordsView, DataTable, card/list renderers and route callbacks.  
**الملفات المحتمل تأثرها:** `records-view.tsx`, `data-table.tsx`, cards/list component files for customer/supplier/product/transfer/milling, screen routes.  
**الخطوات التنفيذية:**
1. implement test matrix click/Enter/Space/links/buttons/menu checkbox; nested controls should not bubble activation where needed.
2. choose semantics: native row click with accessible row/detail button? avoid `<tr role=button>` if cells contain controls; preserve table semantics.
3. ensure only wrapper or renderer binds event; remove redundant product/milling child handlers during migration only after functionality tests.
4. add row detail affordance if non-clickable portions need explicit button; no cursor pointer without action.
5. add per route interaction policy for detail/navigation/selection/operation and make action callbacks explicit.
**الاعتماديات:** UI-001, UI-003, UI-012.  
**معايير القبول:** click row once activates exactly once; nested actions only do their action; keyboard equivalent and focus visible; selector action does not open detail.  
**الاختبارات المطلوبة:** unit/component click propagation + keyboard, route e2e detail/action, accessibility checks.  
**المخاطر المحتملة:** table semantic changes impact row selection/keyboard users.  
**النتيجة المتوقعة:** predictable and safe record interaction.  
**حجم العمل:** Large.

#### Task ID: UI-015
**اسم المهمة:** توحيد detail surface mechanics وسياسة التفاصيل/العمليات.  
**الأولوية:** P1  
**الحالة:** Not Started  
**وصف المشكلة:** Drawer/Sheet/Dialog/side overlays متباينة؛ some full-page workflows and action dialogs must remain distinct.  
**الهدف:** shared shell (مقترح عند الحاجة) يثبت placement/accessibility/responsive mechanics؛ route owns content and data.  
**نطاق التنفيذ:** product, customer/supplier, invoice, inventory movement/settlement, transfer, custody and other detail patterns from UI-001.  
**الملفات المحتمل تأثرها:** existing `src/components/ui/sheet.tsx`, `dialog.tsx`, `vortex-drawer-dialog.tsx`, detail component files discovered; proposed `RecordDetailsDrawer` only if existing shell insufficient.  
**الخطوات التنفيذية:**
1. map existing details and mode; separate read detail from mutate operation/print/selection.
2. agree logical edge/left-side policy in Arabic/English; no one-side override that inverts unexpectedly.
3. centralize shell behaviors focus trap/restore/Escape/scroll lock/title/close/RTL and mobile full screen.
4. each domain passes id/data and permissions; lazy detail query with correct keys and loading/error states.
5. preserve list state on close/back, route full page when warranted; document exceptions.
**الاعتماديات:** UI-001, UI-014, UI-003.  
**معايير القبول:** details open correct record; actions independent; state preserved; permissions enforced; Drawer excluded for selector and write workflows absent explicit rationale.  
**الاختبارات المطلوبة:** shell component, keyboard/focus, responsive/RTL, detail query/errors, role-based route tests.  
**المخاطر المحتملة:** stale row snapshots, route data contract changes, overlay library constraints.  
**النتيجة المتوقعة:** a consistent detail mechanic without forcing a single workflow.  
**حجم العمل:** Large.

#### Task ID: UI-016
**اسم المهمة:** توحيد حالات loading/refresh/error/empty/load-more.  
**الأولوية:** P1  
**الحالة:** Not Started  
**وصف المشكلة:** مكونات shared موجودة لكن routes تعرض custom errors/toasts/skeletons وتختلف initial/background semantics.  
**الهدف:** واجهة حالات موحدة قابلة للتخصيص نصيًا ومحتوائيًا.  
**نطاق التنفيذ:** `RecordsView`, `DataTable`, `records-states.tsx`, connection states, route callers.  
**الملفات المحتمل تأثرها:** `records-states.tsx`, `connection.tsx`, `records-view.tsx`, `data-table.tsx`, representative route components.  
**الخطوات التنفيذية:**
1. define discriminated states: initial loading, data refreshing, next-page loading, initial error, background error with rows, empty dataset, empty filtered.
2. support state-specific retry and action slot while preserving query input/filter state.
3. align skeleton geometry by view and columns; shared EmptyState visual, page-provided copy/CTA.
4. ensure failed metrics do not block rows; no zero-as-success for unavailable KPI.
5. migrate custom state branches incrementally; preserve field/domain error wording.
**الاعتماديات:** UI-003, UI-009, UI-014.  
**معايير القبول:** each state distinguishable and translated; retry retains criteria; no error swallowed into empty; no layout jump on refresh.  
**الاختبارات المطلوبة:** component state matrix, query error/retry e2e, visual snapshots.  
**المخاطر المحتملة:** current toast behaviors are only error feedback for some route.  
**النتيجة المتوقعة:** stable states across Cards/List/Table.  
**حجم العمل:** Medium.

#### Task ID: UI-017
**اسم المهمة:** توحيد preference view mode وعموديات المستخدم.  
**الأولوية:** P1  
**الحالة:** Not Started  
**وصف المشكلة:** `usePersistedViewMode` per-screen localStorage key no user scope; many routes have own state/fallback/modes; column visibility persists separately.  
**الهدف:** documented storage scope and compatible hook across screens.  
**نطاق التنفيذ:** all view toggles, column registry, auth/user/company switch lifecycle.  
**الملفات المحتمل تأثرها:** `src/hooks/use-persisted-view-mode.ts`, auth/query lifecycle files, `column-registry.ts`, routes using mode state.  
**الخطوات التنفيذية:**
1. inventory current screen keys, defaults, supported modes; identify ones lacking hook or with different mode support.
2. decide preference is per browser user or per authenticated user; if account-scoped, namespace stable nonsecret user/company identifier and migration fallback.
3. handle logout/switch account, localStorage inaccessible, SSR hydration, invalid stored modes, screen renamed.
4. ensure stored mode is in supported modes; fallback if table/cards unavailable.
5. review column visibility scope/permissions; do not persist sensitive columns as permission override.
**الاعتماديات:** UI-001, UI-003, UI-014, auth architecture review.  
**معايير القبول:** all eligible screens save/restore; unsupported mode ignored; account switch follows documented policy; storage failure does not crash.  
**الاختبارات المطلوبة:** hook tests SSR/window unavailable/storage throws, user switch, per-screen isolation, route integration.  
**المخاطر المحتملة:** migration of old keys and cross-tenant stale preferences.  
**النتيجة المتوقعة:** stable predictable user view preferences.  
**حجم العمل:** Medium.

### المرحلة P2 — query, metrics, pagination, performance
#### Task ID: UI-018
**اسم المهمة:** إنشاء DataTable regression harness للهندسة والـsticky.  
**الأولوية:** P1 (بوابة قبل تعميم fixes)  
**الحالة:** Not Started  
**وصف المشكلة:** الجدول له detached header + scroll sync + visibility + sticky stack وبدون test واضح في المصادر المفحوصة.  
**الهدف:** test utilities/fixtures تثبت geometry & sticky across states.  
**نطاق التنفيذ:** component/Playwright أو browser test harness المتاح.  
**الملفات المحتمل تأثرها:** `data-table.tsx`, test directories for UI, package scripts/config إذا كانت موجودة؛ لا تضف E2E framework قبل فحص الموجود.  
**الخطوات التنفيذية:**
1. استكشف testing setup الحالي واختر runner موجودًا؛ إن لم يوجد، اقترح dependency/ADR بدل تثبيت غير معتمد.
2. ابن fixtures columns/rows for long labels, numbers, hidden, sortable, pinned, actions, empty, loading.
3. assert head/body visible order/rect within tolerance; resize/locale/hide toggle.
4. test detached header horizontal scroll mirrored in both directions and sticky top offset after quick filter wrap.
5. test keyboard/ARIA on sortable header and screen-reader duplicate header in detached mode.
**الاعتماديات:** UI-002, UI-006, UI-007.  
**معايير القبول:** reproducible test suite fails before fix and passes after; browser and viewport documented; no screenshot-only assertion for geometry if DOM assertion possible.  
**الاختبارات المطلوبة:** browser/component integration/visual.  
**المخاطر المحتملة:** jsdom cannot measure layout; cross-browser variance.  
**النتيجة المتوقعة:** change in shared table is regression protected.  
**حجم العمل:** Large.

#### Task ID: UI-019
**اسم المهمة:** ترحيل بحث/فلترة/ترتيب مجموعة المنتجات إلى source authoritative.  
**الأولوية:** P2  
**الحالة:** Not Started  
**وصف المشكلة:** products route fetches pages 50 then fuzzy/filters/sort on loaded products; total count is separate and KPI counts partial.  
**الهدف:** define full-catalog search semantics and query pagination with exact match counts when affordable.  
**نطاق التنفيذ:** `src/routes/_app.products.tsx`, existing product functions/server/domain/repos discovered, `productKeys`, product filters, indexes only after plan analysis.  
**الملفات المحتمل تأثرها:** products route, product domain Server Function/repository if exists; DB migrations only after index evidence.  
**الخطوات التنفيذية:**
1. confirm product access scope, custody exclusion, filter definitions and fields, role/cost permissions.
2. add/extend approved query endpoint/use case validated and authorized; preserve catalog modules and optional lookups.
3. support search Arabic/name/SKU/barcode, filters, stable sort and cursor; separate full count/matched count/loaded count.
4. use query key for all criteria; debounce network query, clear/reset cursor and ignore stale results.
5. define fuzzy behavior and disclose if fuzzy only within loaded/shortlisted candidates; do not silently lose typo search.
6. move aggregate status/min threshold counts to authoritative domain query after UI-005 definition; preserve action quotas/cost permissions.
7. measure query plan before indexes; select only needed fields and lazy-load detail enrichments.
**الاعتماديات:** UI-004, UI-005, UI-008, UI-009, UI-013.  
**معايير القبول:** search/filter/sort scope matches counts across >1 page; no duplicate/missing pages; product fields/custody exclusion/permissions remain; KPIs formula parity tested.  
**الاختبارات المطلوبة:** query/function unit & integration, SQL/RLS, Arabic/English/barcode cases, stale-request race, cursor insert/delete, KPI parity.  
**المخاطر المحتملة:** fuzzy semantics change; query/index cost; existing realtime enriched shape.  
**النتيجة المتوقعة:** complete product catalog results rather than current loaded batch.  
**حجم العمل:** Large.

#### Task ID: UI-020
**اسم المهمة:** معيار server-side search/filter/sort pagination ومكتبة adapters لكل مجال.  
**الأولوية:** P2  
**الحالة:** Not Started  
**وصف المشكلة:** routes تختلف: clients/suppliers 1000 cap, sales 50 page, settlements filters/options from fetched data, inventory page IDs then local fuzzy.  
**الهدف:** نقل queries الكبيرة للـBackend المعتمد بطريقة مجالّية وincremental.  
**نطاق التنفيذ:** inventory, sales, purchases, returns, supplier/customer, transfers, treasury, settlements, batches, milling records/custody بحسب UI-001+UI-004 classification.  
**الملفات المحتمل تأثرها:** domain routes and existing `src/functions/**`/`src/server/domains/**` repositories/query functions; query key factories; SQL migrations only when justified.  
**الخطوات التنفيذية:**
1. rank each route by data size, business risk, user demand, query cost; do not mass migrate all at once.
2. choose one read pattern/representative modest-risk route and define cursor/count/filters contract.
3. implement validated criteria whitelist and authorization/RLS; preserve business date/currency/ledger semantics.
4. add filters/sort before pagination and distinct option facets; use deterministic sort tie-breaker.
5. update route query keys/cache and realtime invalidations; use existing functions when present.
6. migrate one domain at a time with parity data tests; preserve local filtering only for complete small datasets.
7. add measured indexes after EXPLAIN and DBA approval; avoid broad indexes.
**الاعتماديات:** UI-004, UI-005, UI-019 pilot design, domain owners.  
**معايير القبول:** each migrated screen search/filter/sort acts on advertised full scope; `filteredCount` matches result; auth scope held; criteria changes reset page; no old results overwrite current.  
**الاختبارات المطلوبة:** server/domain unit+integration, RLS/permission, pagination filters/order, query race/cancel, load/perf baseline.  
**المخاطر المحتملة:** financial queries must retain ledger meaning; wide joins/count costly; realtime interactions.  
**النتيجة المتوقعة:** consistent server-backed list semantics where dataset warrants.  
**حجم العمل:** Large.

#### Task ID: UI-021
**اسم المهمة:** توحيد KPI/count query contracts مع الدقة والـcache.  
**الأولوية:** P2  
**الحالة:** Not Started  
**وصف المشكلة:** KPI cards presentation shared لكن metric fetching/aggregation/meaning غير shared؛ توجد أمثلة aggregate function مع fallback محلي وحدود 3000.  
**الهدف:** metrics domain-owned موثقة وخفيفة ومستقلة عن تحميل rows.  
**نطاق التنفيذ:** metrics في products/customers/suppliers/inventory/batches/transfers/settlements/treasury/milling/debts/sales/purchases بحسب UI-005.  
**الملفات المحتمل تأثرها:** existing metric hooks/functions/repos identified in UI-004, routes, query-keys. أي metrics endpoint جديدة مقترحة فقط بعد code map.  
**الخطوات التنفيذية:**
1. implement metric definitions from UI-005, grouped queries when same scope and query plan says efficient.
2. apply permission/tenant/date/warehouse scope identical to business source; never use client-loaded page as full aggregation accidentally.
3. isolate queries from list failure; states `loading|ready|error|not-authorized` as relevant.
4. set staleTime/invalidation tied to mutations and realtime ledger/stock changes.
5. remove misleading local fallback unless it is full-scope equivalent; if used, visibly mark scope/precision.
6. verify locale/system digits and currency unit via metric `type` explicit; avoid title keyword heuristics when callers know type.
**الاعتماديات:** UI-004, UI-005, UI-020 as needed.  
**معايير القبول:** formula parity with fixtures/authoritative ledger; card scope and unit stated; metrics failure does not block list; no full dataset downloaded solely for metrics.  
**الاختبارات المطلوبة:** unit aggregation semantics, server/SQL integration, role/tenant/warehouse filters, invalidation after mutations.  
**المخاطر المحتملة:** aggregate stale/cost, differences with financial closing/valuation.  
**النتيجة المتوقعة:** trustworthy summaries independent from page length.  
**حجم العمل:** Large.

#### Task ID: UI-022
**اسم المهمة:** مراجعة query keys وRealtime invalidation مع criteria/pagination/identity scope.  
**الأولوية:** P2 (إذا ظهرت scope/cache correctness issue تُرفع P0/P1)  
**الحالة:** Not Started  
**وصف المشكلة:** server-side criteria الجديدة، metrics, identity scope and realtime must share cache contract; الحالية متنوعة وتستدعي realtime.  
**الهدف:** query cache always represents complete query identity and changes invalidate dependent data only.  
**نطاق التنفيذ:** `src/lib/query-keys.ts`, domain key files, `src/lib/realtime.ts`, Auth QueryClient reset, migrated domains.  
**الملفات المحتمل تأثرها:** files confirmed by UI-001/004; no blanket invalidate without consumer analysis.  
**الخطوات التنفيذية:**
1. key factories distinguish list/count/metrics/detail/lookups and contain relevant criteria/scope/cursor.
2. inspect logout/company switch clearing; safely remove sensitive user-scoped data and test B after A.
3. for realtime paged joined rows, decide typed patch vs invalidate/re-fetch; no raw event into enriched row shape without mapper.
4. batch bursts/reconnect reconciliation; avoid refetching all pages per event when an exact targeted strategy is safe.
5. mutation invalidation table records affected keys, aggregate scope and required UI update.
**الاعتماديات:** UI-001, UI-004, UI-019/020/021.  
**معايير القبول:** no cross-user/company stale rows; realtime result authoritative after burst/reconnect; no duplicate/stale pages after sort/filter changes; requests bounded by tested policy.  
**الاختبارات المطلوبة:** query key unit, auth switch, realtime insert/update/delete/filter exit/join payload/reconnect, query race.  
**المخاطر المحتملة:** cache reset affects unrelated flows/offline-looking UI; wide invalidations.  
**النتيجة المتوقعة:** secure and predictable data freshness.  
**حجم العمل:** Large.

#### Task ID: UI-023
**اسم المهمة:** ضبط pagination/infinite loading وأداء قوائم البطاقات والقوائم.  
**الأولوية:** P2  
**الحالة:** Not Started  
**وصف المشكلة:** `DataTable` owns IntersectionObserver; custom cards/pages sometimes own sentinel; records append pages and render all loaded elements.  
**الهدف:** shared load-more contract and no duplicate requests; choose virtualization only by evidence.  
**نطاق التنفيذ:** DataTable, RecordsView/LoadMoreFooter, custom routes list/cards.  
**الملفات المحتمل تأثرها:** `data-table.tsx`, `records-view.tsx`, pages using `useInfiniteQuery`, runner tests.  
**الخطوات التنفيذية:**
1. audit callback stability and observer lifecycle; use callback ref/latch stable effect where needed.
2. align auto sentinel vs manual LoadMore per view and screen, avoid double sentinel/competing pagination owners.
3. expose load status/page size/loaded vs total accurately.
4. profile 1/5/20 pages and cards/list/table on target representative devices; measure React commit/DOM/memory.
5. if threshold exceeded, compare cursor windowing/virtualization options with table semantics/accessibility/print; propose separate task and dependency only if required.
**الاعتماديات:** UI-001, UI-018, UI-020.  
**معايير القبول:** one fetch per load trigger; no duplicate/missing records; repeated scroll safe; performance decision backed by measured threshold.  
**الاختبارات المطلوبة:** observer/component test, e2e sentinel visible repeatedly, paging consistency; performance budget test if infrastructure exists.  
**المخاطر المحتملة:** virtualized rows affect sticky, focus, printing, selection.  
**النتيجة المتوقعة:** stable progressive browsing without loading storms.  
**حجم العمل:** Medium.

#### Task ID: UI-024
**اسم المهمة:** مراجعة الاستعلامات والعلاقات والـindexes قبل أي تحسين DB.  
**الأولوية:** P2  
**الحالة:** Not Started  
**وصف المشكلة:** multiple enrichments and some broad queries/limits are visible; no production plan analysis was done.  
**الهدف:** optimize only proven bottlenecks while maintaining correctness/RLS.  
**نطاق التنفيذ:** migrated/large domains, joins, KPI aggregations, indexes.  
**الملفات المحتمل تأثرها:** repositories under `src/server/domains/**`, `src/server/shared/db/**`, SQL repository files/migrations found in schema, route queries while transitional.  
**الخطوات التنفيذية:**
1. inventory query call count/payload per list page; flag `.select('*')`, repeated loops, unnecessary enrichments, option facets from pages.
2. measure local representative plans and production-safe anonymized telemetry (no PII) when available.
3. inspect RLS policy plans and index usage together; test realistic tenant cardinality.
4. select required columns and batch joins/aggregate; fetch detail-only data lazily.
5. propose candidate composite/partial indexes with selectivity/order rationale, write overhead, rollback; do not apply speculative indexes.
**الاعتماديات:** UI-004, UI-019/020/021, observability/data availability.  
**معايير القبول:** before/after query plans and request counts documented; correctness and RLS tests pass; no index without workload justification/review.  
**الاختبارات المطلوبة:** repository integration and SQL plan review; load/perf tests where environment supports.  
**المخاطر المحتملة:** production plan/data differs from local; index write overhead.  
**النتيجة المتوقعة:** measured optimization and reduced avoidable payload/queries.  
**حجم العمل:** Large.

### المرحلة P3 — تعميم وترحيل الشاشات
#### Task ID: UI-025
**اسم المهمة:** ترحيل المنتجات إلى shared Records composition بعد استقرار العقد.  
**الأولوية:** P3  
**الحالة:** Not Started  
**وصف المشكلة:** cards/list/table main branch مرسومة داخل `_app.products.tsx`، وتكرار loading/empty/action/LoadMore؛ toolbar RT ومقاييس مستقلة.  
**الهدف:** استخدام slots/renderers مشتركة مع حفظ columns/per-field visibility/permissions/actions.  
**نطاق التنفيذ:** products cards/list/table, detail sheet boundary, quota/action, server search tasks.  
**الملفات المحتمل تأثرها:** `src/routes/_app.products.tsx`, `records-view.tsx`, product card/list/detail components الجديدة المقترحة تحت `src/components/products/` بعد اتباع النمط الموجود.  
**الخطوات التنفيذية:**
1. بعد UI-019، افصل controller/criteria from rendering دون تغيير quota, safe delete, realtime, module config, cost visibility.
2. نقل renderers إلى typed product components أو slots؛ `DataTableColumn[]` وcolumn registry يبقيان domain-owned.
3. اجعل activation في RecordsView/DataTable owner واحدًا وactions توقف propagation.
4. استبدل branches اليدوية shared loading/empty/load-more; Table uses shared sticky offset.
5. قارن visual/behavior قبل وبعد لكل mode وrole/module/lang.  
**الاعتماديات:** UI-008..018, UI-019, UI-021 as needed.  
**معايير القبول:** card/list/table fields/actions same; hidden cost never exposed; quota/safe deletion unchanged; one row click; no count mismatch.  
**الاختبارات المطلوبة:** product route e2e CRUD/action/detail/permissions/pagination/search/RTL/mobile; visual snapshots.  
**المخاطر المحتملة:** route طويل وفيه controls متشابكة مع form/detail/quota; realtime enriched rows.  
**النتيجة المتوقعة:** product screen uses shared structure without losing domain detail.  
**حجم العمل:** Large.

#### Task ID: UI-026
**اسم المهمة:** ترحيل directory archetype (customers + suppliers) إلى standardized shell.  
**الأولوية:** P3  
**الحالة:** Not Started  
**وصف المشكلة:** toolbar مشتركة TT لكن chips manual، queries محدودة 1000، KPIs ledgers، details/activity وcommunications لها differences.  
**الهدف:** reuse shell and query state while preserving separate customer/supplier business renderers and financial access.  
**نطاق التنفيذ:** `customers`, `suppliers`, relevant debt/ledger hooks and cards/list/details.  
**الملفات المحتمل تأثرها:** `_app.customers.tsx`, `_app.suppliers.tsx`, domain query functions/hooks, shared shell, `CustomerCommunicationMenu`/supplier components as needed.  
**الخطوات التنفيذية:**
1. implement separately after UI-020 domain read decision; remove 1000 cap or label only via correct server pagination.
2. migrate chips to shared filter contract if semantically equivalent; retain distinct debt/credit definitions.
3. ensure balance/ledger KPI authoritative and permission checked; do not expose sensitive fields in shared descriptor.
4. preserve communication, collection, edit/delete, official supplier exclusions and activity detail.
5. run regression on customer then supplier and compare domains.  
**الاعتماديات:** UI-009, UI-013..017, UI-020..022.  
**معايير القبول:** full-scope search/filter counts correct; ledger totals match fixtures; actions/details work and authorized; same header/action/toolbar layout.  
**الاختبارات المطلوبة:** customer/supplier integration/e2e, RLS/role, ledger parity, max data, empty/no-match, all view modes.  
**المخاطر المحتملة:** ledger semantics, customer custody associations, system cash partner handling.  
**النتيجة المتوقعة:** directory screens consistent but domain-specific.  
**حجم العمل:** Large.

#### Task ID: UI-027
**اسم المهمة:** ترحيل invoices/returns archetype للمبيعات والمشتريات.  
**الأولوية:** P3  
**الحالة:** Not Started  
**وصف المشكلة:** sales paged 50/client filters + direct sentinel; purchases manual load path; detail loads lines, print/collection/payment actions.  
**الهدف:** shared records layout and accurate page/query counters without conflating invoice detail/workflow.  
**نطاق التنفيذ:** `_app.sales.tsx`, `_app.purchases.tsx`, `_app.sales-returns.tsx`, `_app.purchase-returns.tsx`, nested product picker separately.  
**الملفات المحتمل تأثرها:** these routes, invoice functions/repositories, print/payment components, shared layout.  
**الخطوات التنفيذية:**
1. distinguish main invoice lists from POS/return create flows and nested product picker; do not migrate picker into full-page records shell blindly.
2. standardize list queries (scope/status/date/warehouse/customer/supplier, sort/cursor/count) using approved domain services.
3. keep detail lines lazy with query identity; avoid out-of-order line response after rapidly changing selected invoice.
4. separate row detail, print, collection/payment, cancel/return actions; preserve transactional constraints.
5. use same table and renderer composition where modes exist; maintain print/export semantics for all vs loaded rows.
**الاعتماديات:** UI-014/015/016/018/020/022/023; payment/printing owners.  
**معايير القبول:** correct paginated/filter match counts; no stale invoice lines; payment/print workflows unchanged; nested selector still selects product only.  
**الاختبارات المطلوبة:** financial integration/equivalence for mutations, list query criteria, print/detail/collect permissions, row action propagation, pagination.  
**المخاطر المحتملة:** financial write invariants and payment settlement coupling.  
**النتيجة المتوقعة:** consistent invoice lists while preserving workflow-specific operations.  
**حجم العمل:** Large.

#### Task ID: UI-028
**اسم المهمة:** ترحيل inventory/batches/warehouses/transfers/settlements records archetype.  
**الأولوية:** P3  
**الحالة:** Not Started  
**وصف المشكلة:** stock source/warehouse quantities and settlement transactions differ; transfers have custom cards/list; inventory enrichments; warehouses repair effect; KPI semantics vary.  
**الهدف:** shared display/sticky/query contracts without collapsing stock movement, transfer, and maintenance semantics.  
**نطاق التنفيذ:** `_app.inventory.tsx`, `_app.batches.tsx`, `_app.warehouses.tsx`, `_app.transfers.tsx`, `_app.settlements.tsx`.  
**الملفات المحتمل تأثرها:** these routes, stock/transfer/batch/settlement repositories/functions, inventory valuation and KPI hooks, card/list components.  
**الخطوات التنفيذية:**
1. establish query scope per selected warehouse/owner and inventory state definitions before UI migration.
2. move counts/value/expiry metrics to authoritative aggregates if UI-005 confirms; preserve batch fallback consistency.
3. migrate custom transfer cards/list and inventory/card routes into render slots, table through DataTable.
4. settlement row click opens detail; adjustment action opens write workflow only from action; preserve permission gate `canManageSettlement`.
5. warehouse default repair effect remains in domain/route mutation/service, not RecordsPage. verify actions do not trigger row click.
6. test sticky with large minWidth, mobile horizontal scroll, stock cost access.
**الاعتماديات:** UI-008..024, domain inventory/financial owner signoff.  
**معايير القبول:** correct quantities/warehouse/scope, row actions unchanged, KPI parity, table geometry and sticky, no cost/stock leakage.  
**الاختبارات المطلوبة:** stock ledger/inventory integration, warehouse multi-scope, transfer state action, batches warningDays/expiry, RLS.  
**المخاطر المحتملة:** owner-type distinction, costing methods, operational actions must stay explicit.  
**النتيجة المتوقعة:** consistent list shell with correct stock domain semantics.  
**حجم العمل:** Large.

#### Task ID: UI-029
**اسم المهمة:** ترحيل treasury/opening balances/debts/settlements/other finance surfaces.  
**الأولوية:** P3  
**الحالة:** Not Started  
**وصف المشكلة:** finance domains use different currencies/books/multi-section workflows and dynamic details; some KPI are financial aggregates and some screen is entry form, not just list.  
**الهدف:** standardize list regions while preserving accounting logic and entry workflows.  
**نطاق التنفيذ:** `treasury`, `opening-balances`, `debts`, settlement and other screens confirmed in UI-001.  
**الملفات المحتمل تأثرها:** relevant routes, ledger/statement hooks, finance repository/functions, shell/details.  
**الخطوات التنفيذية:**
1. classify each route as record directory, report, statement, entry wizard, or mixed; apply records shell only to record surface.
2. preserve currency/date/ledger balance semantics and statement navigation. Avoid aggregating across currencies or unposted journals.
3. debts detail collection sheet and treasury vessel cards remain separate functional zones; slot them without forced layout order if non-record blocks required.
4. opening balances: separate editable multi-domain opening workflow from any resulting list/table; do not force three view modes on form.
5. establish authorized aggregates; no client sum from paged ledger.
**الاعتماديات:** UI-004, UI-005, UI-008..024; finance domain owner review.  
**معايير القبول:** accounting balances parity on accepted fixtures; no cross-currency sum; correct payment/collection/opening flows; report and record routes classified distinctly.  
**الاختبارات المطلوبة:** finance integration/equivalence, authorization, date/currency, statement/detail, query scope.  
**المخاطر المحتملة:** material accounting correctness; partial feature scope.  
**النتيجة المتوقعة:** consistent surface without treating financial workflow as generic CRUD.  
**حجم العمل:** Large.

#### Task ID: UI-030
**اسم المهمة:** ترحيل milling/custody/catalog and picker archetypes.  
**الأولوية:** P3  
**الحالة:** Not Started  
**وصف المشكلة:** `milling.records` has custom bar and potential duplicate card click; `milling.customer-statement` combines view with milling/delivery/print operations; catalog tabs have specialized make/unit filters; pickers select records.  
**الهدف:** reuse shell only where semantic contract matches, maintain milling/custody workflows and selector behavior.  
**نطاق التنفيذ:** `_app.milling.products.tsx`, `_app.milling.records.tsx`, `_app.milling.customer-statement.tsx`, `_app.catalog.tsx`, POS/purchase POS search/pickers.  
**الملفات المحتمل تأثرها:** routes, existing milling services/modals, catalog card/list, product pickers, shared quick filters.  
**الخطوات التنفيذية:**
1. distinguish full-page record lists from context selector modal and from statement/operation modes.
2. migrate custom milling controls/quick tabs only where selection criteria compatible; keep operation toolbar actions in explicit slots.
3. ensure click opens history/details only; milling/delivery actions remain separate and no duplicate activation.
4. preserve selectedRow and operation modal linkage, print output, custody ownership and permissions.
5. catalog tab filter facets and columns depend on current tab; keys include tab and dataset scope.
**الاعتماديات:** UI-001, UI-003, UI-013..017, UI-020/021/022, UI-014.  
**معايير القبول:** correct choice vs detail vs action semantics; criteria survive mode switch; no hidden role-scoped data; per-tab options and counts correct.  
**الاختبارات المطلوبة:** milling operation integration, custody balance parity, catalog tabs, picker selection, print/history actions, RTL/mobile.  
**المخاطر المحتملة:** ownership/milling status domain semantics and mixed mode-specific query.  
**النتيجة المتوقعة:** flexible migration of specialized operational screens.  
**حجم العمل:** Large.

#### Task ID: UI-031
**اسم المهمة:** توحيد حالات page-level export/import/print/actions.  
**الأولوية:** P3  
**الحالة:** Not Started  
**وصف المشكلة:** action locations and responsive hiding differ; some `end` items are hidden below lg/xl; export scope may be loaded-only.  
**الهدف:** consistent placement and complete access for each role/viewport, with explicit export scope.  
**نطاق التنفيذ:** all routes with primary/secondary/export/import/print/refresh actions.  
**الملفات المحتمل تأثرها:** `page-header.tsx`, toolbar API, `primary-action.tsx`, action menus, route components/export services.  
**الخطوات التنفيذية:**
1. inventory action list/priority/permission and whether works from loaded/filtered/full scope.
2. migrate primary action to header slot and repeated controls to secondary/overflow slot based on standard.
3. use shared variants; maintain per-domain action order if defined and hide only with equivalent accessible overflow.
4. ensure action exports all filtered matches vs current loaded page as label indicates.
5. test mobile long localized labels and keyboard menu.  
**الاعتماديات:** UI-008..010, UI-020.  
**معايير القبول:** primary action consistent; no duplicated new action; all role-available actions reachable at all widths; export scope correct.  
**الاختبارات المطلوبة:** responsive visual/e2e, export count parity, role/permission, keyboard menu.  
**المخاطر المحتملة:** third-party print/export flows and route-specific intent.  
**النتيجة المتوقعة:** predictable actions without restricting modules.  
**حجم العمل:** Medium.

#### Task ID: UI-032
**اسم المهمة:** إتمام الوصولية والترجمة وRTL/LTR على مكونات السجلات.  
**الأولوية:** P3  
**الحالة:** Not Started  
**وصف المشكلة:** radio/sort/clickable cards and detached table heads have potential accessibility/translation edge cases.  
**الهدف:** keyboard/screen reader/i18n behavior consistent end-to-end.  
**نطاق التنفيذ:** toolbars, filters, DataTable, cards/list activation, details shell, actions, chips.  
**الملفات المحتمل تأثرها:** all shared components and migrated screen renderers, i18n catalogs, no new strings hardcoded.  
**الخطوات التنفيذية:**
1. audit focus order, tab stops, arrow keys for radio/segments, Enter/Space, Escape, focus restore, aria labels/expanded/controls.
2. fix nested interactive semantics and table duplicate head announcements.
3. localize all common toolbar/filter/sort/clear/action strings through existing i18n contract; domain labels remain route-supplied.
4. verify date/number/phone/currency bidirectional rendering and logical alignments in RTL/LTR.
5. run automated axe plus manual keyboard/screen reader spot checks where available.
**الاعتماديات:** UI-009, UI-012, UI-014, UI-015, UI-017, migrations.  
**معايير القبول:** no critical automated a11y issue; all icons named; keyboard completes all core operations; language switching no mixed generic copy.  
**الاختبارات المطلوبة:** axe/browser, keyboard E2E, locale snapshots and manual screen-reader.  
**المخاطر المحتملة:** changing legacy focus behavior, translated text overflow.  
**النتيجة المتوقعة:** accessible and localized record surfaces.  
**حجم العمل:** Medium.

#### Task ID: UI-033
**اسم المهمة:** تقرير deprecation/cleanup للمكونات البديلة والـAPI غير المستخدمة.  
**الأولوية:** P3  
**الحالة:** Not Started  
**وصف المشكلة:** `ListPage`/`SummaryStrip` and some Vortex alternatives may have no route usage, but search alone does not prove absence of indirect/import consumers.  
**الهدف:** reduce parallel implementations after migration evidence.  
**نطاق التنفيذ:** `ListPage`, `SummaryStrip`, Vortex search/table alternatives, adapters, old route markup.  
**الملفات المحتمل تأثرها:** `list-page.tsx`, `vortex-search-input.tsx`, `vortex-table-header.tsx`, `vortex-streaming-table.tsx`, related exports/barrel files and tests.  
**الخطوات التنفيذية:**
1. grep/TS language references/import graph/barrels/tests/docs/dynamic imports.
2. for components used outside route screens, decide retain, adapter, deprecate, or remove only with explicit approval.
3. add deprecation notices and migrate consumers before deletion; avoid deleting user changes.
4. remove duplicate markup/hooks only after regression tests and lint confirm no imports.  
**الاعتماديات:** UI-001, UI-009, UI-025..030.  
**معايير القبول:** no hidden consumer; all replacement contracts documented; no parallel live systems for same use case without reason; npm lint/typecheck/build.  
**الاختبارات المطلوبة:** grep/compile, component tests and route regression after removal.  
**المخاطر المحتملة:** library/barrel consumers outside current routes or extension modules.  
**النتيجة المتوقعة:** simpler long-term maintenance without premature deletion.  
**حجم العمل:** Medium.

#### Task ID: UI-034
**اسم المهمة:** مراجعة نهائية وrollout مرحلي وقياس القبول.  
**الأولوية:** P3  
**الحالة:** Not Started  
**وصف المشكلة:** shared component changes can affect dozens of screens; compile success alone does not prove interaction/visual parity.  
**الهدف:** release plan with gates, rollback, and signoff.  
**نطاق التنفيذ:** all migrated archetypes, quality gates and product/finance/inventory owners.  
**الملفات المحتمل تأثرها:** test configs/scripts, docs, feature config only if existing pattern supports it; no new flag by default.  
**الخطوات التنفيذية:**
1. run full lint/typecheck/build/unit/integration/SQL tests applicable.
2. browser E2E matrix with representative route per archetype and full routes targeted by release.
3. compare visual baselines and query counts/latency/aggregate parity with UI-002 baseline.
4. review permissions, RLS, account/company switching, realtime reconnect, keyboard/RTL/mobile.
5. use existing deployment/feature rollout process; do not invent a feature flag or staged DB schema without owner approval.
6. document known exceptions, evidence, and rollback path.  
**الاعتماديات:** all tasks selected for scope, especially UI-018, UI-020..032.  
**معايير القبول:** no blocking regressions; core operations parity; all checklists signed off by UI/domain/security; `npm run lint` and approved tests pass.  
**الاختبارات المطلوبة:** all test layers; E2E and visual; database/RLS equivalence and performance as applicable.  
**المخاطر المحتملة:** environment/data scale mismatch; parallel feature release.  
**النتيجة المتوقعة:** measurable, safe adoption of one records experience.  
**حجم العمل:** Large.

---

## 18. الاعتماديات والملفات المتوقعة
### 18.1 مصفوفة الاعتماديات
| المهمة | تعتمد على |
|---|---|
| UI-001 Inventory | — |
| UI-002 Baseline | UI-001 |
| UI-003 Architecture decision | UI-001, UI-002 |
| UI-004 Data/backend plan | UI-001, UI-002 |
| UI-005 Metrics definitions | UI-001, UI-004 |
| UI-006 Table repro | UI-001, UI-002 |
| UI-007 Sticky scroll map | UI-001, UI-002, UI-003 |
| UI-008 Layout slots | UI-003, UI-007 |
| UI-009 Toolbar unification | UI-003, UI-008, UI-013 |
| UI-010 Tokens | UI-002, UI-003, UI-008 |
| UI-011 Sticky implementation | UI-007, UI-008, UI-009 |
| UI-012 Table repair | UI-006, UI-007; harness UI-018 is acceptance gate |
| UI-013 Filters | UI-003, UI-009, UI-005 |
| UI-014 Interaction contract | UI-001, UI-003, UI-012 |
| UI-015 Detail shell | UI-001, UI-014, UI-003 |
| UI-016 States | UI-003, UI-009, UI-014 |
| UI-017 Preferences | UI-001, UI-003, UI-014 |
| UI-018 Table/sticky test harness | UI-002, UI-006, UI-007 |
| UI-019 Products data pilot | UI-004, UI-005, UI-008/009/013 |
| UI-020 Other server query adoption | UI-004, UI-005, UI-019 pilot patterns |
| UI-021 KPI aggregates | UI-004, UI-005, UI-020 as appropriate |
| UI-022 Query/realtime cache | UI-004, UI-019/020/021 |
| UI-023 Pagination/performance | UI-018, UI-020 |
| UI-024 DB query/index audit | UI-004, UI-019/020/021 |
| UI-025 Products UI migration | UI-008..018 and UI-019/021 |
| UI-026 Customer/supplier migration | UI-009/013..017 and UI-020..022 |
| UI-027 Sales/purchase/returns | UI-014..018, UI-020/022/023 |
| UI-028 Inventory/stock ops | UI-008..024 + domain signoff |
| UI-029 Finance routes | UI-004/005/008..024 + finance signoff |
| UI-030 Milling/catalog/pickers | UI-001/003/013..017/020..022 |
| UI-031 Page actions | UI-008..010, UI-020 |
| UI-032 Accessibility/i18n | UI-009/012/014/015/017 and migrations |
| UI-033 Cleanup | UI-001, UI-009, UI-025..030 |
| UI-034 Final rollout | all in-scope implementation tasks |

### 18.2 ملفات مشتركة معروفة مرشحة للتغيير
- `src/components/ui/records-toolbar.tsx`
- `src/components/ui/table-toolbar.tsx`
- `src/components/ui/search-input.tsx`
- `src/components/ui/records-panels.tsx`
- `src/components/ui/quick-filter-bar.tsx`
- `src/components/ui/records-view-toggle.tsx`
- `src/components/ui/records-view.tsx`
- `src/components/ui/data-table.tsx`
- `src/components/ui/list-page.tsx`
- `src/components/ui/records-states.tsx`
- `src/components/ui/connection.tsx`
- `src/components/ui/records-column-picker.tsx`
- `src/lib/records/column-registry.ts`
- `src/hooks/use-persisted-view-mode.ts`
- `src/design/styles.ts`, `src/design/breakpoints.ts`, `src/styles.css`
- `src/components/ui/primary-action.tsx`, `button.tsx`, `icon-button.tsx`, `src/components/page-header.tsx`
- root/app shell source (path must be confirmed from `src/routes/__root.tsx` imports) for actual scroll ancestor.

### 18.3 مسارات domain/route محتمل تأثرها
الحد النهائي يضبط بعد UI-001؛ مرشحو النطاق الأولي: 
`_app.products.tsx`, `_app.customers.tsx`, `_app.suppliers.tsx`, `_app.sales.tsx`, `_app.purchases.tsx`, `_app.sales-returns.tsx`, `_app.purchase-returns.tsx`, `_app.inventory.tsx`, `_app.batches.tsx`, `_app.warehouses.tsx`, `_app.transfers.tsx`, `_app.settlements.tsx`, `_app.treasury.tsx`, `_app.opening-balances.tsx`, `_app.debts.tsx`, `_app.milling.products.tsx`, `_app.milling.records.tsx`, `_app.milling.customer-statement.tsx`, `_app.catalog.tsx`, plus POS/purchase POS selectors, expenses and other routes found in full inventory.

مسارات Backend جديدة **ليست مؤكدة الوجود**: Server Functions/Use Cases/repository aggregate contracts تُضاف فقط إن لم يوجد بديل قائم وبعد اتباع ADR-001/004/005. مكون `RecordsPage`/`RecordDetailsDrawer` ومسارات ProductCard components المذكورة في المهام **مقترحة فقط** وليست أسماء متحققة كموجودة.

---

## 19. استراتيجية الاختبارات الشاملة
### 19.1 Design/visual
- Snapshot/component comparisons للـPageHeader primary actions في products/customers/suppliers/invoices: موقع/ارتفاع/أيقونة/padding/radius/focus/disabled/loading.
- toolbar order/search width/filters/sort/view/columns/actions، chips active/inactive/count. Viewports: 320/375/768/1024/1440 px أو breakpoints الفعلية بعد التحقق.
- RTL وLTR، long Arabic/English labels، browser zoom 200%، dark/light themes إذا متاحة.
- card grid gaps/columns, list row density and table head/body; empty/loading/error/refresh snapshots.
- لا تثبت screenshot pixel equality لقيم بيانات ديناميكية؛ استخدم fixture deterministic وإخفاء animation.

### 19.2 Sticky
- root page scroll + embedded dialog scroll: toolbar/chips remain in expected stack; `DataTable` head offset measured after wrapping/filter count change.
- cards/list do not display/retain table header; switching view cleans previous observer/callback.
- horizontal scroll head/body sync both directions, RTL scrollLeft semantics, sticky/pinned first column, scrollbar present/hidden.
- verify no content covered, no jump, popover/sheet z-index, top offset beneath header/sidebar, browser resize/font loaded.

### 19.3 Actions/details
- row click/keyboard activation opens one correct detail; card activation not doubled by child handler.
- row action (edit/delete/activate/collect/adjust/print/copy/WhatsApp) does not activate row; destructive confirm and permissions unchanged.
- data selector selects/closes picker without detail; specific write action opens operation workflow and leaves row body behavior independent.
- drawer closes with Escape/backdrop/close; focus returns to opener; query/filter/sort/page/scroll selection maintained; async details race does not display previous record lines.
- role tests for product cost/customer balance/delete/settlement administration; RLS verified in backend integration, not merely DOM hidden.

### 19.4 Data/query correctness
Fixtures per domain include 0 records, one page, >1 page, cap exceedance, Arabic/Latin/diacritics/normalization, duplicate timestamps, nulls, long values, unauthorized records, time-zone boundaries, multiple warehouses, currencies.
- Search by each promised field; complete scope; current request wins in rapid typing; stale/cancelled request cannot overwrite.
- combine search + 2 filters + sort + cursor; counts correspond to same query; filter changes reset cursor; sorting stable; no duplicate/missing rows on insert/delete between pages.
- query parameter whitelist prevents arbitrary field/order; RLS/company scope for list, detail, exact count, KPI and facets.
- exact total/matched/loaded counts independent; network page size bounded; count requests not per keystroke absent justification.
- metric totals parity against authoritative source for supplier/customer ledgers, stock quantities/value, batches, invoices and settlements; test each metric’s stated scope.
- invalidation after create/update/delete/status, ledger, stock, realtime and reconnect; no stale KPI.

### 19.5 Table geometry
- 1/2/10/20 columns; no explicit width + min width; fixed width px/rem/Tailwind; hidden, hideBelow, permission-hidden, reordered if supported, action column, first column sticky.
- head/body and detached head/body colgroup order/count/rect; resize and hide/show/locale change; skeleton → real rows; long wrapped/non-wrapped content; empty/loading/load-more/footer.
- assert `header` is above exact cell; ensure `aria-sort`, scope and duplicate head announcement rules; screenshot confirms rect assertions.

### 19.6 Test layers and quality gates
- UI unit tests for pure filter/query serialization/mode preference/state transitions.
- component tests for keyboard/props/states/slots; DOM tests alone لا تكفي للأبعاد.
- integration tests for server functions, authorization, repository query/cursor/metrics and RLS.
- e2e/browser tests for sticky, scroll axes, details/actions and per-archetype route.
- visual regression for shared design changes and representative route per archetype.
- `npm run lint` (known project command), typecheck/build scripts found in package/CI, existing server/data tests; follow current CI exact set. Do not claim passed until run.
- DB acceptance/equivalence tests for financial/stock semantics; index plan tests are environment dependent.

---

## 20. المخاطر وخطة التخفيف
| الخطر | التخفيف |
|---|---|
| كسر تعديل المستخدم الموجود في `src/routeTree.gen.ts` | لا تلمسه؛ اعمل على branch/working copy يحفظه، راجع status قبل وبعد كل مرحلة. |
| تغيير معنى KPI أو عدد الرصيد والمخزون | مواصفات formula/source/scope، fixtures، domain owner approval، parity before UI migration. |
| نقل filter إلى الخادم يغير typo/Arabic semantics | corpus اختبار عربي/لاتيني، إبقاء fuzzy helper كطبقة UX معلنة، rollout per domain. |
| invalidation/realtime يكرر page requests أو يحقن rows ناقصة | typed cache shape, one strategy patch/refetch, burst/reconnect tests. |
| sticky offset غير صحيح بسبب overflow/root scroller | UI-007 DOM map + browser tests; one measured owner variable; embedded override. |
| DataTable detached head geometry عبر browser | geometry E2E, browser matrix; retain semantic body table; avoid CSS per route. |
| تكرار onClick يسبب عمليات مرتين | UI-014 single activation owner and interaction tests. |
| oversharing cost/ledger through counts/detail/columns | backend authorization/RLS and role tests; no UI-only permission. |
| API migration breaks unseen uses | exhaustive import/JSX search, adapter, staged deprecation, no removal before zero consumers. |
| package/test infrastructure not available | discover existing tools; propose new dependency separately, no unapproved framework. |
| aggregate count slow/high cardinality | benchmark; cached/approx display if accepted; avoid exact count per keystroke. |
| virtualization degrades accessibility/print/selection | profile first; separate decision/task and regression gates. |
| localStorage cross-user preference bleed | confirm device-vs-user policy; namespace/clear on auth switch if account-specific. |
| schedule/domain breadth causes regressions | pilot one master-data screen and one transactional/operational screen; move archetypes sequentially; feature gate only if existing rollout pattern. |

---

## 21. التنفيذ التدريجي وتجنب كسر الشاشات
1. **No big bang.** ابدأ UI-001/002/decisions؛ لا تنفذ تغييرات DB والواجهة معًا بلا parity gate.
2. **Pilot components separately:** أولًا `DataTable` harness/bug fix، ثم sticky/toolbar, ثم mode shell.
3. **Pilot archetypes:**
   - دليل master data (products أو suppliers) لتغطية cards/list/table/actions/KPI.
   - سجل معاملات (sales أو settlement/transfers) لتغطية detail/rows/permissions/long pagination.
   - لا تبدأ migrations على صفحة إنشاء أو picker وتعتبرها list page.
4. **Compatibility adapter:** اترك old prop API يعمل خلال انتقال مع compile warnings/deprecation أو internal wrapper، حسب eslint/TS conventions. لا تغير كل route في نفس PR.
5. **Data migration independent:** routes القديمة تبقى على query contract الحالي حتى تكون service/query الجديدة tested؛ UI adapter can render old data but must not label partial counts as full.
6. **Per-screen checklist before merge:** behavior inventory، screenshot matrix، role tests، query criteria/count, export scope, realtime, saved mode.
7. **Shared component release gate:** بعد تعديل common component، اختبر route ثانية مختلفة المجال قبل دمجها/تعميمها.
8. **Database changes separate:** review Kysely repository/migration/RLS/index and rollback; لا تغيّر schema بسبب styling task.
9. **Deprecation after migration evidence:** search all files (including tests/docs barrels); only then remove alternatives. No blanket file rewrites.
10. **Rollback:** كل domain migration قابلة للرجوع دون إزالة function/schema قديم إلى أن parity/rollout accepted. أي feature flag يستخدم pattern قائم فقط؛ لا ينشأ flag بلا owner.

---

## 22. معايير اكتمال المشروع
المشروع يعتبر مكتملًا بعد تحقق جميع المعايير التي تنطبق على النطاق الموافق عليه:
1. inventory كامل يغطي كل routes/record surfaces/embedded pickers، مع exceptions مُبررة.
2. page layout/toolbar contract واحد يحدد مواضع المناطق والـslots ولا يقيد actions أو columns أو محتوى record.
3. buttons/search/filters/metric/table surfaces تتبع tokens/recipes واختبارات visual؛ أي sizing exception موثق.
4. toolbar + quick filters sticky في كل record list المعتمدة؛ table head تحتها؛ no overlap أو jump عبر RTL/responsive/embedded.
5. DataTable geometry tests تثبت header/body/column picker/head detached alignment وإخفاء الأعمدة/scroll.
6. row click/details/actions وفق policy لكل archetype؛ لا operation غير متوقعة من click body؛ keyboard/detail focus functional.
7. لكل count/KPI source/formula/scope/loading/error/cache/invalidation documented؛ لا hidden page-local partial count يتصرف كإجمالي.
8. لكل dataset كبير قرار local/server موثق؛ البحث والفلترة والفرز والpagination يعمل على النطاق المعلن مع auth/RLS.
9. no duplicate/missing rows/stale results under query changes, scroll/load more, realtime burst/reconnect.
10. all supported view preferences work under stated per-user/per-device policy; unsupported modes safely fallback.
11. states, responsive, localization and accessibility satisfy checklist.
12. `npm run lint`, project typecheck/build, relevant tests and visual/browser acceptance pass; changed files and known gaps documented.
13. لا إزالة لوظيفة، صلاحية، print/export/import، أو process domain؛ أي استثناء معتمد ومختبر.
14. لا تغييرات خارج task scope أو تعديل Git المستخدم؛ migrations/index changes have explicit review/evidence.

---

## 23. قائمة تحقق نهائية
### Discovery and architecture
- [ ] كل route من `src/routes/_app*.tsx` مصنف، مع nested list/selector/report surfaces.
- [ ] كل Toolbar/Search/Filter/View/Table/KPI/Detail component usages حُصرت من الاستيراد حتى JSX.
- [ ] كل page query, key, scope, pagination, local/server operations وmetric source موثقة.
- [ ] سبب عدم استخدام `ListPage` والقرار النهائي لمصيرها/RecordsPage محسوم.
- [ ] التعارض بين route Supabase reads وADRs الحالية عولج بخارطة انتقال متفق عليها.
- [ ] Git baseline preserved؛ modification `src/routeTree.gen.ts` ما زال للمستخدم ولم يُلمس.

### Layout and shared controls
- [ ] Header/title/actions/metrics/toolbar/chips/content/detail slots موثقة ومطبقة.
- [ ] زر الإضافة الرئيسي والإجراءات الثانوية لها موقع/recipe موحد، مع extra actions مفتوحة.
- [ ] Toolbar API واحد أو adapter migration موثق؛ لا toolbar ثالث.
- [ ] Quick filter state/count/clear متزامن مع advanced filter/search وفق semantics.
- [ ] mobile does not silently hide actions; scan/focus/voice/search contract محفوظ.

### Sticky and table
- [ ] scroll ancestor/root/top offset verified from app shell.
- [ ] toolbar + quick filters sticky، height changes measured; embedded surfaces isolated.
- [ ] table head under stack only in table mode; no overlap, jump, or clipping.
- [ ] header/body/colgroup use same visibility/order/width; hide/show/pin/action columns tested.
- [ ] horizontal scroll and RTL/LTR sync pass; no per-screen margin patch for structural bug.

### Interactions and data
- [ ] each screen has documented body-click policy: detail/route/select/none.
- [ ] row actions do not bubble; modal/detail is distinct from operation write flow.
- [ ] drawer/dialog keyboard/focus/back state works; full-screen exceptions justified.
- [ ] search/filter/sort results correspond to full advertised scope, or state local loaded scope clearly.
- [ ] total/matched/loaded counts distinct; KPIs exact definition and authoritative source.
- [ ] RLS/authorization applies to list/detail/count/KPI/facets/actions; role tests pass.
- [ ] pagination stable, criteria reset cursor, no duplicate/missing rows; stale requests ignored.
- [ ] cache/realtime keys/invalidation and account/company switch are tested.
- [ ] DB indexes only after measured query plans and reviewed migration.

### Completion gates
- [ ] cards/list/table loading/empty/error/refresh consistent; domain copy/actions retained.
- [ ] all screens remain responsive/accessible/localized, Arabic and English, RTL and LTR.
- [ ] export/import/print scopes and actions preserved.
- [ ] `npm run lint`, typecheck/build, unit/integration/E2E/visual tests in scope pass.
- [ ] no unverified claims; constraints and remaining exceptions are stated.
- [ ] final diff contains only approved files; no commit unless separately requested.

---

## ملاحظات ختامية وحدود الدقة
- هذه الخطة استندت إلى الملفات الحالية لا إلى تقرير سابق فقط؛ مثال مهم هو تأكيد استدعاءات Supabase المباشرة في routes رغم ADRs الداخلية، وتأكيد أن table header detached implementation موجودة بالفعل، لا اقتراح بنائها من الصفر.
- الأرقام المذكورة في §3.3 هي نتائج بحث source محددة وليست إحصاء جميع الصفحات؛ اختلاف عدد النتائج بين grep patterns يعكس اختلاف النمط والـwrapper والنتائج المتكررة. لا تستخدمها لتسعير التنفيذ أو إعلان تغطية 100%.
- لم تُفحص قاعدة بيانات حية أو مخططات indexes/RLS كاملة، ولم تُشغّل lint/build/browser tests ضمن إعداد الخطة؛ لا يوجد ادعاء عن نجاحها أو عن performance في production.
- مصفوفة §5 تسجل حالات مؤكدة أو مستوى «يحتاج تدقيق» بصراحة. يجب إغلاق هذا النقص في UI-001 قبل اعتبار الخطة جاهزة للتنفيذ الجماعي.
- لا يُعدل `src/routeTree.gen.ts` ولا أي ملف تطبيق في هذه المهمة؛ إنشاء هذه الوثيقة هو الناتج الوحيد المطلوب.
