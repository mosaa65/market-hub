import { Module } from "@nestjs/common";
import { DatabaseModule } from "./core/database/database.module";
import { AuthModule } from "./core/auth/auth.module";
import { CacheModule } from "./core/cache/cache.module";
import { HealthModule } from "./core/health/health.module";
import { IdentityModule } from "./modules/identity/identity.module";
import { CatalogModule } from "./modules/catalog/catalog.module";
import { AccountingModule } from "./modules/accounting/accounting.module";
import { CurrencyModule } from "./modules/currency/currency.module";
import { StockModule } from "./modules/stock/stock.module";
import { InventoryModule } from "./modules/inventory/inventory.module";
import { SalesModule } from "./modules/sales/sales.module";
import { TreasuryModule } from "./modules/treasury/treasury.module";
import { PurchasingModule } from "./modules/purchasing/purchasing.module";
import { ExpensesModule } from "./modules/expenses/expenses.module";
import { ProductionModule } from "./modules/production/production.module";
import { MillingModule } from "./modules/milling/milling.module";
import { ReportsModule } from "./modules/reports/reports.module";
import { HrModule } from "./modules/hr/hr.module";
import { GoogleDriveBackupModule } from "./modules/google-drive-backup/google-drive-backup.module";
import { CashierModule } from "./modules/cashier/cashier.module";
import { FinanceMaintenanceModule } from "./modules/finance-maintenance/finance-maintenance.module";
import { PersonalLedgerModule } from "./modules/personal-ledger/personal-ledger.module";

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    CacheModule,
    HealthModule,
    IdentityModule,
    CatalogModule,
    AccountingModule,
    CurrencyModule,
    StockModule,
    InventoryModule,
    SalesModule,
    TreasuryModule,
    PurchasingModule,
    ExpensesModule,
    ProductionModule,
    MillingModule,
    ReportsModule,
    HrModule,
    GoogleDriveBackupModule,
    CashierModule,
    FinanceMaintenanceModule,
    PersonalLedgerModule,
  ],
})
export class AppModule {}
