import { Controller, Get } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse } from "@nestjs/swagger";
import { PgService } from "../database/pg.service";

@ApiTags("System")
@Controller("health")
export class HealthController {
  constructor(private readonly pgService: PgService) { }

  @Get()
  @ApiOperation({ summary: "فحص جاهزية الخادم وقاعدة البيانات وسرعة الاستجابة" })
  @ApiResponse({ status: 200, description: "الخادم وقاعدة البيانات يعملان بشكل طبيعي" })
  async getHealth() {
    const dbStatus = await this.pgService.ping();
    return {
      status: dbStatus.ok ? "healthy" : "degraded",
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      database: {
        connected: dbStatus.ok,
        latencyMs: dbStatus.latencyMs,
        ...(dbStatus.error ? { error: dbStatus.error } : {}),
      },
    };
  }
}
