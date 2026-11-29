# الخطة الشاملة الموحدة لإعادة تصميم Realtime والتحديث اللحظي والكاش

> التاريخ: 2026-11-29
>
> الحالة: خطة توثيقية معتمدة للتنفيذ المرحلي؛ لم يُنفذ تغيير في الكود أو قاعدة البيانات.
>
> الهدف: إنشاء نظام تحديث لحظي موحد، سريع، آمن، قابل للتشخيص والصيانة، يعمل فوق PostgreSQL/Supabase Realtime وTanStack Query، ويغطي المستويات التي تفوق العرض الفردي للمتصفح.
>
> المصدر النهائي للحقيقة: PostgreSQL عبر Supabase أو NestJS API.
>
> Realtime هو فقط إشعار للتحقق وإعادة المصالحة؛ ليس مصدرًا للكتابة؛ وليس بديلًا عن Offline؛ ولا يضمن استرجاع الأحداث الفائتة أثناء الانقطاع.

## القرار المعماري

اعتمد البنية التالية:

1. PostgreSQL يخطر Supabase Realtime بتغييرات الجداول المنشورة.
2. Supabase Realtime ينقل إشارات صغيرة للمتصفح.
3. مدير اشتراكات مركزي في الفرونت اند يملك القنوات ويمنع تكرارها.
4. كل domain يعرّف query keys وRealtime contracts وshape mappers.
5. Realtime يدفع patch سريعًا للصفوف المسطحة فقط، ويرسل invalidate/refetch للصفوف المركبة أو المجاميع.
6. عند reconnect يزداد تحديث الخادم لا الاعتماد على payload المفقود.
7. mutations تمر عبر NestJS المعتمد، وتنفذ PostgreSQL transaction مع نتائج موثوقة.
8. React Query يمثل cache قراءة مؤقتًا فقط؛ لا يمثل offline database ولا مصدرًا للرصيد أو الفاتورة.
9. كاش NestJS In-Memory يظل ككاش أداء فقط ويُبطل عند mutation أو TTL.
10. لا تستخدم الواجهة Supabase RPC للكتابة بعد اكتمال نقل domain.

## لماذا لا نكتفي بحالة المنتج الحالية؟

تم التحقق من الوضع الفعلي:

- يوجد Supabase Realtime publication في Docker وفي Supabase Cloud.
- يوجد hook مشترك في `src/lib/realtime.ts`.
- توجد اشتراكات مستقلة في POS، المصروفات، المخزون، المشتريات، الأرصدة الافتتاحية والطحن.
- hook المشترك لا مركز القنوات ويعيد فتح اشتراكًا باسم قناة لكل mount.
- على الشاشة الواحدة قد يُستخدم Hook مباشر وHook مشترك ودستور React Query في وقت واحد.
- Realtime لا يعيد أحداثًا جاءت أثناء فصل القناة.
- بعض الصفحات تفتح قناة بدون حالة عرض واضحة لـSUBSCRIBED/CHANNEL_ERROR/TIMED_OUT.
- POS يعيّن حالة React يدوياً بدلاً من query key contract موحد.
- Mutation screens تكرر invalidateQueries لكل نطاق يدويًا؛ هذا مناسب مؤقتًا لكنه صعب الصيانة.
- بعض الجداول المنشورة لا تشمل كل الجداول التي يستهلكها دفتر أو تقرير أو dashboard.
- كاش NestJS لا يتلقى Supabase Realtime ولا يعكس تغييرًا بالضرورة قبل TTL أو إبطال صريح.
- التحقق الفعلي لا يثبت أن الأحداث تصل لمستخدمي الويب بعد reconnect؛ لا توجد اختبارات live للتدفق الكامل.

## مبادئ أعلى معايير الأداء

### A. عدد القنوات والشبكات

- لا تفتح قناة لكل صف أو لكل query.
- قناة واحدة لكل جدول معترق بfilter معتمد أو قناة domain واحدة حسب نطاق الشاشة.
- استخدم الاشتراك فقط للصفحات المفتوحة أو cache نشط يحتاج تحديثًا.
- استخدم debounce موحدًا للأحداث المتتابعة.
- لا تعدل cache للتغييرات التي لا تؤثر في query المفتوح.
- لا تستخدم setQueryData لصف raw insert/row enriched إن كان payload ليس كاملًا.

### B. المال والمخزون

- لا يُعتمد على payload Realtime لحساب رصيد أو قيد.
- أي صفحة مالية أو مخزنية تعالج event كإشارة invalidate/refetch.
- mutations تنتظر result من الخادم وتبطل domain keys فور نجاحها.
- لا توجد optimistic write يمنع تحميل البيانات أو يخفي فشل الخادم.
- `INSERT/UPDATE/DELETE` لا يعدل رصيدًا ماليًا في cache يدويًا.
- القاعدة المصدرية هي PostgreSQL/transaction/Nest؛ التحديث العرضي فقط.

### C. شكل cache موحد

كل domain يملك تعريفًا واضحًا للمفاتيح:

- all.
- list.
- detail.
- count.
- meta.
- metrics.
- ledger/report.

لا تستخدم key عامة فقط مثل `["inventory"]` عند حاجة قفل warehouse أو شركة أو employee.

### D. الأمان والـRLS

- لا يشتغل realtime لو لم يكن RLS مفعلاً على الجدول.
- لا يُنشر جدول مالى لم ينفذ له policy محكمة.
- لا يمرر filter عميل أو warehouse بدون تحقق RLS.
- لا يرسل Realtime payload حساسًا للعميل إذا لا يستطيع المستخدم قراءته مباشرة عبر Supabase.
- لا يعتمد العميل على معرفات filter كأمن؛ RLS يجب أن يحكم الوصول دائمًا.
- لا تضف جدولًا إلى realtime publication قبل تدقيق policy الخاص به.

### E. التجاوب بعد الانقطاع

- عند reconnect، تنفذ مصالحة كاملة للـactive queries فقط.
- عند visibilitychange، تنفذ مصالحة إذا مرّت مدة debounce/reconcile.
- عند timeout أو channel error، تعرض حالة التحذير وتعمل poll/refetch fallback.
- لا يتظاهر Realtime بأنه استعاد الأحداث المفقودة.
- لا تستمر mutation retry خارج transaction.

### F. سهولة الصيانة

- قناة واحدة لمسار reuse.
- إعدادات domain داخل `src/domains/<domain>/realtime.ts`.
- key factory واحد داخل `src/lib/query-keys.ts` أو domain keys.
- عدم وضع Supabase channel في route/component.
- عدم وضع table mapper في route/component.
- اختبار الوحدة والاختبار المتكامل ثابتان في المستودع.

## نطاق الجداول المرتبط بـRealtime

### موجّه للنشر حاليًا

هذه الجداول موجودة فعليًا في publication المحلي والسحابي، مع وجوب التحقق من صحة RLS على أي بيئة عميل:

- company_settings
- customer_ledger
- customer_payments
- customers
- inventory
- product_batches
- products
- purchase_invoice_items
- purchase_invoices
- purchase_return_items
- purchase_returns
- sales_invoice_items
- sales_invoices
- sales_return_items
- sales_returns
- stock_movements
- stock_transfers
- suppliers
- warehouses

### جداول مطلوبة للمصالحة العامة

قبل إضافتها للنشر، نفذ استعلامات RLS والمفاتيح والـfilters:

- journal_entries
- journal_entry_lines
- opening_balance_documents
- opening_balance_lines
- expense_entries
- expense_payments
- expense_lines
- custody_ledger
- custody_entries/warehouse balances حسب أسماءها الفعلية
- treasury_vouchers
- treasury_voucher_lines إن وجدت
- production_orders
- production_order_items
- batch/stock valuation views إن كانت قابلة للتغيير وليست views عرضية

لا تنشر جدولًا لمجرد أن route يبحث فيه. النشر يخضع لنموذج RLS، الحجم، حساسية البيانات، وحاجة الشاشة الفعلية.

## التصميم المستهدف للملفات

لا تنفذ بنية جديدة عشوائيًا؛ استخدم نمط الملف الموجود ثم وسّعه.

### ملفات جديدة مقترحة

```text
src/domains/realtime/
  realtime-manager.ts
  realtime-subscriptions.ts
  realtime-status.ts
  realtime-types.ts
  realtime.test.ts

src/domains/inventory/realtime/
  inventory-realtime.ts
  inventory-realtime.test.ts

src/domains/sales/realtime/
  sales-realtime.ts

src/domains/purchases/realtime/
  purchases-realtime.ts

src/domains/customers/realtime/
  customers-realtime.ts

src/domains/expenses/realtime/
  expenses-realtime.ts

src/domains/accounting/realtime/
  accounting-realtime.ts

src/domains/treasury/realtime/
  treasury-realtime.ts

src/domains/milling/realtime/
  milling-realtime.ts
```

### ملفات موجودة ينبغي تحسينها ثم توحيدها تدريجيًا

- `src/lib/realtime.ts`: يبقى كواجهة compatibility أو ينتقل إلى re-export manager؛ لا يُترك مسارًا ثانويًا يفتح channels مستقلة.
- `src/lib/query-keys.ts`: يوسّع typed factories ويزيل المفاتيح الضائعة/التعارضات تدريجيًا.
- `src/router.tsx`: يحدد network/retry/reconnect/refetch policy فقط، وليس subscriptions.
- `src/routes/__root.tsx`: يبقى provider ويربط RealtimeManager/session lifecycle إن كان المصمم مركزيًا.
- POS routes: تستبدل القنوات اليدوية بأجهزة اشتراك domain.
- Expense hook: يحوّل إلى expense realtime contract موحد.
- Inventory/daily journal: تستبدل calls المباشرة بالنطاق المركزي.

### لا تنقل قاعدة Supabase

لا تنقل publication إلى NestJS. Supabase Realtime يظل مستقبل PostgreSQL.

NestJS مسؤول عن:

- mutations ومعاملات حقيقية.
- cache read الخلفية وإبطال مفاتيحها.
- health and diagnostics.
- authorization checks للتحكم في نقطة التطبيق.

Supabase مسؤول عن:

- PostgreSQL وRLS وRealtime publication.
- إرسال حدث تغيّر صف.

الواجهة مسؤولة عن:

- الاشتراك.
- cache reconciliation.
- عرض حالة القناة.

## عقد RealtimeManager

يجب أن يدير المدير وظائف التالية:

```ts
interface RealtimeManagerContract {
  subscribe(subscription: RealtimeSubscription): RealtimeSubscriptionHandle;
  unsubscribe(handle: RealtimeSubscriptionHandle): Promise<void>;
  reconcile(scope: RealtimeScope): Promise<void>;
  reconcileAll(): Promise<void>;
  getStatus(): RealtimeStatusSummary;
  clearSession(): Promise<void>;
}
```

المتطلبات:

- register reference counts، نفس الاشتراك لا يفتح القناة مرتين.
- channel key ثابت لكل (schema/table/filter/auth scope).
- subscribe فقط بعد المصادقة وتم بناء المستخدم وscope.
- unsubscribe عند sign-out أو identity/company change.
- clear session query cache قبل الاشتراك الجديد.
- status per channel: connecting/subscribed/error/timed-out/closed.
- diagnostic لا يشمل بيانات المستخدم أو payload حساسًا.
- error fallback: active query invalidate/refetch.
- reconnect debounce لمنع تغطية requests.
- visibility and online reconciliation.
- cleanup عند unmount وعدم تسرب timers/listeners.

لا تستخدم Math.random في channel names؛ كل قناة لها اسم مسجل ثابت حسب domain/table/filter.

## عقد الاشتراك

```ts
interface RealtimeSubscription {
  domain: string;
  table: string;
  schema?: "public";
  filter?: string;
  queryKeys: readonly (readonly unknown[])[];
  mode: "patch" | "invalidate";
  debounceMs: number;
  rowMapper?: (payload: RealtimePayload) => unknown | null;
  onInsert?: (row: unknown) => void;
  onUpdate?: (row: unknown) => void;
  onDelete?: (row: unknown) => void;
}
```

قواعد mapper:

- patch فقط للصفوف الخام المسطحة.
- invalidate للenriched rows وجداول joins والتقارير والإحصاءات.
- لا يدمج INSERT مجهولًا في cached row إذا كان مفقودًا category/unit/warehouse.
- لا يعيد حساب رصيد أو كلفة من row payload؛ يستخدم refetch.
- لا تغير sort/filter من payload؛ refetch بعد الـevent.

## query key contract

أي domain migration يجب أن يعرّف مفاتيحًا typed.

مثال مقترح:

```text
productKeys.all
productKeys.list(criteria)
productKeys.detail(id)
productKeys.count(criteria)
productKeys.meta()

inventoryKeys.all
inventoryKeys.list(warehouseId)
inventoryKeys.value(warehouseId)
inventoryKeys.itemDetail(productId, warehouseId)

customerKeys.all
customerKeys.detail(id)
customerKeys.ledger(id)
customerKeys.statements(id)

expenseKeys.all
expenseKeys.list(filters)
expenseKeys.detail(id)
expenseKeys.summary(filters)

salesKeys.all
salesKeys.list(filters)
salesKeys.detail(id)
salesKeys.customerMovements(customerId)

purchaseKeys.all
purchaseKeys.list(filters)
purchaseKeys.detail(id)

accountingKeys.all
accountingKeys.entries(dateRange)
accountingKeys.entry(detail)
accountingKeys.trialBalance(range)
```

لا تستخدم invalidateQueries without exact root/prefix unless it is deliberately global. لا تشارك مفاتيح المصروفات مع Inventory بواسطة بادئة عامة.

## تسلسل نقل الصفحات

نفذ حسب الأولوية التالية:

### المرحلة 0: baseline واختبارات قبل تعديل

1. أنشئ نسخة احتياطية Supabase وcommit الكود.
2. سجل قائمة publication في Docker وCloud.
3. نفذ اختبار live من نافذتين لأربع أحداث أساسية: products, inventory, sales_invoices, expense_entries.
4. سجل ما تعمل وما لا تعمل.
5. قِس عدد القنوات وعدد refetchات لـburst خمس أحداث.
6. لا تغير publication أو publication tables في هذه المرحلة.

معيار خروج المرحلة:

- baseline موثق بصور أو logs اختبارات.
- baseline latency وrequest count معروف.
- لا توجد تغييرات على البيانات الفعلية.

### المرحلة 1: manager skeleton

أنشئ RealtimeManager منفردًا، مع API حسب العقد أعلاه.

نفذ أولًا:

- subscribe/unsubscribe.
- reference count.
- status store.
- reconnect reconciliation.
- session clear lifecycle.
- deterministic channel names.
- removeChannel cleanup.

لا تنقل hooks قديمة في هذه المرحلة.

معيار خروج:

- ينشئ اختبار unit قناة واحدة للاشتراكات المتعددة.
- ينفك اشتراك بعد آخر handle.
- لا يتكرر عند mount/unmount سريع.
- status يظهر لحظيًا.
- تسجيل sign-out ينظف الاشتراكات والquery cache.

### المرحلة 2: migration of POS

استبدل القنوات المباشرة في POS sales وpurchase POS:

- products.
- customers/suppliers.
- warehouses.
- inventory.
- company_settings.

قواعد:

- inventory event invalidate/refetch حسب warehouse.
- product update patch only primitive fields، ثم refetch enriched catalog.
- product insert/delete reconcile list.
- لا تقفل/تبيع بناءً على cache إذا كان المخزون stale.
- لا تجعل `customer` raw payload مهمًا في العلاقات؛ إن كانت joined استخدم refetch.
- لا تعدل product catalog ببيانات ناقصة.

معيار خروج:

- نافذت POS تغيرت بمنتج أو مخزون من نافذة ثانية.
- لا تبيع كمية أكبر من balance الرسمي نتيجة payload قديم.
- product insert لا يظهر missing joins.
- warehouse filter يعمل.
- reconnect يعيد المخزون الحالي.

### المرحلة 3: inventory and journal

استبدل hooks في:

- inventory route.
- journal route.

ينبغي أن يتم التعامل هنا كـinvalidate/refetch للمركبات والإحصاءات، لا كـpatch مالي.

معيار خروج:

- حركة مخزون تنشئ update واحد لأرصدة الشاشة.
- journal entry الجديدة لا تظهر قبل اكتمال القيد الفعلي.
- يوم/warehouse filter لا يختلطان.

### المرحلة 4: expenses

انقل expense realtime إلى domain contract.

- لا patch bare row.
- invalidate expenseKeys.all وdetail/summary حسب event.
- refetch on reconnect.
- coalesce burst 400ms.
- لا تكشف أسماء حساسة في status أو logs.

معيار خروج:

- اعتماد/اعتراض/سداد يصيب list/detail/summary.
- approve/reversal لا يعرض حالة قديمة بعد event.
- reconnect يجلب الحالة النهائية.

### المرحلة 5: sales, purchases, suppliers, customers

استبدل subscriptions الفردية تدريجيًا أو أضف domain contracts.

قواعد:

- invoice rows وledger وbalances وreturn key invalidation معًا.
- supplier/customer balance changes لا تعرض cached balance بعد mutation ناجح طويلًا.
- purchases and sales use separate keys.
- detail and list and metrics have explicit keys.
- نداءات direct Supabase table reads ليست جزءًا من source mutation.

معيار خروج:

- إنشاء فاتورة من نافذة يظهر في قائمة النافذة الأخرى.
- تعديل أو إلغاء/مرتجع يحدّث total وbalance.
- supplier/customer statement يتجه إلى server answer.

### المرحلة 6: milling, treasury, production

- custody ledger/tables يجب أن تنشر فقط بعد تأكيد RLS وحاجة domain.
- treasury voucher changes invalidate voucher, cash register, customer/supplier ledger حسب relation.
- production changes invalidate order history and inventory and cost sources explicitly.
- لا تنشر aggregate views لا تعمل كـtables مناسبة للاشتراك.

### المرحلة 7: backend cache

تحسين CacheService ونمط الإبطال:

- كاش read فقط؛ لا يدعم offline operations.
- TTL domain-specific.
- prefix invalidation عند mutations.
- في Catalog: invalidate على product/customer/supplier/warehouse mutation.
- في reports: invalidate تقرير domain عند source update.
- لا يثق cache Nest في إعادة تشغيل أو TTL فقط؛ mutation يرجع updated state صريحًا.
- لا يزيد إلى Redis إلا إذا أثبتت قياسات load الحاجة ومحتوى الجلسة.

معيار Redis: لا تقترح أو تضف Redis حاليًا إلا فشل قياس cache capacity أو scaling multi-instance؛ Redis ليس ضرورة لحل Realtime.

### المرحلة 8: publication and RLS audit

قبل إضافة جدول جديد:

1. تأكد أن RLS enabled.
2. اختبر policy للمستخدم authenticated owner/manager/cashier/warehouse كما يلزم.
3. اختبر أن المستخدم لا يستقبل صفًا من منشأة أخرى.
4. اختبر SELECT وRealtime payload لكل دور.
5. أضف الجدول إلى migration جديدة.
6. نفذ test في Docker ثم linked cloud.
7. لا تستخدم `ALTER PUBLICATION` يدويًا خارج migration.

جدول جديد لا يُنشر فقط لأن Realtime Hook يحتاجه؛ يجب أن يكون عميلًا مع query key وآلية reconciliation موجودة.

### المرحلة 9: observability

أضف حالة قناة مرئية في صفحة developer/diagnostics أو logs فقط:

- channel name.
- status.
- last subscribed at.
- last event at.
- last reconcile at.
- reconcile count.
- refetch count.
- error code only، بلا payload row.

لا تعرض أسماء/أرقام عملاء أو مواد في log عامة.

### المرحلة 10: اختبار كامل واختبار تحميل

نفذ اختبارين لكل domain:

- live event.
- reconnect event.

حالات إلزامية:

- insert/update/delete.
- RLS scope.
- sign-out/change identity.
- warehouse filter.
- date range filter.
- enriched joined row.
- same-row burst.
- repeated mount/unmount.
- reconnect with missed event.
- tab switch/visibility.
- backend down.
- stale cache.
- mutation success then realtime failure.
- mutation success ثم mutation failure.
- same operation from two tabs.

قِس:

- قناة واحدة لكل scope.
- refetch count per burst.
- delta latency between DB commit and UI reconcile.
- cache hit ratio.
- no stale row after 5 seconds after reconnect.
- no duplicate rows.
- no cross-company row.
- no RPC write in UI.

## اختبارات استخدامية محددة

### POS مبيعات

في نافذتين متصلتين بنفس terminal/شركة:

1. تفعيل/تعطيل/حذف منتج في نافذة المنتج.
2. تحديث سعر المنتج ووحدته.
3. تغيير المخزون في نافذة مخزون ثانية.
4. إنشاء فاتورة في نافذة بيع ثانية.
5. تأكد أن نافذة POS الأولى لا تبيع مخزونًا قديمًا.
6. قطع socket Realtime لمدة دقيقة بدون قطع HTTP.
7. أعد الاتصال وتأكد من جلب المخزون والفواتير النهائية.

### المشتريات والموردون

1. إنشاء فاتورة شراء.
2. تحديث balance المورد.
3. إنشاء ledger movement أو دفع.
4. فتح statement supplier في نافذتين.
5. تأكد أن النتيجة هي نفس closing balance.

### المصاريف

1. إنشاء draft.
2. submit/approve/reject/post/pay/reverse.
3. تأكد أن list/detail/summary يتغيران مرة واحدة أو محدودة.
4. افصل Realtime وأعد إلحاق mutation عبر HTTP.
5. عد الاتصال وتأكد أن state النهائي وصل من الخادم.

### المخزون اليومي والقيود

1. حركة مخزون من purchasing/sale/adjustment.
2. المخزون يتغير في inventory route.
3. القيد يظهر في daily journal فقط بعد commit.
4. لا يعتبر Realtime payload هو القيد النهائي.

### identity/session

1. sign-out يزيل subscriptions وcache.
2. sign-in مستخدم آخر لا يرى cache domain القديم.
3. change role/warehouse/company لا يستقبل old scopes.
4. reconnect لا يعيد channel قديمًا.

## سياسة الفصل عن الباك اند

عند إسقاط NestJS:

- لا تُغلق Supabase Realtime تلقائيًا.
- يمكن للاشتراكات الحالية استلام تغييرات مباشرة.
- لا تُجرى mutations من الواجهة.
- يجب إظهار حالة `Server unavailable` وليست `Offline` حقيقية.
- mutation يرجع خطأ ولا تضف إلى queue.
- active reads من Supabase يجب أن تعيد `error`/fallback مع keep stale cache مع وضع واضح "بيانات قديمة؟".
- لا يستخدم stale inventory لإتمام بيع.
- عند عودة backend، invalidate active queries ومصالحة مخزون/فاتورة.

عند إسقاط Supabase Realtime فقط:

- NestJS/mutations تعمل.
- React Query refetch عند reconnect أو interval أو visibility.
- لا تظهر الواجهة وكأن البيانات محدثة لحظيًا.
- runtime يراقب channel error ويستخدم poll fallback محددًا.

## سياسة الكاش

### React Query

- Query data expires حسب staleTime domain.
- لا تستخدم cache كعملية write.
- keepPreviousData يسمح برؤية الصفحة السابقة فقط؛ لا يساوي صراحة بيانات جديدة.
- active queries فقط يتم reconcile عند realtime event.
- gcTime لا يعني offline persistence؛ مجرد memory cleanup.
- clear on identity/session change.

قواعد staleTime مقترحة أولية:

- static meta/lookups: 5–30 minutes.
- products list: 30–60 seconds.
- inventory/balance: 10–30 seconds أو realtime-driven invalidate.
- financial list/detail: 15–30 seconds plus realtime.
- reports/metrics: 30–60 seconds plus explicit invalidation.
- POS live stock: server refetch on reconnect and mutate, لا تعتمد cache وحدها.

هذه القيم قابلة للقياس؛ لا تجعلها تصلبًا قبل benchmark.

### NestJS CacheService

- TTL حسب domain لا قيمة عامة دائمًا.
- prefix invalidation عند product/customer/supplier/warehouse mutations.
- لا cache mutations.
- لا cache sensitive user-specific reports إلا بكتالوج مفتاح محكم.
- cache key يتضمن tenant/company/warehouse عند وجود scope.
- Redis اختياري لاحقًا فقط عند instance scaling قياسه مطلوب.

### PWA Cache

PWA لا يعتبر Offline ERP:

- cache JS/CSS/image assets فقط.
- لا cache API mutation responses as source.
- لا cache dynamic SQL/Supabase/Nest responses as data operation.
- preserve static asset cache.
- service worker لا يخفي نسخة قديمة على التحديث.
- عند تحديث الحزم، update prompt/reload محكم.

## migration PostgreSQL المطلوبة

نفذ migrations جديدة للتغييرات فقط، وليس تعديل ترحيلات قديمة منشورة.

لكل جدول جديد للنشر:

```sql
BEGIN;

DO $$
DECLARE
  v_table text;
  v_missing text[] := ARRAY[]::text[];
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    -- values after explicit RLS audit
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_table
    ) THEN
      EXECUTE format(
        'ALTER PUBLICATION supabase_realtime ADD TABLE public.%I',
        v_table
      );
    END IF;
  END LOOP;
END;
$$;

COMMIT;
NOTIFY pgrst, 'reload schema';
```

لا تنفذ على بيانات عميل قبل:

- backup قاعدة.
- dry-run migrations.
- local Docker validation.
- RLS test.
- cloud drift check.
- migration linked بعد موافقة منفصلة.

## تعريفات Realtime status

واجهة المستخدم تعرض حالة واحدة من:

- Live: الاشتراك connected والـHTTP healthy.
- Syncing: reconciling active queries.
- Reconnecting: socket disconnected or retry.
- Server unavailable: Nest/Supabase API unavailable.
- Stale: وصلنا إلى cache قديم ولم يكتمل reconcile.
- Read-only: لا يعمل Socket فقط، HTTP public read ممكن حسب السياسة.

لا تقول الواجهة "Offline" إلا إذا كانت الميزة Offline مفعلة لاحقًا؛ الحالة الحالية هي network/server unavailable.

## معايير قبول نهائية

1. قناة واحدة فقط لكل subscription scope، لا تكرار channel names.
2. لا يوجد `.channel` مباشر في route/ component إلا داخل manager/domain contract أو شبكة موافقة مؤقتة تؤخذ ثم تُبدل.
3. mutation يعاد عبر Nest transaction ولا يستخدم RPC في الواجهة.
4. Realtime لا يحسب رصيدًا أو قيدًا أو مخزونًا.
5. enriched row يستقبل invalidate/refetch فقط.
6. reconnect يعيد reconcile active query keys.
7. identity change clears domain cache/channel.
8. RLS يمنع cross-company/cross-role event.
9. offline disconnection لا يبدي success ولا يستهلك queue كتابة.
10. backend down لا يسمح ببيع inventory stale.
11. realtime down لا يتعطل HTTP؛ يوجد fallback poll/refetch.
12. publication لا ينشر جدولًا بلا RLS.
13. نشر الجدول تم عبر migration ولا عبر يدوي.
14. Docker وCloud publication متطابقان حسب المعايير المعتمدة، أو فرق موثق ومبرر.
15. React Query keys typed/exactة ولا تستخدم invalidate عشوائيًا في domain جديد.
16. Nest CacheService يبطّل بعد mutations الحساسة.
17. PWA static cache لا يعترض version updates.
18. اختبارات live وunit وe2e والتقاط حالة reconnect ناجحة.

## خطة الاختبار التفصيلية

### Unit tests

- patch array.
- patch envelope.
- patch infinite pages.
- unknown shape no-op.
- insert duplicate no duplicate.
- delete unknown no crash.
- debounce burst.
- reconnect reconcile.
- channel reference count.
- identity clear.
- filter exit.
- no cache stale shape.

### Component tests

- subscribe/unsubscribe at mount/unmount.
- status transition subscribed/error/timedout/closed.
- no subscription after sign-out.
- no cross-warehouse state.
- no stale page after reconnect.

### Integration tests

- DB insert/update/delete triggers Supabase event.
- event reaches exactly one channel scope.
- RLS denies unauthorized payload.
- refetch gets server enriched shape.
- no duplicate row.
- backend mutation invalidates cache and realtime reconciles.
- backend restart leaves UI stale only until reconcile.

### E2E tests

- نافذة POS ونافذة أخرى لمنتج/stock.
- عميل ومورد ودفعات.
- المصاريف lifecycle.
- المخزون والقيود.
- فصل وإعادة Realtime socket.
- فصل Nest backend.
- فصل Supabase API بدون Internet خارجية.

### Benchmark

المقاييس إلزامية:

- channel count.
- event latency DB commit → UI reconcile.
- refetch count per event burst.
- cache hit rate.
- mutation response time.
- backend cache hit/miss ratio.
- DOM update time for first visible row.
- memory usage in two-hour usage session.

لا تعتبر تحسينًا نسبة أسرع فقط؛ يلزم أن يكون دون duplicates أو stale data.

## استراتيجية البناء والنشر

نفّذ في الفرع أو بيئة معزولة:

```text
1. baseline build.
2. unit and integration tests.
3. local Docker build app/backend.
4. local Supabase migration dry-run.
5. apply migration to local database after backup.
6. browser live test.
7. cloud migration dry-run.
8. migration cloud after explicit approval.
9. update production app/backend.
10. browser cache reset test.
11. monitor realtime status 24 hours.
```

لا تستخدم `docker builder prune -a` ولا `docker system prune -a` ولا `docker compose down -v`.

لا تستخدم db reset لقاعدة فيها بيانات العميل.

## rollback

قبل التنفيذ خذ:

- نسخة Git commit.
- backup Supabase Database.
- لقطة publication tables المحلية والسحابية.
- لقطة صور Docker قبل التحديث.

عند فشل:

1. توقف نشر المرحلة التالية.
2. أعِد صورة frontend/backend السابقة.
3. أعِد الكود السابق؛ لا تدمج manager جديد مع hooks قديمة.
4. لا تحذف migration publication قبل التأكد أن الجدول غير مستخدم؛ استخدم migration عكسية.
5. لا تعالج مشكلة Realtime بإعادة RPC قديمة.
6. لا تسترجع قاعدة بيانات بيانات العميل إلا بإجراء استعادة معزول وموافق عليه.

## أمر البدء الموحد للـAgent

استخدم الأمر التالي فقط بعد موافقة منفصلة على بدء التنفيذ:

```text
نفذ الخطة docs/plans/UNIFIED_REALTIME_REDESIGN_PLAN.md من المرحلة 0 إلى المرحلة 10.
نفذها مرحلة بمرحلة؛ لا تنتقل إلى المرحلة التالية قبل أن تنجح مرحلة الاختبار السابقة.
لا تعدل migration قديمة؛ أنشئ migration جديدة فقط بعد audit RLS وbackup وdry-run.
لا تدمج manager جديدًا مع القنوات القديمة قبل اكتمال migration صفحة محددة واختبارها.
لا تجعل Realtime أو React Query مصدر كتابة أو offline database.
لا تحسب مخزونًا أو رصيدًا أو قيدًا من payload؛ استخدم fetch/refetch من الخادم.
لا تستخدم RPC كتابة في الواجهة.
لا تنشئ Redis أو PWA offline بدون موافقة منفصلة.
استخدم RLS وauth scopes حقيقية في اشتراكات Supabase.
قلل الشبكات والقنوات وقدم status وreconnect reconciliation.
احفظ كل تغيير في commit واضح حسب المرحلة.
نفذ البناء واختبارات unit/integration/e2e والإبلاغ بالنتائج قبل كل نشر.
اوقف التنفيذ عند اكتشاف تخفيف RLS أو جدول حساس غير مدقّق أو كاش يعرض data cross-company.
```

## معايير التسليم النهائي

التسليم النهائي لا يعتبر جاهزًا حتى يكون فيه:

- مدير قناة مركزي واحد موثق.
- domain realtime contracts منفصلة وواضحة.
- typed query key registry.
- status وdiagnostics واختبارات reconnect.
- RLS audit موثق لكل جدول منشور.
- Supabase Docker/Cloud publication متوافق أو فرق موثق.
- POS وInventory وExpenses والمبيعات والمشتريات والقيود محدثة.
- Nest Cache invalidation موثقة ومقاسة.
- PWA static cache فقط دون false offline business claims.
- تقرير performance قبل وبعد.
- تقرير live test من نافذتين أو أكثر.
- migration وrollback plan لكل بيئة.
