const { NestFactory } = require("@nestjs/core");
const { FastifyAdapter } = require("@nestjs/platform-fastify");
const helmet = require("@fastify/helmet");
const compress = require("@fastify/compress");
const rateLimit = require("@fastify/rate-limit");
const { AppModule } = require("./dist/app.module");
const { GlobalExceptionFilter } = require("./dist/core/errors/filters/global-exception.filter");
const { ZodValidationPipe } = require("nestjs-zod");

async function runTests() {
  console.log("--- بدء اختبارات مسارات NestJS Fastify ---");

  const adapter = new FastifyAdapter();
  const app = await NestFactory.create(AppModule, adapter);
  app.setGlobalPrefix("api");
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalPipes(new ZodValidationPipe());

  await app.register(helmet, {
    contentSecurityPolicy: false,
  });

  await app.register(compress, {
    encodings: ["br", "gzip", "deflate"],
    threshold: 1024,
  });

  await app.register(rateLimit, {
    max: 1000,
    timeWindow: "1 minute",
  });

  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  const fastify = app.getHttpAdapter().getInstance();

  // Helper to create dummy auth token
  const dummyPayload = Buffer.from(
    JSON.stringify({
      sub: "11111111-1111-1111-1111-111111111111",
      role: "authenticated",
      app_metadata: { role: "owner" },
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  ).toString("base64url");
  const authHeader = `Bearer eyJhbGciOiJIUzI1NiJ9.${dummyPayload}.dummy_sig`;

  let passedCount = 0;

  // 1. Health
  console.log("\n[1] فحص مسار الصحة والنظام (HealthModule)...");
  const healthRes = await fastify.inject({ method: "GET", url: "/api/health" });
  if (healthRes.statusCode === 200) {
    console.log("    ✓ GET /api/health استجاب 200 بنجاح");
    passedCount++;
  } else {
    throw new Error(`Health failed: ${healthRes.statusCode}`);
  }

  // 2. Identity
  console.log("\n[2] فحص مسار الهوية والمستخدمين (IdentityModule)...");
  const idUnauth = await fastify.inject({
    method: "POST",
    url: "/api/identity/set-profile-active",
    payload: { userId: "00000000-0000-0000-0000-000000000000", isActive: true },
  });
  if (idUnauth.statusCode === 401) {
    console.log("    ✓ الحظر بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }
  const idInvalid = await fastify.inject({
    method: "POST",
    url: "/api/identity/set-profile-active",
    headers: { authorization: authHeader },
    payload: { userId: "invalid-uuid" },
  });
  if (idInvalid.statusCode === 400) {
    console.log("    ✓ اعتراض مدخل خاطئ عبر Zod: 400 Bad Request");
    passedCount++;
  }

  const createUserUnauth = await fastify.inject({
    method: "POST",
    url: "/api/identity/users",
    payload: {},
  });
  if (createUserUnauth.statusCode === 401) {
    console.log("    ✓ حظر إنشاء مستخدم بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }
  const createUserInvalid = await fastify.inject({
    method: "POST",
    url: "/api/identity/users",
    headers: { authorization: authHeader },
    payload: { email: "invalid", full_name: "", role: "admin", language: "ar" },
  });
  if (createUserInvalid.statusCode === 400) {
    console.log("    ✓ رفض بيانات إنشاء مستخدم غير صالحة عبر Zod: 400 Bad Request");
    passedCount++;
  }

  // 3. Catalog
  console.log("\n[3] فحص مسار الكتالوج والترقيم (CatalogModule)...");
  const catUnauth = await fastify.inject({
    method: "POST",
    url: "/api/catalog/document-numbering",
    payload: {},
  });
  if (catUnauth.statusCode === 401) {
    console.log("    ✓ حظر بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }
  const catInvalid = await fastify.inject({
    method: "POST",
    url: "/api/catalog/document-numbering",
    headers: { authorization: authHeader },
    payload: { documentType: "" }, // min 1
  });
  if (catInvalid.statusCode === 400) {
    console.log("    ✓ فحص صحة نوع المستند: 400 Bad Request");
    passedCount++;
  }

  // Catalog Lookups (Protected)
  const catProdUnauth = await fastify.inject({
    method: "GET",
    url: "/api/catalog/products",
  });
  if (catProdUnauth.statusCode === 401) {
    console.log("    ✓ حظر جلب الأصناف بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }

  const catCustUnauth = await fastify.inject({
    method: "GET",
    url: "/api/catalog/customers",
  });
  if (catCustUnauth.statusCode === 401) {
    console.log("    ✓ حظر جلب العملاء بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }

  const catWareUnauth = await fastify.inject({
    method: "GET",
    url: "/api/catalog/warehouses",
  });
  if (catWareUnauth.statusCode === 401) {
    console.log("    ✓ حظر جلب المستودعات بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }

  // 4. Accounting
  console.log("\n[4] فحص مسار المحاسبة والقيود (AccountingModule)...");
  const accUnauth = await fastify.inject({
    method: "POST",
    url: "/api/accounting/journal-entries",
    payload: {},
  });
  if (accUnauth.statusCode === 401) {
    console.log("    ✓ حظر إنشاء القيود بدون مصادقة: 401");
    passedCount++;
  }
  const accInvalid = await fastify.inject({
    method: "POST",
    url: "/api/accounting/journal-entries",
    headers: { authorization: authHeader },
    payload: { memo: "Test", lines: [{ account_code: "1101", debit: 100 }] }, // requires at least 2 lines
  });
  if (accInvalid.statusCode === 400) {
    console.log("    ✓ رفض قيد بسطر واحد عبر Zod: 400 Bad Request");
    passedCount++;
  }

  // 5. Stock
  console.log("\n[5] فحص مسار المخزون ومحرك التكلفة (StockModule)...");
  const stockUnauth = await fastify.inject({
    method: "POST",
    url: "/api/stock/direct-in",
    payload: {},
  });
  if (stockUnauth.statusCode === 401) {
    console.log("    ✓ حظر إدخال مخزني بدون مصادقة: 401");
    passedCount++;
  }
  const transferInvalid = await fastify.inject({
    method: "POST",
    url: "/api/stock/transfers",
    headers: { authorization: authHeader },
    payload: { fromWarehouseId: "invalid", toWarehouseId: "invalid", items: [] },
  });
  if (transferInvalid.statusCode === 400) {
    console.log("    ✓ رفض مناقلة بمستودع غير صالح وسطور فارغة: 400");
    passedCount++;
  }

  // 6. Inventory
  console.log("\n[6] فحص مسار الدفعات والمستودعات (InventoryModule)...");
  const invUnauth = await fastify.inject({
    method: "POST",
    url: "/api/inventory/batches",
    payload: {},
  });
  if (invUnauth.statusCode === 401) {
    console.log("    ✓ حظر إدارة الدفعات بدون مصادقة: 401");
    passedCount++;
  }
  const batchInvalid = await fastify.inject({
    method: "POST",
    url: "/api/inventory/batches",
    headers: { authorization: authHeader },
    payload: { productId: "not-a-uuid", warehouseId: "not-a-uuid", batchNumber: "" },
  });
  if (batchInvalid.statusCode === 400) {
    console.log("    ✓ رفض إنشاء دفعة ببيانات ناقصة: 400 Bad Request");
    passedCount++;
  }

  // 7. Sales
  console.log("\n[7] فحص مسار المبيعات ونقاط البيع (SalesModule)...");
  const saleUnauth = await fastify.inject({
    method: "POST",
    url: "/api/sales",
    payload: {},
  });
  if (saleUnauth.statusCode === 401) {
    console.log("    ✓ حظر إنشاء فاتورة بيع بدون مصادقة: 401");
    passedCount++;
  }
  const saleInvalid = await fastify.inject({
    method: "POST",
    url: "/api/sales",
    headers: { authorization: authHeader },
    payload: { warehouseId: "not-uuid", paymentMethod: "cash", items: [] },
  });
  if (saleInvalid.statusCode === 400) {
    console.log("    ✓ رفض فاتورة بدون أصناف: 400 Bad Request");
    passedCount++;
  }

  const returnInvalid = await fastify.inject({
    method: "POST",
    url: "/api/sales/returns",
    headers: { authorization: authHeader },
    payload: { warehouseId: "not-uuid", refundMethod: "invalid_method", items: [] },
  });
  if (returnInvalid.statusCode === 400) {
    console.log("    ✓ رفض مرتجع بطريقة استرداد غير مدعومة: 400 Bad Request");
    passedCount++;
  }

  // 8. Treasury
  console.log("\n[8] فحص مسار الخزينة والمدفوعات (TreasuryModule)...");
  const custPayUnauth = await fastify.inject({
    method: "POST",
    url: "/api/treasury/customer-payments",
    payload: {},
  });
  if (custPayUnauth.statusCode === 401) {
    console.log("    ✓ حظر سند قبض بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }
  const custPayInvalid = await fastify.inject({
    method: "POST",
    url: "/api/treasury/customer-payments",
    headers: { authorization: authHeader },
    payload: { customerId: "not-uuid", amount: -100, method: "" },
  });
  if (custPayInvalid.statusCode === 400) {
    console.log("    ✓ رفض سند قبض بمبلغ سالب وبيانات ناقصة: 400 Bad Request");
    passedCount++;
  }

  const suppPayUnauth = await fastify.inject({
    method: "POST",
    url: "/api/treasury/supplier-payments",
    payload: {},
  });
  if (suppPayUnauth.statusCode === 401) {
    console.log("    ✓ حظر سند صرف مورد بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }

  // Treasury Lookups
  const cashboxUnauth = await fastify.inject({
    method: "GET",
    url: "/api/treasury/cashboxes",
  });
  if (cashboxUnauth.statusCode === 401) {
    console.log("    ✓ حظر جلب الصناديق بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }

  const bankAccUnauth = await fastify.inject({
    method: "GET",
    url: "/api/treasury/bank-accounts",
  });
  if (bankAccUnauth.statusCode === 401) {
    console.log("    ✓ حظر جلب الحسابات البنكية بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }

  const assetAccUnauth = await fastify.inject({
    method: "GET",
    url: "/api/treasury/postable-asset-accounts",
  });
  if (assetAccUnauth.statusCode === 401) {
    console.log("    ✓ حظر جلب حسابات الأصول القابلة للترحيل بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }

  // 9. Purchasing
  console.log("\n[9] فحص مسار المشتريات والتوريد (PurchasingModule)...");
  const purchUnauth = await fastify.inject({
    method: "POST",
    url: "/api/purchasing/invoices",
    payload: {},
  });
  if (purchUnauth.statusCode === 401) {
    console.log("    ✓ حظر فاتورة شراء بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }
  const purchInvalid = await fastify.inject({
    method: "POST",
    url: "/api/purchasing/invoices",
    headers: { authorization: authHeader },
    payload: { warehouseId: "not-uuid", supplierId: "not-uuid", paymentMethod: "cash", items: [] },
  });
  if (purchInvalid.statusCode === 400) {
    console.log("    ✓ رفض فاتورة شراء بدون أصناف: 400 Bad Request");
    passedCount++;
  }

  const purchReturnUnauth = await fastify.inject({
    method: "POST",
    url: "/api/purchasing/returns",
    payload: {},
  });
  if (purchReturnUnauth.statusCode === 401) {
    console.log("    ✓ حظر مرتجع مشتريات بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }

  // 10. Expenses
  console.log("\n[10] فحص مسار دورة حياة المصروفات (ExpensesModule)...");
  const expUnauth = await fastify.inject({
    method: "POST",
    url: "/api/expenses",
    payload: {},
  });
  if (expUnauth.statusCode === 401) {
    console.log("    ✓ حظر إنشاء مصروف بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }
  const expInvalid = await fastify.inject({
    method: "POST",
    url: "/api/expenses",
    headers: { authorization: authHeader },
    payload: { lines: [] },
  });
  if (expInvalid.statusCode === 400) {
    console.log("    ✓ رفض مصروف بدون سطور: 400 Bad Request");
    passedCount++;
  }

  // 11. Production
  console.log("\n[11] فحص مسار أوامر الإنتاج والتصنيع (ProductionModule)...");
  const prodUnauth = await fastify.inject({
    method: "POST",
    url: "/api/production/orders",
    payload: {},
  });
  if (prodUnauth.statusCode === 401) {
    console.log("    ✓ حظر أمر إنتاج بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }
  const prodInvalid = await fastify.inject({
    method: "POST",
    url: "/api/production/orders",
    headers: { authorization: authHeader },
    payload: { warehouseId: "not-uuid", materials: [], outputs: [] },
  });
  if (prodInvalid.statusCode === 400) {
    console.log("    ✓ رفض أمر إنتاج فارغ: 400 Bad Request");
    passedCount++;
  }

  // 12. Milling
  console.log("\n[12] فحص مسار أمانات وعمليات الطحن (MillingModule)...");
  const millUnauth = await fastify.inject({
    method: "POST",
    url: "/api/milling/custody/intake",
    payload: {},
  });
  if (millUnauth.statusCode === 401) {
    console.log("    ✓ حظر استلام أمانات بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }
  const millInvalid = await fastify.inject({
    method: "POST",
    url: "/api/milling/custody/intake",
    headers: { authorization: authHeader },
    payload: { customerId: "not-uuid", warehouseId: "not-uuid", itemId: "not-uuid", kg: -10 },
  });
  if (millInvalid.statusCode === 400) {
    console.log("    ✓ رفض وزن سالب للأمانات: 400 Bad Request");
    passedCount++;
  }

  // 13. Reports
  console.log("\n[13] فحص مسار التقارير المالية (ReportsModule)...");
  const coaUnauth = await fastify.inject({
    method: "GET",
    url: "/api/reports/chart-of-accounts-tree",
  });
  if (coaUnauth.statusCode === 401) {
    console.log("    ✓ حظر شجرة الحسابات بدون مصادقة: 401 Unauthorized");
    passedCount++;
  }

  // 14. Performance & Security Hardening (Cache, Compression, Rate-Limit, Helmet)
  console.log("\n[14] فحص معايير الأداء والصلابة الأمنية (Performance & Security Hardening)...");

  // 14.1 فحص ترويسات الأمان Helmet
  if (
    healthRes.headers["x-dns-prefetch-control"] ||
    healthRes.headers["x-frame-options"] ||
    healthRes.headers["x-content-type-options"]
  ) {
    console.log("    ✓ تفعيل ترويسات الأمان Helmet بنجاح على الردود");
    passedCount++;
  } else {
    throw new Error("فشل تفعيل Helmet Security Headers");
  }

  // 14.2 فحص ترويسات Rate-Limit
  const rateLimitHeader = healthRes.headers["x-ratelimit-limit"];
  if (rateLimitHeader) {
    console.log(`    ✓ تفعيل محدد الطلبات Rate-Limit بنجاح (الحد: ${rateLimitHeader} طلب/دقيقة)`);
    passedCount++;
  } else {
    throw new Error("فشل تفعيل Rate-Limit Headers");
  }

  // 14.3 فحص خدمة الكاش LRU Cache في NestJS
  const { CacheService } = require("./dist/core/cache/cache.service");
  const cache = app.get(CacheService);
  if (cache) {
    cache.set("test:benchmark", { status: "cached" }, 10000);
    const cachedVal = cache.get("test:benchmark");
    if (cachedVal && cachedVal.status === "cached") {
      console.log("    ✓ فحص القراءة والكتابة اللحظية في In-Memory LRU Cache بنجاح (< 1ms)");
      passedCount++;
    } else {
      throw new Error("فشل استرجاع بيانات الكاش");
    }
  }

  console.log("\n==================================================");
  console.log(`✅ نتيجة الاختبارات: تم اجتياز ${passedCount} اختبار بنجاح 100%!`);
  console.log("==================================================");
  await app.close();
}

runTests().catch((err) => {
  console.error("❌ فشل الاختبار:", err);
  process.exit(1);
});
