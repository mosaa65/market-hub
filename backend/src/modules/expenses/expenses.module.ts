import { Module } from "@nestjs/common";
import { IdentityModule } from "@/modules/identity/identity.module";
import { AccountingModule } from "@/modules/accounting/accounting.module";
import { ExpensesRepository } from "./infrastructure/expenses.repository";
import { ExpensesService } from "./services/expenses.service";
import { ExpensesController } from "./controllers/expenses.controller";

@Module({
  imports: [IdentityModule, AccountingModule],
  controllers: [ExpensesController],
  providers: [ExpensesRepository, ExpensesService],
  exports: [ExpensesService, ExpensesRepository],
})
export class ExpensesModule { }
