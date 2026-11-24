import { Module } from "@nestjs/common";
import { IdentityModule } from "@/modules/identity/identity.module";
import { StockModule } from "@/modules/stock/stock.module";
import { AccountingModule } from "@/modules/accounting/accounting.module";
import { SalesRepository } from "./infrastructure/sales.repository";
import { SalesService } from "./services/sales.service";
import { SalesController } from "./controllers/sales.controller";

@Module({
  imports: [IdentityModule, StockModule, AccountingModule],
  controllers: [SalesController],
  providers: [SalesRepository, SalesService],
  exports: [SalesService, SalesRepository],
})
export class SalesModule { }
