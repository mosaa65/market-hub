/** اختيار مزود البيانات من معرّفه في تعريف التقرير. */
import { PurchaseRegisterDataProvider } from "./purchase-register";
import { SalesRegisterDataProvider } from "./sales-register";
import { SERVER_REPORT_PROVIDER_ID, ServerReportDataProvider } from "./server-report";
import type { IDataProvider } from "./types";

export function getReportDataProvider(dataProviderId: string | undefined): IDataProvider<any, any> {
  if (dataProviderId === "dp-purchase-register") return new PurchaseRegisterDataProvider();
  if (dataProviderId === SERVER_REPORT_PROVIDER_ID) return new ServerReportDataProvider();
  return new SalesRegisterDataProvider();
}
