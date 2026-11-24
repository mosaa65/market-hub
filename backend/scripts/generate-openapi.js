const { NestFactory } = require("@nestjs/core");
const { FastifyAdapter } = require("@nestjs/platform-fastify");
const { DocumentBuilder, SwaggerModule } = require("@nestjs/swagger");
const fs = require("fs");
const path = require("path");
const { AppModule } = require("../dist/app.module");

async function generateOpenApi() {
  console.log("Generating OpenAPI / Swagger documentation from NestJS metadata...");
  const adapter = new FastifyAdapter();
  const app = await NestFactory.create(AppModule, adapter, { logger: false });
  app.setGlobalPrefix("api");

  const config = new DocumentBuilder()
    .setTitle("Vortex ERP API")
    .setDescription("High-Performance Backend Services for Vortex ERP")
    .setVersion("2.0.0")
    .addBearerAuth()
    .addTag("System", "فحوصات النظام والاتصال")
    .addTag("Identity", "إدارة المستخدمين والأدوار والملفات الشخصية")
    .addTag("Catalog", "الكتالوج والأصناف والترقيم والتسلسلات")
    .addTag("Sales", "المبيعات ونقاط البيع والمرتجعات والولاء")
    .addTag("Stock", "المخزون والتسويات وحساب التكلفة والتحويلات")
    .addTag("Purchasing", "المشتريات وتكاليف الشحن والتوريد")
    .addTag("Treasury", "الخزينة والمقبوضات والمدفوعات والشيكات")
    .addTag("Accounting", "القيود اليومية والأصول والضرائب والإقفال")
    .addTag("Expenses", "دورة حياة المصروفات والاعتمادات")
    .addTag("Production", "أوامر الإنتاج والتصنيع وحساب الكلفة")
    .addTag("Milling", "أمانات وعمليات الطحن ونواتج الحبوب")
    .addTag("Reports", "التقارير المالية والتحليلية والنسخ الاحتياطي")
    .build();

  const document = SwaggerModule.createDocument(app, config);
  const outputPath = path.join(__dirname, "../openapi.json");
  fs.writeFileSync(outputPath, JSON.stringify(document, null, 2), "utf-8");
  console.log(`✅ OpenAPI specification successfully exported to: ${outputPath}`);

  await app.close();
}

generateOpenApi().catch((err) => {
  console.error("Failed to generate OpenAPI spec:", err);
  process.exit(1);
});
