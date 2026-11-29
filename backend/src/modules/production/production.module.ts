import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { StockModule } from "../stock/stock.module";
import { AccountingModule } from "../accounting/accounting.module";
import { ExpensesModule } from "../expenses/expenses.module";
import { ProductionRepository } from "./infrastructure/production.repository";
import { ProductionService, SmartManufactureService } from "./services/production.service";
import {
  ProductionController,
  SmartManufactureController,
} from "./controllers/production.controller";

@Module({
  imports: [IdentityModule, StockModule, AccountingModule, ExpensesModule],
  controllers: [ProductionController, SmartManufactureController],
  providers: [ProductionRepository, ProductionService, SmartManufactureService],
  exports: [ProductionService, SmartManufactureService, ProductionRepository],
})
export class ProductionModule {}
