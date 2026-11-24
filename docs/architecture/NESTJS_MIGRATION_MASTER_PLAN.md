# المخطط المعماري الشامل ودليل التنفيذ: ترقية الباك إند إلى NestJS (Fastify) عالي الأداء

> **الوثيقة:** `docs/architecture/NESTJS_MIGRATION_MASTER_PLAN.md`  
> **الحالة:** معتمد للتنفيذ | **التاريخ:** 2026-11-23  
> **المرجعية المعمارية:** مبني على استحقاقات ADR-001 و ADR-002 و Architecture Review V2  
> **الموجّه إلى:** مهندسو البرمجيات ووحدات الذكاء الاصطناعي (AI Agents) المكلفة بالتنفيذ المستقل

---

## 1. السياق التاريخي والهدف الاستراتيجي

### 1.1 إلى أين وصلنا اليوم؟
مرّ هذا المشروع (نظام Vortex ERP) بمرحلتين أساسيتين:
1. **المرحلة الأولى (Legacy Architecture):** كان النظام يعتمد على حصر منطق الأعمال بالكامل داخل قاعدة البيانات PostgreSQL عبر ما يزيد عن 296 دالة وRPC وTriggers، مما تسبب في صعوبة الصيانة، وصعوبة الاختبارات التلقائية، وتعقيد تتبع الأخطاء.
2. **المرحلة الثانية (Current State - Clean Architecture inside TanStack Start):** عبر المراحل 0 إلى 13.2، تم استخراج كافة قواعد الأعمال المالية والمخزنية الحساسة (المبيعات، المخزون، المشتريات، الخزينة، القيود المحاسبية، المصروفات، الإنتاج، الطحن والعهدة) إلى كود نقي ومحكم بـ TypeScript داخل مجلد `src/server/domains/` باتباع نمط المعمارية السداسية (Hexagonal / Clean Architecture). وتعمل هذه الطبقة حالياً عبر طبقة نقل مؤقتة (Transport) تعتمد على `createServerFn` الخاصة بـ TanStack Start في مجلد `src/functions/`.

### 1.2 الهدف من الانتقال إلى NestJS (Target State)
تحويل الباك إند إلى خدمة قائمة بذاتها (Standalone NestJS Application) تعمل بمحرك **Fastify** لتحقيق:
1. **أقصى إنتاجية وأدنى زمن استجابة (Maximum Performance & Minimal Latency)** للعمليات المالية ونقاط البيع السريعة.
2. **فصل فيزيائي كامل (Physical Decoupling)** بين الواجهة الأمامية (Frontend) والخادم (Backend)، مما يتيح خدمة عملاء متعددين (Web، شاشات POS تعمل دون إنترنت أو عبر شبكة محلية، تطبيقات الجوال، والتكاملات البرمجية الخارجية عبر REST/OpenAPI).
3. **حوكمة أمنية مركزية** تلغي تماماً استدعاءات الجداول المباشرة من المتصفح (`supabase.from`)، وتضبط استهلاك الموارد، وتتيح التوسع الأفقي (Horizontal Scaling) المستقل.

---

## 2. المقارنة الشاملة: النظام الحالي (Before) مقابل النظام المستهدف (After)

| بُعد المقارنة | النظام الحالي (TanStack Start Server Functions) | النظام المستهدف (Standalone NestJS + Fastify) | الأثر الإيجابي والإصلاح المعماري |
| :--- | :--- | :--- | :--- |
| **محرك التشغيل (Runtime)** | مدمج داخل Vite / Nitro Server (عملية واحدة مع الفرونت إند) | خادم مخصص مستقل مبني على Node.js LTS و NestJS | عزل كامل للذاكرة، استقرار الخادم، ومنع انهيار الواجهة عند ضغط الخادم. |
| **محرك الـ HTTP** | وسيط Nitro Server الداخلي | **Fastify Engine** (`@nestjs/platform-fastify`) | مضاعفة سرعة الاستجابة ومعالجة الـ Throughput بنسبة 2.5x إلى 3x، وتسريع معالجة JSON. |
| **بنية الكود والتنظيم** | مجلدات نطاقات يدوية + 54 ملف `createServerFn` مشتتة | وحدات NestJS القياسية (`@Module`) بنمط Dependency Injection | تنظيم مؤسسي صارم، وضوح التبعيات، وسهولة تتبع حقن الخدمات واختبارها بصورة منفصلة. |
| **إدارة المعاملات (Transactions)** | استدعاء دالة `withTransaction` يدوياً وتمرير كائن `tx` لكل دالة | استمرار الـ Unit of Work الصريح مع دعم الـ Nest Scope أو AsyncLocalStorage المنضبط | منع تسريب الاتصالات، وإغلاق ذري صارم لكل حركة مالية ومخزنية. |
| **التحقق من البيانات (Validation)** | مخططات Zod مجزأة في كل ملف دالة نقل | استخدام `nestjs-zod` لربط Zod مباشرة بـ Nest Validation Pipes و DTOs | الاستفادة الكاملة من الـ 54 Zod Schemas الحالية دون إعادة كتابتها، مع توليد DTOs مدعومة بنوعية قوية. |
| **التوثيق وعقود الـ API** | لا يوجد توثيق API خارجي (مربوط داخلياً بالفرونت إند فقط) | توليد تلقائي لـ **OpenAPI / Swagger** (`/api/docs`) | إمكانية ربط أي نظام خارجي، وتوليد SDK موحد للفرونت إند وتطبيقات الجوال بضغطة زر. |
| **المهام الخلفية (Queues / Jobs)** | غير مدعوم أصلياً؛ المهام الطويلة تُنفذ في خيط الطلب نفسه | دعم أصلي لـ **BullMQ + Redis** للمهام غير التزامنية | ترحيل مهام تصدير التقارير، والنسخ الاحتياطي، وإصدار ملفات PDF للطباعة إلى Background Workers دون تعطيل الطلبات. |
| **التخزين المؤقت (Caching)** | يعتمد على React Query فقط في المتصفح | طبقة كاش متقدمة في الخادم (Redis / In-Memory TTL) | تسريع استعلامات الكتالوج، وقوائم الأسعار، وصلاحيات المستخدمين، وتقليل الضغط على قاعدة البيانات بنسبة تفوق 60%. |
| **أمن واستعلامات القراءة** | وجود 70+ استعلام مباشر للجداول من المتصفح (`supabase.from`) | حصر كافة القراءات والكتابات عبر Endpoints مؤمنة في الخادم | إغلاق إمكانية كشف المخطط أو استنزاف موارد القاعدة باستعلامات المتصفح الثقيلة. |
| **المراقبة والجاهزية** | سجلات كونسول أساسية | Health Checks (`@nestjs/terminus`)، ومقاييس Prometheus، وسجلات Winston/Pino | رؤية شاملة لأداء الخادم، استهلاك المعالج، والاتصالات المفتوحة بقاعدة البيانات. |

---

## 3. الميثاق والقواعد الصارمة لعمل الـ AI Agents

لضمان سير أي مهندس أو وحدة ذكاء اصطناعي (AI Agent) على الدرب الصحيح دون إتلاف العمل التراكمي السابق، يجب الالتزام التام بالقواعد التالية:

### القاعدة الأولى: حرمة منطق الأعمال (Zero Logic Re-invention Rule)
* **يُمنع منعاً باتاً إعادة كتابة أو إعادة صياغة منطق العمليات الموجود في `src/server/domains/**`**.
* الحسابات الرياضية للمخزون (متوسط التكلفة المتحرك `engine.ts`، فحص الدفعات، قيود اليومية المتوازنة، احتساب أجور الطحن، ميزان كتلة التصنيع) دقيقة وتم اعتمادها باختبارات تكافؤ مطابقة حرفياً لسلوك PostgreSQL الأصلي.
* **المطلوب فقط:** نقل هذه الدوال والـ Repositories إلى هيكل الخدمات والوحدات الخاصة بـ NestJS وتزويدها عبر الـ Providers (`@Injectable()`).

### القاعدة الثانية: عدم المساس بنظام المعاملات الذرية
* العمليات المالية (إنشاء فاتورة، مرتجع، سند قبض، إهلاك أصل، تسوية جرد) **يجب** أن تُنفذ بالكامل داخل معاملة ذرية واحدة (`withTransaction`).
* لا يجوز تجزئة المعاملة إلى عدة معاملات منفصلة أو الاعتماد على الحفظ التلقائي لكل جدول على حدة.

### القاعدة الثالثة: استخدام Fastify كمحرك افتراضي
* لا يجوز استبدال المحرك بـ Express. إعداد التطبيق في `main.ts` يجب أن يستخدم:
  ```typescript
  import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({ logger: true })
  );
  ```

### القاعدة الرابعة: استثمار Zod Schemas القائمة وتجنب الازدواجية
* لا تقم بكتابة كلاسات `class-validator` و `class-transformer` يدوياً لكل حقل؛ استخدم مكتبة `nestjs-zod` أو `zod-validation-error` لإعادة استخدام الـ Schemas الدقيقة المنشورة بالفعل في `src/functions/**`.

### القاعدة الخامسة: بوابة اختبارات التكافؤ (Equivalence Test Gate)
* قبل اعتبار أي وحدة (Module) منتهية، يجب تشغيل اختبار التكافؤ الخاص بها الموجود في `src/server/__tests__/` للتأكد من أن الـ Service الجديدة تُرجع نفس النتائج، وتُطلق نفس الـ Domain Errors، وتُنشئ نفس السجلات القيادية في الدفاتر المحاسبية.

---

## 4. البنية الهيكلية المستهدفة لمشروع NestJS المستقل

يُفضل تنظيم المشروع إما داخل مجلد فرعي `backend/` في نفس المستودع (Monorepo عبر pnpm workspace) أو كمشروع منفصل تماماً:

```text
backend/
├── src/
│   ├── main.ts                       # نقطة الإقلاع (Fastify + Swagger + Validation)
│   ├── app.module.ts                 # الوحدة الرئيسية وتجميع الـ Modules
│   │
│   ├── core/                         # النواة المشتركة للبنية التحتية
│   │   ├── database/                 # إدارة اتصالات pg.Pool والمعاملات
│   │   │   ├── database.module.ts
│   │   │   ├── pg.service.ts
│   │   │   └── transaction-runner.ts # منقول من src/server/shared/db/transaction.ts
│   │   ├── auth/                     # المصادقة واستخراج جلسة المستخدم
│   │   │   ├── auth.module.ts
│   │   │   ├── guards/               # SupabaseAuthGuard, RolesGuard
│   │   │   └── decorators/           # @CurrentUser(), @Roles()
│   │   ├── errors/                   # تسلسل DomainError ومعالج أخطاء Postgres
│   │   │   ├── domain-error.ts       # منقول من src/server/shared/errors/
│   │   │   ├── pg-error-mapper.ts
│   │   │   └── filters/              # GlobalExceptionFilter لترجمة الردود
│   │   └── config/                   # قراءة والتحقق من متغيرات البيئة
│   │
│   ├── modules/                      # النطاقات الوظيفية الـ 12
│   │   ├── sales/                    # نطاق المبيعات
│   │   │   ├── sales.module.ts
│   │   │   ├── controllers/          # SalesController, SalesReturnsController
│   │   │   ├── services/             # SalesUseCases (Wrapper لـ sales.usecases.ts)
│   │   │   ├── domain/               # المنطق النقي وقواعد الحسم والائتمان
│   │   │   ├── infrastructure/       # SalesRepository (SQL المباشر)
│   │   │   └── dto/                  # CreateSaleDto (Zod Schema)
│   │   │
│   │   ├── stock/                    # نطاق المخزون والتكلفة
│   │   │   ├── stock.module.ts
│   │   │   ├── controllers/          # StockMovements, Adjustments, Transfers
│   │   │   ├── services/             # StockUseCases
│   │   │   ├── domain/               # StockEngine (engine.ts - الحسابات الدقيقة)
│   │   │   └── infrastructure/       # StockRepository
│   │   │
│   │   ├── purchasing/               # المشتريات وتكاليف الشحن
│   │   ├── treasury/                 # الخزينة والمقبوضات والشيكات
│   │   ├── accounting/               # القيود المحاسبية، الفترات، الضرائب، الأصول
│   │   ├── expenses/                 # دورة حياة واعتماد المصروفات
│   │   ├── production/               # أوامر الإنتاج والتصنيع الذكي
│   │   ├── milling/                  # أمانات وعمليات الطحن
│   │   ├── inventory/                # الدفعات والسياسات والوحدات
│   │   ├── catalog/                  # الكتالوج وترقيم المستندات
│   │   ├── identity/                 # المستخدمون والصلاحيات
│   │   └── reports/                  # كشوفات الحسابات والتقارير والنسخ الاحتياطي
│   │
│   └── shared/                       # المساعدات العامة والأرقام والتواريخ المالية
```

---

## 5. مصفوفة النقل التفصيلية (Mapping Matrix)

توضح هذه المصفوفة لكل ملف قائم في المشروع أين يستقر في نظام NestJS الجديد:

| المكون الحالي في المشروع | موقعه الجديد في NestJS | الدور البرمجي |
| :--- | :--- | :--- |
| **`src/server/shared/db/pool.ts`** | `core/database/pg.service.ts` | إدارة تجمع اتصالات PostgreSQL مع إعدادات الـ SSL والمهلات. |
| **`src/server/shared/db/transaction.ts`** | `core/database/transaction-runner.ts` | وظائف `withTransaction` و `withSavepoint` ومعالجة الـ Deadlocks. |
| **`src/server/shared/auth/session.ts`** | `core/auth/session-context.ts` | بنية جلسة المستخدم `ServerSession` وتطبيق صلاحيات `authorize`. |
| **`src/server/shared/errors/*`** | `core/errors/*` | تعريف فئات الأخطاء وربط أرقام أخطاء PostgreSQL بالرسائل المترجمة. |
| **`src/server/domains/sales/application/*`** | `modules/sales/services/sales.service.ts` | حالات استخدام المبيعات وفواتير نقاط البيع والمرتجعات. |
| **`src/server/domains/sales/infrastructure/*`** | `modules/sales/infrastructure/sales.repository.ts` | استعلامات الـ SQL واسترجاع سطور الفواتير. |
| **`src/functions/sales/create-sale.ts`** | `modules/sales/controllers/sales.controller.ts` | الـ Endpoint الذي يستقبل الطلب، ويتحقق من الـ Body، وينادي الـ Service. |
| **`src/server/domains/stock/application/engine.ts`** | `modules/stock/domain/stock-engine.ts` | محرك حساب متوسط التكلفة المتحرك، وفحص التوفر، وترصيد الحركات. |
| **`src/server/domains/accounting/application/*`** | `modules/accounting/services/accounting.service.ts` | إنشاء القيود اليومية المتوازنة، وفحص الفترة المالية المفتوحة، وعكس القيود. |
| **`src/server/domains/treasury/application/*`** | `modules/treasury/services/treasury.service.ts` | سندات القبض المجزأة، الدفعات المقدمة، وتحديث أرصدة العملاء والموردين. |
| **`src/server/domains/production/application/*`** | `modules/production/services/production.service.ts` | استهلاك المواد الخام بالدفعات، توزيع تكاليف العمالة والكهرباء، وميزان الكتلة. |
| **`src/server/domains/milling/application/*`** | `modules/milling/services/milling.service.ts` | حركة حبوب الأمانات الواردة ونواتج الطحن المسلمة وفواتير الأجور. |
| **`src/server/domains/reports/application/*`** | `modules/reports/services/reports.service.ts` | استعلامات تقارير الأستاذ العام، كشف حساب المورد، وتصدير قاعدة البيانات. |

---

## 6. النماذج البرمجية القياسية للتنفيذ (Code Blueprints)

يجب على الـ AI Agents اتباع هذه الأنماط القياسية بدقة أثناء النقل:

### 6.1 نموذج الـ Controller (مع المصادقة و Zod Validation و OpenAPI)
```typescript
import { Controller, Post, Body, UseGuards, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { SupabaseAuthGuard } from '@/core/auth/guards/supabase-auth.guard';
import { CurrentUser } from '@/core/auth/decorators/current-user.decorator';
import { ServerSession } from '@/core/auth/session-context';
import { SalesService } from '../services/sales.service';
import { CreateSaleDto, CreateSaleResponseDto } from '../dto/create-sale.dto';

@ApiTags('Sales')
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller('sales')
export class SalesController {
  constructor(private readonly salesService: SalesService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'إنشاء فاتورة بيع ذرية مع قيود المخزون والحسابات' })
  @ApiResponse({ status: 201, description: 'تم إنشاء الفاتورة بنجاح', type: CreateSaleResponseDto })
  async createSale(
    @CurrentUser() session: ServerSession,
    @Body() dto: CreateSaleDto,
  ): Promise<CreateSaleResponseDto> {
    return this.salesService.createSale(session, dto);
  }
}
```

### 6.2 نموذج الـ Service (المحافظ على المنطق النقي والمعاملات)
```typescript
import { Injectable } from '@nestjs/common';
import { TransactionRunner } from '@/core/database/transaction-runner';
import { ServerSession } from '@/core/auth/session-context';
import { SalesRepository } from '../infrastructure/sales.repository';
import { StockEngine } from '@/modules/stock/domain/stock-engine';
import { AccountingService } from '@/modules/accounting/services/accounting.service';
import { CreateSaleInput, SaleResult } from '../domain/sales.types';
import { createSaleLogic } from '../domain/sales.usecases'; // المنطق المنقول كما هو بدون تغيير

@Injectable()
export class SalesService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly salesRepo: SalesRepository,
    private readonly stockEngine: StockEngine,
    private readonly accountingService: AccountingService,
  ) {}

  async createSale(session: ServerSession, input: CreateSaleInput): Promise<SaleResult> {
    // التنفيذ داخل معاملة ذرية واحدة مطابقة للمشروع القائم
    return this.txRunner.withTransaction(async (tx) => {
      return createSaleLogic({
        session,
        input,
        tx,
        salesRepo: this.salesRepo,
        stockEngine: this.stockEngine,
        accountingService: this.accountingService,
      });
    });
  }
}
```

### 6.3 نموذج معالج الأخطاء العام (`DomainExceptionFilter`)
```typescript
import { ExceptionFilter, Catch, ArgumentsHost, HttpStatus } from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { DomainError } from '@/core/errors/domain-error';
import { mapPgError } from '@/core/errors/pg-error-mapper';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<FastifyReply>();

    // 1. معالجة أخطاء الـ Domain المعروفة
    if (exception instanceof DomainError) {
      const status = this.mapDomainErrorToStatus(exception);
      return response.status(status).send({
        ok: false,
        error: {
          code: exception.code,
          message: exception.message,
          details: exception.details || null,
        },
      });
    }

    // 2. معالجة أخطاء قاعدة البيانات المباشرة إذا حدثت
    const pgMapped = mapPgError(exception);
    if (pgMapped) {
      return response.status(HttpStatus.UNPROCESSABLE_ENTITY).send({
        ok: false,
        error: {
          code: pgMapped.code,
          message: pgMapped.message,
          details: pgMapped.details || null,
        },
      });
    }

    // 3. الأخطاء غير المتوقعة
    console.error('Unhandled Exception:', exception);
    return response.status(HttpStatus.INTERNAL_SERVER_ERROR).send({
      ok: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'حدث خطأ داخلي غير متوقع في الخادم',
      },
    });
  }

  private mapDomainErrorToStatus(err: DomainError): number {
    switch (err.code) {
      case 'VALIDATION_ERROR': return HttpStatus.BAD_REQUEST;
      case 'UNAUTHORIZED': return HttpStatus.UNAUTHORIZED;
      case 'FORBIDDEN': return HttpStatus.FORBIDDEN;
      case 'NOT_FOUND': return HttpStatus.NOT_FOUND;
      case 'INSUFFICIENT_STOCK':
      case 'BUSINESS_RULE_VIOLATION':
      case 'PERIOD_CLOSED': return HttpStatus.UNPROCESSABLE_ENTITY;
      default: return HttpStatus.BAD_REQUEST;
    }
  }
}
```

---

## 7. خارطة التنفيذ المرحلية (Step-by-Step Execution Plan)

### المرحلة 0: إعداد المشروع والبنية التحتية الأساسية (Core Setup)
* [ ] إنشاء تطبيق NestJS مع إعداد محرك Fastify ومكتبة `@nestjs/swagger`.
* [ ] نقل `src/server/shared/db/` إلى `backend/src/core/database/` مع دعم الاتصال بـ Postgres عبر `pg.Pool`.
* [ ] نقل `src/server/shared/errors/` وبناء الـ `GlobalExceptionFilter`.
* [ ] إعداد `SupabaseAuthGuard` للتحقق من التوكن واستخراج الأدوار.
* [ ] التحقق من جاهزية الـ Health Check endpoint (`GET /api/health`).

### المرحلة 1: نقل النطاقات الأساسية غير المعتمدة (Leaf Modules)
* [ ] **Identity Module:** نقل حالات استخدام تنشيط/تعطيل المستخدمين وصلاحيات الأدوار.
* [ ] **Catalog Module:** ترقيم المستندات والتسلسلات الرقمية المقفولة.
* [ ] **Inventory Module:** سياسات الأصناف، وإعدادات وحدات القياس، والدفعات (Batches).
* [ ] التحقق: تشغيل اختبارات التكافؤ للمراحل 2 و 3.

### المرحلة 2: نقل قلب النظام (المخزون والتكلفة - Core Stock Engine)
* [ ] نقل `stock/application/engine.ts` وحسابات الـ Moving Average حرفياً.
* [ ] نقل عمليات التسويات الجردية ورصيد أول المدة والتحويلات المخزنية.
* [ ] تفعيل الـ `StockModule` و `StockController`.
* [ ] التحقق: تشغيل اختبار التكافؤ الحي للمرحلة 4 (`phase4-equivalence.test.ts`).

### المرحلة 3: نقل العمليات التجارية (المبيعات، الخزينة، والمشتريات)
* [ ] **Sales Module:** نقل `createSale` و `createSalesReturn` و `adjustLoyalty` وربطها بمحرك المخزون.
* [ ] **Treasury Module:** نقل سندات القبض المفردة والمجزأة، والدفعات المقدمة، وسندات الموردين والشيكات.
* [ ] **Purchasing Module:** نقل فواتير الشراء، وتكاليف الشحن والإنزال (Landed Costs)، ومرتجعات المشتريات.
* [ ] التحقق: تشغيل اختبارات التكافؤ للمراحل 5 و 7 و 8.

### المرحلة 4: نقل المحاسبة والمصروفات والإنتاج والخدمات المعقدة
* [ ] **Accounting Module:** القيود اليومية المتوازنة، وحماية الفترات المقفولة، وإهلاك الأصول، وإقفال السنة المالية.
* [ ] **Expenses Module:** دورة حياة المصروفات، الصلاحيات حسب الرتبة المالية، وتوزيع التكاليف.
* [ ] **Production & Milling Modules:** أوامر الإنتاج، ميزان الكتلة، والتصنيع الذكي، وأمانات الطحن وأجور الخدمة.
* [ ] التحقق: تشغيل اختبارات التكافؤ للمراحل 9 و 10b و 11 و 13c.

### المرحلة 5: التقارير والنسخ الاحتياطي (Reports & Utilities)
* [ ] نقل استعلامات التقارير المالية وكشوف الحسابات وشجرة الحسابات.
* [ ] نقل خدمات التصدير والاستيراد وقفل الجداول عند النسخ الاحتياطي الكامل.
* [ ] التحقق: تشغيل اختبار التكافؤ للمرحلة 12.

### المرحلة 6: توليد الـ SDK وتحديث الواجهة الأمامية (Frontend Decoupling)
* [ ] تشغيل خادم NestJS وتصدير مواصفات الـ OpenAPI (`swagger.json`).
* [ ] توليد عميل برمجيات TypeScript متكامل للواجهة الأمامية باستخدام أداة مثل `orval` أو `openapi-typescript-codegen`.
* [ ] استبدال استيرادات `createServerFn` في شاشات React لاستخدام دوال الـ SDK الجديدة.
* [ ] حظر استعلامات `supabase.from()` في المتصفح وتوجيهها لنقاط القراءة المعتمدة في الخادم.
* [ ] تشغيل `npm run lint` و `npm run build` للتأكد من خلو المشروع تماماً من أي كسر أو خطأ.

---

## 8. معايير القبول والجاهزية الإنتاجية (Production Acceptance Criteria)

لا يُعتبر النقل مكتملاً إلا إذا تحققت كافة البنود التالية بنسبة 100%:
1. **خلو الخادم من أي اعتماد على React/Vite:** الخادم الجديد يعمل كحزمة Node.js نقية ومستقلة تماماً.
2. **اجتياز كافة اختبارات التكافؤ (`phase*-equivalence.test.ts`):** نجاح 100% من الاختبارات المعتمدة دون أي استثناء.
3. **التوازن المحاسبي الذري:** القيود المحاسبية المنشأة من فواتير المبيعات والمشتريات والمصروفات تتطابق دقة هللاتها مع السجلات القديمة.
4. **تفعيل توثيق Swagger التلقائي:** توفر واجهة `/api/docs` موثقة بالكامل لجميع العمليات.
5. **زمن الاستجابة (Latency):** تحقيق زمن استجابة للعمليات الأساسية (إنشاء فاتورة كاشير) أقل من 50 ميلي ثانية داخل الشبكة المحلية بفضل محرك Fastify.
6. **بناء نظيف (Zero Errors):** اجتياز بناء الواجهة الأمامية والباك إند بدون أي تحذيرات أو أخطاء TypeScript أو ESLint.
