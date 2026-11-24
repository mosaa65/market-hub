import { Injectable } from "@nestjs/common";
import { ServerSession } from "@/core/auth/session-context";
import { AuthorizationError } from "@/core/errors/domain-error";
import { ReportsRepository } from "../infrastructure/reports.repository";
import { SupplierStatementDto } from "../dto/reports.dto";

@Injectable()
export class ReportsService {
  constructor(private readonly reportsRepo: ReportsRepository) { }

  async getChartOfAccountsTree(session: ServerSession) {
    if (!session?.userId) throw new AuthorizationError("المصادقة مطلوبة لعرض شجرة الحسابات");
    return this.reportsRepo.getChartOfAccountsTree();
  }

  async getSupplierStatement(session: ServerSession, dto: SupplierStatementDto) {
    if (!session?.userId) throw new AuthorizationError("المصادقة مطلوبة لعرض كشف حساب المورد");
    return this.reportsRepo.getSupplierStatement(dto.supplierId, dto.startDate, dto.endDate);
  }
}
