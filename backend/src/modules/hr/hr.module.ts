import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { HrRepository } from "./infrastructure/hr.repository";
import { EmployeesRepository } from "./infrastructure/employees.repository";
import { AttendanceRepository } from "./infrastructure/attendance.repository";
import { LeaveRepository } from "./infrastructure/leave.repository";
import { HrAuthService } from "./services/hr-auth.service";
import { HrService } from "./services/hr.service";
import { EmployeesService } from "./services/employees.service";
import { AttendanceService } from "./services/attendance.service";
import { LeaveService } from "./services/leave.service";
import { HrController } from "./controllers/hr.controller";
import { EmployeesController } from "./controllers/employees.controller";
import { AttendanceController } from "./controllers/attendance.controller";
import { LeaveController } from "./controllers/leave.controller";

@Module({
  imports: [IdentityModule],
  controllers: [HrController, EmployeesController, AttendanceController, LeaveController],
  providers: [
    HrRepository,
    EmployeesRepository,
    AttendanceRepository,
    LeaveRepository,
    HrAuthService,
    HrService,
    EmployeesService,
    AttendanceService,
    LeaveService,
  ],
  exports: [
    HrService,
    EmployeesService,
    AttendanceService,
    LeaveService,
    HrAuthService,
    HrRepository,
    EmployeesRepository,
    AttendanceRepository,
    LeaveRepository,
  ],
})
export class HrModule { }
