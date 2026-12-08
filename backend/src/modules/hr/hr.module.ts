import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { HrRepository } from "./infrastructure/hr.repository";
import { EmployeesRepository } from "./infrastructure/employees.repository";
import { AttendanceRepository } from "./infrastructure/attendance.repository";
import { HrAuthService } from "./services/hr-auth.service";
import { HrService } from "./services/hr.service";
import { EmployeesService } from "./services/employees.service";
import { AttendanceService } from "./services/attendance.service";
import { HrController } from "./controllers/hr.controller";
import { EmployeesController } from "./controllers/employees.controller";
import { AttendanceController } from "./controllers/attendance.controller";

@Module({
  imports: [IdentityModule],
  controllers: [HrController, EmployeesController, AttendanceController],
  providers: [
    HrRepository,
    EmployeesRepository,
    AttendanceRepository,
    HrAuthService,
    HrService,
    EmployeesService,
    AttendanceService,
  ],
  exports: [
    HrService,
    EmployeesService,
    AttendanceService,
    HrAuthService,
    HrRepository,
    EmployeesRepository,
    AttendanceRepository,
  ],
})
export class HrModule { }
