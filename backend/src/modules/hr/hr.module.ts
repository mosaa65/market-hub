import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { AccountingModule } from "../accounting/accounting.module";
import { HrRepository } from "./infrastructure/hr.repository";
import { EmployeesRepository } from "./infrastructure/employees.repository";
import { AttendanceRepository } from "./infrastructure/attendance.repository";
import { LeaveRepository } from "./infrastructure/leave.repository";
import { PayrollRepository } from "./infrastructure/payroll.repository";
import { PayrollAccountingRepository } from "./infrastructure/payroll-accounting.repository";
import { HrAuthService } from "./services/hr-auth.service";
import { HrService } from "./services/hr.service";
import { EmployeesService } from "./services/employees.service";
import { AttendanceService } from "./services/attendance.service";
import { LeaveService } from "./services/leave.service";
import { PayrollService } from "./services/payroll.service";
import { PayrollPostingService } from "./services/payroll-posting.service";
import { HrController } from "./controllers/hr.controller";
import { EmployeesController } from "./controllers/employees.controller";
import { AttendanceController } from "./controllers/attendance.controller";
import { LeaveController } from "./controllers/leave.controller";
import { PayrollController } from "./controllers/payroll.controller";
import { PayrollAccountingController } from "./controllers/payroll-accounting.controller";

@Module({
  imports: [IdentityModule, AccountingModule],
  controllers: [
    HrController,
    EmployeesController,
    AttendanceController,
    LeaveController,
    PayrollController,
    PayrollAccountingController,
  ],
  providers: [
    HrRepository,
    EmployeesRepository,
    AttendanceRepository,
    LeaveRepository,
    PayrollRepository,
    PayrollAccountingRepository,
    HrAuthService,
    HrService,
    EmployeesService,
    AttendanceService,
    LeaveService,
    PayrollService,
    PayrollPostingService,
  ],
  exports: [
    HrService,
    EmployeesService,
    AttendanceService,
    LeaveService,
    PayrollService,
    PayrollPostingService,
    HrAuthService,
    HrRepository,
    EmployeesRepository,
    AttendanceRepository,
    LeaveRepository,
    PayrollRepository,
    PayrollAccountingRepository,
  ],
})
export class HrModule {}
