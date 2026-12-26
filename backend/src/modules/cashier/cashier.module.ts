import { Module } from "@nestjs/common";
import { CashierService } from "./services/cashier.service";
import { AccountingModule } from "../accounting/accounting.module";
import { IdentityModule } from "../identity/identity.module";
import { CashierController } from "./controllers/cashier.controller";

@Module({
  imports: [AccountingModule, IdentityModule],
  controllers: [CashierController],
  providers: [CashierService],
  exports: [CashierService],
})
export class CashierModule {}
