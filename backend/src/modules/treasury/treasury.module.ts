import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { AccountingModule } from "../accounting/accounting.module";
import { TreasuryRepository } from "./infrastructure/treasury.repository";
import { TreasuryService } from "./services/treasury.service";
import { VoucherEditingService } from "./services/voucher-editing.service";
import { TreasuryController } from "./controllers/treasury.controller";

@Module({
  imports: [IdentityModule, AccountingModule],
  controllers: [TreasuryController],
  providers: [TreasuryRepository, TreasuryService, VoucherEditingService],
  exports: [TreasuryService, TreasuryRepository, VoucherEditingService],
})
export class TreasuryModule {}
