import { Module } from "@nestjs/common";
import { CashierService } from "./services/cashier.service";
import { AccountingModule } from "../accounting/accounting.module";
import { IdentityModule } from "../identity/identity.module";

@Module({
  imports: [AccountingModule, IdentityModule],
  providers: [CashierService],
  exports: [CashierService],
})
export class CashierModule { }
