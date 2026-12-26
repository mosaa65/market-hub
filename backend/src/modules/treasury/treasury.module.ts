import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { AccountingModule } from "../accounting/accounting.module";
import { CurrencyModule } from "../currency/currency.module";
import { TreasuryRepository } from "./infrastructure/treasury.repository";
import { TreasuryService } from "./services/treasury.service";
import { VoucherEditingService } from "./services/voucher-editing.service";
import { TreasuryController } from "./controllers/treasury.controller";
import { OwnerDrawingsController } from "./controllers/owner-drawings.controller";
import { OwnerDrawingsService } from "./services/owner-drawings.service";
import { TreasuryVesselsController } from "./controllers/treasury-vessels.controller";
import { TreasuryVesselsService } from "./services/treasury-vessels.service";

@Module({
  imports: [IdentityModule, AccountingModule, CurrencyModule],
  controllers: [TreasuryController, OwnerDrawingsController, TreasuryVesselsController],
  providers: [
    TreasuryRepository,
    TreasuryService,
    VoucherEditingService,
    OwnerDrawingsService,
    TreasuryVesselsService,
  ],
  exports: [TreasuryService, TreasuryRepository, VoucherEditingService, TreasuryVesselsService],
})
export class TreasuryModule {}
