import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { AccountingModule } from "../accounting/accounting.module";
import { CurrencyModule } from "../currency/currency.module";
import { ExpensesRepository } from "./infrastructure/expenses.repository";
import { ExpensesService } from "./services/expenses.service";
import { ExpensesController } from "./controllers/expenses.controller";

@Module({
  imports: [IdentityModule, AccountingModule, CurrencyModule],
  controllers: [ExpensesController],
  providers: [ExpensesRepository, ExpensesService],
  exports: [ExpensesService, ExpensesRepository],
})
export class ExpensesModule {}
