import { Module } from "@nestjs/common";
import { IdentityModule } from "@/modules/identity/identity.module";
import { CatalogController } from "./controllers/catalog.controller";
import { CatalogService } from "./services/catalog.service";

@Module({
  imports: [IdentityModule],
  controllers: [CatalogController],
  providers: [CatalogService],
  exports: [CatalogService],
})
export class CatalogModule { }
