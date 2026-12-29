import { Module } from "@nestjs/common";
import { CashierService } from "./services/cashier.service";
import { AccountingModule } from "../accounting/accounting.module";
import { CurrencyModule } from "../currency/currency.module";
import { IdentityModule } from "../identity/identity.module";
import { CashierController } from "./controllers/cashier.controller";

@Module({
  imports: [AccountingModule, CurrencyModule, IdentityModule],
  controllers: [CashierController],
  providers: [CashierService],
  exports: [CashierService],
})
export class CashierModule {}
