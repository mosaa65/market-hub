import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { GoogleDriveBackupController } from "./controllers/google-drive-backup.controller";
import { DatabaseSnapshotService } from "./services/database-snapshot.service";
import { GoogleDriveApiClient } from "./services/google-drive-api.client";
import { GoogleDriveBackupService } from "./services/google-drive-backup.service";

@Module({
  imports: [IdentityModule],
  controllers: [GoogleDriveBackupController],
  providers: [GoogleDriveApiClient, DatabaseSnapshotService, GoogleDriveBackupService],
  exports: [GoogleDriveBackupService],
})
export class GoogleDriveBackupModule {}
