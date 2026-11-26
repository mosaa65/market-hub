import { Module } from "@nestjs/common";
import { IdentityModule } from "@/modules/identity/identity.module";
import { AccountingModule } from "@/modules/accounting/accounting.module";
import { SalesModule } from "@/modules/sales/sales.module";
import { CustodyRepository, CustodyDocumentRepository } from "./infrastructure/custody.repository";
import { MillingService } from "./services/milling.service";
import { MillingController } from "./controllers/milling.controller";

@Module({
  imports: [IdentityModule, AccountingModule, SalesModule],
  controllers: [MillingController],
  providers: [CustodyRepository, CustodyDocumentRepository, MillingService],
  exports: [MillingService, CustodyRepository, CustodyDocumentRepository],
})
export class MillingModule {}
