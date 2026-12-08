import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { HrRepository } from "./infrastructure/hr.repository";
import { HrAuthService } from "./services/hr-auth.service";
import { HrService } from "./services/hr.service";
import { HrController } from "./controllers/hr.controller";

@Module({
  imports: [IdentityModule],
  controllers: [HrController],
  providers: [HrRepository, HrAuthService, HrService],
  exports: [HrService, HrAuthService, HrRepository],
})
export class HrModule { }
