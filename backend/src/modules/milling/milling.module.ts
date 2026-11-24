import { Module } from "@nestjs/common";
import { IdentityModule } from "@/modules/identity/identity.module";
import { CustodyRepository } from "./infrastructure/custody.repository";
import { MillingService } from "./services/milling.service";
import { MillingController } from "./controllers/milling.controller";

@Module({
  imports: [IdentityModule],
  controllers: [MillingController],
  providers: [CustodyRepository, MillingService],
  exports: [MillingService, CustodyRepository],
})
export class MillingModule { }
