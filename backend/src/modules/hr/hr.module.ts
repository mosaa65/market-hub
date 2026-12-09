import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { AccountingModule } from "../accounting/accounting.module";
import { HrRepository } from "./infrastructure/hr.repository";
import { EmployeesRepository } from "./infrastructure/employees.repository";
import { AttendanceRepository } from "./infrastructure/attendance.repository";
import { LeaveRepository } from "./infrastructure/leave.repository";
import { PayrollRepository } from "./infrastructure/payroll.repository";
import { PayrollAccountingRepository } from "./infrastructure/payroll-accounting.repository";
import { LoansRepository } from "./infrastructure/loans.repository";
import { PaymentsRepository } from "./infrastructure/payments.repository";
import { TerminationsRepository } from "./infrastructure/terminations.repository";
import { DocumentsAssetsRepository } from "./infrastructure/documents-assets.repository";
import { HrReportsRepository } from "./infrastructure/hr-reports.repository";
import { HrAuthService } from "./services/hr-auth.service";
import { HrService } from "./services/hr.service";
import { EmployeesService } from "./services/employees.service";
import { AttendanceService } from "./services/attendance.service";
import { LeaveService } from "./services/leave.service";
import { PayrollService } from "./services/payroll.service";
import { PayrollPostingService } from "./services/payroll-posting.service";
import { LoansService } from "./services/loans.service";
import { PaymentsService } from "./services/payments.service";
import { TerminationsService } from "./services/terminations.service";
import { DocumentsAssetsService } from "./services/documents-assets.service";
import { HrReportsService } from "./services/hr-reports.service";
import { HrController } from "./controllers/hr.controller";
import { EmployeesController } from "./controllers/employees.controller";
import { AttendanceController } from "./controllers/attendance.controller";
import { LeaveController } from "./controllers/leave.controller";
import { PayrollController } from "./controllers/payroll.controller";
import { PayrollAccountingController } from "./controllers/payroll-accounting.controller";
import { LoansController } from "./controllers/loans.controller";
import { PaymentsController } from "./controllers/payments.controller";
import { TerminationsController } from "./controllers/terminations.controller";
import { DocumentsAssetsController } from "./controllers/documents-assets.controller";
import { HrReportsController } from "./controllers/hr-reports.controller";

@Module({
  imports: [IdentityModule, AccountingModule],
  controllers: [
    HrController,
    EmployeesController,
    AttendanceController,
    LeaveController,
    PayrollController,
    PayrollAccountingController,
    LoansController,
    PaymentsController,
    TerminationsController,
    DocumentsAssetsController,
    HrReportsController,
  ],
  providers: [
    HrRepository,
    EmployeesRepository,
    AttendanceRepository,
    LeaveRepository,
    PayrollRepository,
    PayrollAccountingRepository,
    LoansRepository,
    PaymentsRepository,
    TerminationsRepository,
    DocumentsAssetsRepository,
    HrReportsRepository,
    HrAuthService,
    HrService,
    EmployeesService,
    AttendanceService,
    LeaveService,
    PayrollService,
    PayrollPostingService,
    LoansService,
    PaymentsService,
    TerminationsService,
    DocumentsAssetsService,
    HrReportsService,
  ],
  exports: [
    HrService,
    EmployeesService,
    AttendanceService,
    LeaveService,
    PayrollService,
    PayrollPostingService,
    LoansService,
    PaymentsService,
    TerminationsService,
    DocumentsAssetsService,
    HrReportsService,
    HrAuthService,
    HrRepository,
    EmployeesRepository,
    AttendanceRepository,
    LeaveRepository,
    PayrollRepository,
    PayrollAccountingRepository,
    LoansRepository,
    PaymentsRepository,
    TerminationsRepository,
    DocumentsAssetsRepository,
    HrReportsRepository,
  ],
})
export class HrModule {}
