import { Module } from "@nestjs/common";
import { IdentityModule } from "@/modules/identity/identity.module";
import { AccountingRepository } from "./infrastructure/accounting.repository";
import { AccountingService } from "./services/accounting.service";
import { AccountingController } from "./controllers/accounting.controller";

@Module({
  imports: [IdentityModule],
  controllers: [AccountingController],
  providers: [AccountingRepository, AccountingService],
  exports: [AccountingService, AccountingRepository],
})
export class AccountingModule { }
