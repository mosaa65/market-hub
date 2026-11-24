import { Module } from "@nestjs/common";
import { IdentityModule } from "@/modules/identity/identity.module";
import { AccountingModule } from "@/modules/accounting/accounting.module";
import { TreasuryRepository } from "./infrastructure/treasury.repository";
import { TreasuryService } from "./services/treasury.service";
import { TreasuryController } from "./controllers/treasury.controller";

@Module({
  imports: [IdentityModule, AccountingModule],
  controllers: [TreasuryController],
  providers: [TreasuryRepository, TreasuryService],
  exports: [TreasuryService, TreasuryRepository],
})
export class TreasuryModule { }
