import { Module, Global } from "@nestjs/common";
import { PgService } from "./pg.service";
import { TransactionRunner } from "./transaction-runner";

@Global()
@Module({
  providers: [PgService, TransactionRunner],
  exports: [PgService, TransactionRunner],
})
export class DatabaseModule { }
