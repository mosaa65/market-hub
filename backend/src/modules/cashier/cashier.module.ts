import { Module } from "@nestjs/common";
import { CashierService } from "./services/cashier.service";
import { AccountingModule } from "../accounting/accounting.module";

@Module({
  imports: [AccountingModule],
  providers: [CashierService],
  exports: [CashierService],
})
export class CashierModule { }
