import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { AccountingModule } from "../accounting/accounting.module";
import { CurrencyRepository } from "./infrastructure/currency.repository";
import { CurrencyService } from "./services/currency.service";
import { FxService } from "./services/fx.service";
import { CurrencyController } from "./controllers/currency.controller";

@Module({
  imports: [IdentityModule, AccountingModule],
  controllers: [CurrencyController],
  providers: [CurrencyRepository, CurrencyService, FxService],
  exports: [CurrencyService, FxService, CurrencyRepository],
})
export class CurrencyModule {}
