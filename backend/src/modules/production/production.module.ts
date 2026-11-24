import { Module } from "@nestjs/common";
import { IdentityModule } from "@/modules/identity/identity.module";
import { StockModule } from "@/modules/stock/stock.module";
import { AccountingModule } from "@/modules/accounting/accounting.module";
import { ProductionRepository } from "./infrastructure/production.repository";
import { ProductionService } from "./services/production.service";
import { ProductionController } from "./controllers/production.controller";

@Module({
  imports: [IdentityModule, StockModule, AccountingModule],
  controllers: [ProductionController],
  providers: [ProductionRepository, ProductionService],
  exports: [ProductionService, ProductionRepository],
})
export class ProductionModule { }
