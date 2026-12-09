import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import { ConflictError, ValidationError } from "../../../core/errors/domain-error";
import { HrAuthService } from "./hr-auth.service";
import { DocumentsAssetsRepository } from "../infrastructure/documents-assets.repository";
import {
  UpsertDocumentTypeDto,
  UpsertEmployeeDocumentDto,
  DocumentListDto,
  UpsertEmployeeAssetDto,
  ReturnAssetDto,
  AssetListDto,
} from "../dto/documents-assets.dto";

/** المستندات والعهد — المرحلة 7. */
@Injectable()
export class DocumentsAssetsService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly repo: DocumentsAssetsRepository,
    private readonly hrAuth: HrAuthService,
  ) { }

  /* ------------------------------ المستندات ------------------------------ */

  async listTypes(session: ServerSession) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.view");
      return { types: await this.repo.listTypes(tx) };
    });
  }

  async saveType(session: ServerSession, input: UpsertDocumentTypeDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.settings.manage");
      const id = await this.repo.upsertType(tx, {
        id: input.id,
        code: input.code.trim(),
        name_ar: input.name_ar.trim(),
        name_en: input.name_en?.trim() ?? null,
        requires_expiry: input.requires_expiry,
        is_active: input.is_active,
        sort_order: input.sort_order,
      });
      return { ok: true as const, id };
    });
  }

  async listDocuments(session: ServerSession, filters: DocumentListDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.view");
      return {
        documents: await this.repo.listDocuments(tx, {
          employeeId: filters.employee_id,
          documentTypeId: filters.document_type_id,
          expiringWithinDays: filters.expiring_within_days,
          limit: filters.limit ?? 200,
        }),
      };
    });
  }

  async saveDocument(session: ServerSession, input: UpsertEmployeeDocumentDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.manage");
      if (input.issued_date && input.expiry_date && input.expiry_date < input.issued_date) {
        throw new ValidationError("تاريخ الانتهاء يسبق تاريخ الإصدار");
      }
      const id = await this.repo.upsertDocument(tx, session.userId, {
        id: input.id,
        employee_id: input.employee_id,
        document_type_id: input.document_type_id,
        document_number: input.document_number?.trim() ?? null,
        issued_date: input.issued_date ?? null,
        expiry_date: input.expiry_date ?? null,
        file_path: input.file_path?.trim() ?? null,
        notes: input.notes?.trim() ?? null,
      });
      return { ok: true as const, id };
    });
  }

  async deleteDocument(session: ServerSession, id: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.manage");
      await this.repo.deleteDocument(tx, id);
      return { ok: true as const };
    });
  }

  /* --------------------------------- العهد --------------------------------- */

  async listAssets(session: ServerSession, filters: AssetListDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.view");
      return {
        assets: await this.repo.listAssets(tx, {
          employeeId: filters.employee_id,
          status: filters.status,
          limit: filters.limit ?? 200,
        }),
      };
    });
  }

  async saveAsset(session: ServerSession, input: UpsertEmployeeAssetDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.manage");
      const id = await this.repo.upsertAsset(tx, session.userId, {
        id: input.id,
        employee_id: input.employee_id,
        fixed_asset_id: input.fixed_asset_id ?? null,
        asset_name: input.asset_name.trim(),
        asset_code: input.asset_code?.trim() ?? null,
        assigned_date: input.assigned_date,
        value: input.value ?? null,
        notes: input.notes?.trim() ?? null,
      });
      return { ok: true as const, id };
    });
  }

  async returnAsset(session: ServerSession, input: ReturnAssetDto) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.manage");
      await this.repo.returnAsset(tx, input.id, {
        returned_date: input.returned_date,
        status: input.status,
        notes: input.notes?.trim() ?? null,
      });
      return { ok: true as const };
    });
  }

  async outstandingAssets(session: ServerSession, employeeId: string) {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.hrAuth.assert(tx, session, "hr.employee.view");
      return { outstanding: await this.repo.outstandingAssets(tx, employeeId) };
    });
  }

  /** بوابة المخالصة: لا إنهاء مع عهد غير مُرجعة. */
  async assertNoOutstandingAssets(tx: any, employeeId: string): Promise<void> {
    if ((await this.repo.outstandingAssets(tx, employeeId)) > 0) {
      throw new ConflictError("لا يمكن الإنهاء مع عهد أصول غير مُرجعة — أرجع العهد أولاً");
    }
  }
}
