import { Module } from "@nestjs/common";
import { IdentityRepository } from "./infrastructure/identity.repository";
import { IdentityService } from "./services/identity.service";
import { IdentityController } from "./controllers/identity.controller";

@Module({
  controllers: [IdentityController],
  providers: [IdentityRepository, IdentityService],
  exports: [IdentityService, IdentityRepository],
})
export class IdentityModule { }
