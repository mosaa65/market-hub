import { Module } from "@nestjs/common";
import { IdentityModule } from "@/modules/identity/identity.module";
import { StockModule } from "@/modules/stock/stock.module";
import { InventoryRepository } from "./infrastructure/inventory.repository";
import { InventoryService } from "./services/inventory.service";
import { InventoryController } from "./controllers/inventory.controller";

@Module({
  imports: [IdentityModule, StockModule],
  controllers: [InventoryController],
  providers: [InventoryRepository, InventoryService],
  exports: [InventoryService, InventoryRepository],
})
export class InventoryModule { }
