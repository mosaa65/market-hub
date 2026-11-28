import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, NestFastifyApplication } from "@nestjs/platform-fastify";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { ZodValidationPipe } from "nestjs-zod";
import * as dotenv from "dotenv";
import helmet from "@fastify/helmet";
import compress from "@fastify/compress";
import rateLimit from "@fastify/rate-limit";
import { AppModule } from "./app.module";
import { GlobalExceptionFilter } from "./core/errors/filters/global-exception.filter";

// Load environment variables from project root (.env) if present
dotenv.config({ path: "../.env" });
dotenv.config();

let cachedApp: NestFastifyApplication | null = null;

export async function createNestServer(): Promise<NestFastifyApplication> {
  if (cachedApp) {
    return cachedApp;
  }

  const adapter = new FastifyAdapter({
    logger: process.env.NODE_ENV !== "production",
  });

  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter);

  // Security Hardening: Helmet with CSP customized for Swagger docs
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: [`'self'`],
        styleSrc: [`'self'`, `'unsafe-inline'`],
        imgSrc: [`'self'`, "data:", "validator.swagger.io"],
        scriptSrc: [`'self'`, `https: 'unsafe-inline'`],
      },
    },
  });

  // Performance Hardening: High-performance Brotli / Gzip compression
  await app.register(compress, {
    encodings: ["br", "gzip", "deflate"],
    threshold: 1024, // Compress responses larger than 1KB
  });

  // Protection Hardening: Distributed rate-limiting against DoS / brute-force
  await app.register(rateLimit, {
    max: 1000, // Up to 1000 requests
    timeWindow: "1 minute", // per minute per IP
  });

  // Global API Prefix
  app.setGlobalPrefix("api");

  // Enable CORS
  app.enableCors({
    origin: true,
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  });

  // Global Filters & Pipes
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalPipes(new ZodValidationPipe());

  // Swagger Documentation Setup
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
  SwaggerModule.setup("api/docs", app, document);

  await app.init();
  const fastifyInstance = app.getHttpAdapter().getInstance();
  await fastifyInstance.ready();

  cachedApp = app;
  return app;
}

// ─── Vercel Serverless Function Handler ───
export default async function handler(req: any, res: any) {
  const app = await createNestServer();
  const fastifyInstance = app.getHttpAdapter().getInstance();
  fastifyInstance.server.emit("request", req, res);
}

// ─── Standard Standalone Server Bootstrapper (Docker / Local) ───
async function bootstrap() {
  if (process.env.VERCEL) {
    // When running inside Vercel Serverless environment, do not bind to port.
    return;
  }

  const app = await createNestServer();
  const port = Number(process.env.PORT || 3001);
  const host = process.env.HOST || "0.0.0.0";

  await app.listen(port, host);
  console.log(`🚀 Vortex ERP NestJS Backend running on: http://localhost:${port}/api`);
  console.log(`📖 Swagger API Documentation available at: http://localhost:${port}/api/docs`);
}

void bootstrap();
