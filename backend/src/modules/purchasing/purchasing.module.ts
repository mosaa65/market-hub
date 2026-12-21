import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { StockModule } from "../stock/stock.module";
import { AccountingModule } from "../accounting/accounting.module";
import { CurrencyModule } from "../currency/currency.module";
import { PurchasingRepository } from "./infrastructure/purchasing.repository";
import { PurchasingService } from "./services/purchasing.service";
import { PurchasingController } from "./controllers/purchasing.controller";

@Module({
  imports: [IdentityModule, StockModule, AccountingModule, CurrencyModule],
  controllers: [PurchasingController],
  providers: [PurchasingRepository, PurchasingService],
  exports: [PurchasingService, PurchasingRepository],
})
export class PurchasingModule {}
