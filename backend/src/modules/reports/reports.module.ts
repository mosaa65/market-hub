import { Module } from "@nestjs/common";
import { ReportsRepository } from "./infrastructure/reports.repository";
import { ReportsService } from "./services/reports.service";
import { ReportsController } from "./controllers/reports.controller";

@Module({
  controllers: [ReportsController],
  providers: [ReportsRepository, ReportsService],
  exports: [ReportsService, ReportsRepository],
})
export class ReportsModule { }
