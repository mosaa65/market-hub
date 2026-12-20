import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { StockModule } from "../stock/stock.module";
import { AccountingModule } from "../accounting/accounting.module";
import { CurrencyModule } from "../currency/currency.module";
import { SalesRepository } from "./infrastructure/sales.repository";
import { SalesService } from "./services/sales.service";
import { SalesController } from "./controllers/sales.controller";

@Module({
  imports: [IdentityModule, StockModule, AccountingModule, CurrencyModule],
  controllers: [SalesController],
  providers: [SalesRepository, SalesService],
  exports: [SalesService, SalesRepository],
})
export class SalesModule {}
