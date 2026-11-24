import { Module } from "@nestjs/common";
import { IdentityModule } from "@/modules/identity/identity.module";
import { StockModule } from "@/modules/stock/stock.module";
import { AccountingModule } from "@/modules/accounting/accounting.module";
import { PurchasingRepository } from "./infrastructure/purchasing.repository";
import { PurchasingService } from "./services/purchasing.service";
import { PurchasingController } from "./controllers/purchasing.controller";

@Module({
  imports: [IdentityModule, StockModule, AccountingModule],
  controllers: [PurchasingController],
  providers: [PurchasingRepository, PurchasingService],
  exports: [PurchasingService, PurchasingRepository],
})
export class PurchasingModule { }
