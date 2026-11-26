import { Module } from "@nestjs/common";
import { IdentityModule } from "@/modules/identity/identity.module";
import { AccountingModule } from "@/modules/accounting/accounting.module";
import { StockRepository } from "./infrastructure/stock.repository";
import { StockEngine } from "./domain/stock-engine";
import { StockService, StockConversionService } from "./services/stock.service";
import { StockController, StockConversionController } from "./controllers/stock.controller";

@Module({
  imports: [IdentityModule, AccountingModule],
  controllers: [StockController],
  providers: [StockRepository, StockEngine, StockService, StockConversionService],
  exports: [StockService, StockEngine, StockRepository, StockConversionService],
})
export class StockModule {}
