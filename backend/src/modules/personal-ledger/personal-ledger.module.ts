import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { PersonalLedgerController } from "./controllers/personal-ledger.controller";
import { PersonalLedgerService } from "./services/personal-ledger.service";

@Module({
  imports: [IdentityModule],
  controllers: [PersonalLedgerController],
  providers: [PersonalLedgerService],
})
export class PersonalLedgerModule {}
