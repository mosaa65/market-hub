import "reflect-metadata";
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

// Load environment variables from project root (.env) for local/Docker runs
if (!process.env.VERCEL) {
  dotenv.config({ path: "../.env" });
  dotenv.config();
}

let cachedApp: NestFastifyApplication | null = null;
let cachedAppPromise: Promise<NestFastifyApplication> | null = null;

export async function createNestServer(): Promise<NestFastifyApplication> {
  if (cachedApp) {
    return cachedApp;
  }
  if (cachedAppPromise) {
    return cachedAppPromise;
  }

  cachedAppPromise = (async () => {
    const adapter = new FastifyAdapter({
      logger: process.env.NODE_ENV !== "production",
      trustProxy: true,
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

    // Performance Hardening: Fast gzip compression without blocking event loop on dynamic Brotli
    await app.register(compress, {
      encodings: ["gzip", "deflate"],
      threshold: 4096, // Compress responses larger than 4KB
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

    // Private Network Access (Chrome 130+): السماح لطلبات loopback→loopback من التطوير المحلي
    try {
      const httpAdapter = app.getHttpAdapter();
      if (httpAdapter?.getInstance) {
        const instance = httpAdapter.getInstance();
        instance.addHook("onRequest", async (req: any, reply: any) => {
          const origin = req.headers["origin"];
          if (origin) {
            reply.header("Access-Control-Allow-Origin", origin);
            reply.header("Access-Control-Allow-Credentials", "true");
            reply.header("Access-Control-Allow-Private-Network", "true");
            if (req.method === "OPTIONS") {
              reply.header("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
              reply.header(
                "Access-Control-Allow-Headers",
                req.headers["access-control-request-headers"] || "*",
              );
              return reply.status(204).send();
            }
          }
        });
      }
    } catch {
      // تجاهل إن لم يتوفر المثيل
    }

    // Global Filters & Pipes
    app.useGlobalFilters(new GlobalExceptionFilter());
    app.useGlobalPipes(new ZodValidationPipe());

    // Swagger Documentation Setup (non-fatal if static assets are unavailable in serverless bundles)
    try {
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
        .addTag("Currency", "العملات وأسعار الصرف وفروقات العملة")
        .addTag("Expenses", "دورة حياة المصروفات والاعتمادات")
        .addTag("Production", "أوامر الإنتاج والتصنيع وحساب الكلفة")
        .addTag("Milling", "أمانات وعمليات الطحن ونواتج الحبوب")
        .addTag("Reports", "التقارير المالية والتحليلية والنسخ الاحتياطي")
        .build();

      const document = SwaggerModule.createDocument(app, config);
      SwaggerModule.setup("api/docs", app, document, {
        ui: !process.env.VERCEL,
      });
    } catch (swaggerErr) {
      console.warn(
        "Swagger setup skipped:",
        swaggerErr instanceof Error ? swaggerErr.message : swaggerErr,
      );
    }

    await app.init();
    const fastifyInstance = app.getHttpAdapter().getInstance();
    await fastifyInstance.ready();

    cachedApp = app;
    return app;
  })().catch((err) => {
    cachedAppPromise = null;
    throw err;
  });

  return cachedAppPromise;
}

// ─── Vercel Serverless Function Handler ───
export default async function handler(req: any, res: any) {
  try {
    const app = await createNestServer();
    const fastifyInstance = app.getHttpAdapter().getInstance();

    await new Promise<void>((resolve, reject) => {
      res.once("finish", resolve);
      res.once("close", resolve);
      res.once("error", reject);
      fastifyInstance.server.emit("request", req, res);
    });
  } catch (err) {
    console.error("Vercel handler error:", err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          ok: false,
          error: {
            code: "FUNCTION_STARTUP_ERROR",
            message: err instanceof Error ? err.message : "Unexpected server initialization error",
          },
        }),
      );
    }
  }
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
