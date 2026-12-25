import { Module } from "@nestjs/common";
import { FinanceMaintenanceService } from "./services/finance-maintenance.service";
import { AccountingModule } from "../accounting/accounting.module";

@Module({
  imports: [AccountingModule],
  providers: [FinanceMaintenanceService],
  exports: [FinanceMaintenanceService],
})
export class FinanceMaintenanceModule { }
