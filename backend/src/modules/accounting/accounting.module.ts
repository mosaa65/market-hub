import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { AccountingRepository } from "./infrastructure/accounting.repository";
import { AccountingService } from "./services/accounting.service";
import { AccountingController } from "./controllers/accounting.controller";
import { FiscalYearsController } from "./controllers/fiscal-years.controller";
import { FiscalYearService } from "./services/fiscal-year.service";

@Module({
  imports: [IdentityModule],
  controllers: [AccountingController, FiscalYearsController],
  providers: [AccountingRepository, AccountingService, FiscalYearService],
  exports: [AccountingService, AccountingRepository, FiscalYearService],
})
export class AccountingModule {}
