import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { AccountingModule } from "../accounting/accounting.module";
import { SalesModule } from "../sales/sales.module";
import { StockModule } from "../stock/stock.module";
import { ExpensesModule } from "../expenses/expenses.module";
import { CustodyRepository, CustodyDocumentRepository } from "./infrastructure/custody.repository";
import { MillingOperationsRepository } from "./infrastructure/milling-operations.repository";
import { MillingService } from "./services/milling.service";
import { MillingController } from "./controllers/milling.controller";

@Module({
  imports: [IdentityModule, AccountingModule, SalesModule, StockModule, ExpensesModule],
  controllers: [MillingController],
  providers: [
    CustodyRepository,
    CustodyDocumentRepository,
    MillingOperationsRepository,
    MillingService,
  ],
  exports: [
    MillingService,
    CustodyRepository,
    CustodyDocumentRepository,
    MillingOperationsRepository,
  ],
})
export class MillingModule {}
