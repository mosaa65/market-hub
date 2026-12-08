import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { HrRepository } from "./infrastructure/hr.repository";
import { EmployeesRepository } from "./infrastructure/employees.repository";
import { HrAuthService } from "./services/hr-auth.service";
import { HrService } from "./services/hr.service";
import { EmployeesService } from "./services/employees.service";
import { HrController } from "./controllers/hr.controller";
import { EmployeesController } from "./controllers/employees.controller";

@Module({
  imports: [IdentityModule],
  controllers: [HrController, EmployeesController],
  providers: [
    HrRepository,
    EmployeesRepository,
    HrAuthService,
    HrService,
    EmployeesService,
  ],
  exports: [HrService, EmployeesService, HrAuthService, HrRepository, EmployeesRepository],
})
export class HrModule { }
