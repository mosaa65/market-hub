import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "@/core/database/transaction-runner";
import { ServerSession } from "@/core/auth/session-context";
import { AuthorizationError, BusinessRuleError } from "@/core/errors/domain-error";
import { IdentityRepository } from "@/modules/identity/infrastructure/identity.repository";
import { CustodyRepository } from "../infrastructure/custody.repository";
import {
  CustodyIntakeDto,
  CustodyMillingDto,
  CustodyDeliveryDto,
} from "../dto/milling.dto";

@Injectable()
export class MillingService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly custodyRepo: CustodyRepository,
    private readonly identityRepo: IdentityRepository,
  ) { }

  private async assertMillingRole(session: ServerSession, tx: any): Promise<void> {
    for (const r of ["owner", "manager", "warehouse", "cashier"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بإدارة أمانات وعمليات الطحن");
  }

  async custodyIntake(
    session: ServerSession,
    input: CustodyIntakeDto,
  ): Promise<{ entryId: string; receiptNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const receiptNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      const entryId = await this.custodyRepo.insertCustodyMovement(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: input.itemId,
        movementType: "INTAKE",
        bags: input.bags,
        kg: input.kg,
        referenceNumber: receiptNumber,
        notes: input.notes ?? null,
        createdBy: session.userId,
      });

      return { entryId, receiptNumber };
    });
  }

  async custodyMilling(
    session: ServerSession,
    input: CustodyMillingDto,
  ): Promise<{ ok: boolean; referenceNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const currentBalance = await this.custodyRepo.lockCustodyBalance(
        tx,
        input.customerId,
        input.grainItemId,
      );

      if (currentBalance < input.kgIn) {
        throw new BusinessRuleError(
          `رصيد أمانات الحبوب غير كافٍ للطحن: المتاح (${currentBalance} كجم)، المطلوب (${input.kgIn} كجم)`,
        );
      }

      const referenceNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);

      // 1. خروج الحبوب للطحن
      await this.custodyRepo.insertCustodyMovement(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: input.grainItemId,
        movementType: "MILLING_INPUT",
        bags: input.bagsIn,
        kg: input.kgIn,
        referenceNumber,
        notes: `صرف حبوب للطحن — ${input.notes ?? ""}`,
        createdBy: session.userId,
      });

      // 2. دخول النواتج (دقيق/ردة) في أمانات العميل
      await this.custodyRepo.insertCustodyMovement(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: input.outputItemId,
        movementType: "OUTPUT",
        bags: input.bagsOut,
        kg: input.kgOut,
        referenceNumber,
        notes: `ناتج طحن — ${input.notes ?? ""}`,
        createdBy: session.userId,
      });

      return { ok: true, referenceNumber };
    });
  }

  async custodyDelivery(
    session: ServerSession,
    input: CustodyDeliveryDto,
  ): Promise<{ entryId: string; deliveryNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const currentBalance = await this.custodyRepo.lockCustodyBalance(
        tx,
        input.customerId,
        input.itemId,
      );

      if (currentBalance < input.kg) {
        throw new BusinessRuleError(
          `رصيد الأمانات المتاح للتسليم غير كافٍ: المتاح (${currentBalance} كجم)، المطلوب (${input.kg} كجم)`,
        );
      }

      const deliveryNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      const entryId = await this.custodyRepo.insertCustodyMovement(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: input.itemId,
        movementType: "DELIVERY",
        bags: input.bags,
        kg: input.kg,
        referenceNumber: deliveryNumber,
        notes: input.notes ?? null,
        createdBy: session.userId,
      });

      return { entryId, deliveryNumber };
    });
  }
}
