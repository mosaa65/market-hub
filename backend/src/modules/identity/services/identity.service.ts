import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "@/core/database/transaction-runner";
import { ServerSession } from "@/core/auth/session-context";
import { AuthorizationError, ValidationError } from "@/core/errors/domain-error";
import { IdentityRepository } from "../infrastructure/identity.repository";
import { SetProfileActiveDto } from "../dto/set-profile-active.dto";

@Injectable()
export class IdentityService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly identityRepo: IdentityRepository,
  ) { }

  async setProfileActive(session: ServerSession, input: SetProfileActiveDto): Promise<void> {
    if (!input.userId || input.isActive === undefined || input.isActive === null) {
      throw new ValidationError("User and active status are required");
    }

    await this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isSuperadmin = await this.identityRepo.isPlatformSuperadmin(tx, session.userId);
      const targetIsPlatformAdmin = await this.identityRepo.isPlatformAdminUser(tx, input.userId);

      // Business Rule: Check actor permissions
      if (!isOwner && !isSuperadmin) {
        throw new AuthorizationError(
          "Only a store owner or platform superadmin may change account status",
        );
      }
      if (input.userId === session.userId && !input.isActive) {
        throw new AuthorizationError("You cannot deactivate your own account");
      }
      if (targetIsPlatformAdmin) {
        throw new AuthorizationError(
          "Manage platform access through the platform admin registry",
        );
      }

      // Business Rule: Lock advisory lock and prevent deactivating last active owner
      await this.identityRepo.lockActiveOwnerStatus(tx);
      const targetHasOwner = await this.identityRepo.targetHasOwnerRole(tx, input.userId);
      const otherOwnerExists = await this.identityRepo.otherActiveOwnerExists(tx, input.userId);

      if (!input.isActive && targetHasOwner && !otherOwnerExists) {
        throw new AuthorizationError("The last active store owner cannot be deactivated");
      }

      await this.identityRepo.updateProfileActive(tx, input.userId, input.isActive);
    });
  }
}
