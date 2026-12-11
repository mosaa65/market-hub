import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../../../..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("هجرة تعديل الإنتاج تضيف الأعمدة والمحفزات وحارس الجلسة وسجل المراجعات", () => {
  const mig = read("supabase/migrations/20261213000001_production_editing_revisions.sql");
  for (const col of ["revision_count", "last_edited_at", "last_edited_by", "last_edit_reason"]) {
    assert.ok(mig.includes(col), `العمود ${col} موجود في الهجرة`);
  }
  assert.match(mig, /'production_order'/);
  assert.match(mig, /invoice_revisions_document_type_check/);
  assert.match(mig, /tg_prevent_production_order_number_change/);
  assert.match(mig, /current_setting\('app\.production_edit', true\) = 'on'/);
  assert.match(mig, /production_guard_posted_void_output/);
  assert.match(mig, /production_guard_cost_allocation_write/);
  assert.match(mig, /production_order_edit_reversal/);
  assert.match(mig, /production_order_superseded/);
  assert.match(mig, /production_order_cost_detail/);
  assert.match(mig, /production_order_history/);
});

test("الباك اند يدعم التعديل الذري لأوامر الإنتاج مع فحص الصلاحيات والموانع والمخزون", () => {
  const stockEngine = read("backend/src/modules/stock/domain/stock-engine.ts");
  const dto = read("backend/src/modules/production/dto/production.dto.ts");
  const controller = read("backend/src/modules/production/controllers/production.controller.ts");
  const service = read("backend/src/modules/production/services/production.service.ts");
  const repo = read("backend/src/modules/production/infrastructure/production.repository.ts");

  assert.match(stockEngine, /production_order_edit_reversal/);
  assert.match(dto, /updateProductionOrderSchema/);
  assert.match(dto, /editReason/);
  assert.match(dto, /expectedRevision/);

  assert.match(controller, /@Get\("orders\/:orderId\/edit-context"\)/);
  assert.match(controller, /@Get\("orders\/:orderId\/revisions"\)/);
  assert.match(controller, /@Put\("orders\/:orderId"\)/);

  assert.match(service, /assertProductionEditRole/);
  assert.match(service, /"owner", "manager", "accountant"/);
  assert.match(service, /expectedRevision/);
  assert.match(service, /checkProductionOrderBlockers/);
  assert.match(service, /assertPeriodOpen\(tx, header\.production_date\)/);
  assert.match(service, /assertPeriodOpen\(tx, targetProductionDate\)/);
  assert.match(service, /set_config\('app\.production_edit', 'on', true\)/);
  assert.match(service, /set_config\('app\.production_edit', 'off', true\)/);
  assert.match(service, /insertOrderRevision/);
  assert.match(service, /production\.order\.edited/);

  const delIdx = service.indexOf("restoreBatchesAndDeleteOrderDetails");
  const revExpIdx = service.indexOf("markDirectCostExpensesReversed");
  assert.ok(delIdx > 0 && revExpIdx > delIdx, "حذف التخصيصات يسبق عكس مستندات التكلفة المباشرة");

  assert.match(repo, /ON CONFLICT \(product_id, warehouse_id, batch_number\)/);
  assert.match(repo, /findDefaultMassUomId/);
  assert.match(repo, /markProductionMovementsSuperseded/);
  assert.match(repo, /findInlineDirectCostEntries/);
});

test("الواجهة الأمامية وجسر API يدعمان تعديل تشغيلة الإنتاج وسجل المراجعات", () => {
  const nestClient = read("src/lib/api/nest-client.ts");
  const prodReads = read("src/functions/production/production-reads.ts");
  const prodOrders = read("src/lib/production/production-orders.ts");
  const confirmDialog = read("src/components/invoices/invoice-edit-confirm-dialog.tsx");
  const revisionsDrawer = read("src/components/invoices/invoice-revisions-drawer.tsx");
  const prodRoute = read("src/routes/_app.production.tsx");
  const manufacturePage = read("src/routes/_app.milling.manufacture.tsx");
  const historyPage = read("src/routes/_app.milling.production-orders.tsx");
  const costDrawer = read("src/components/production/production-cost-detail-drawer.tsx");

  assert.match(nestClient, /getEditContext:/);
  assert.match(nestClient, /getRevisions:/);
  assert.match(nestClient, /updateOrder:/);

  assert.match(prodReads, /revision_count,last_edited_at,last_edit_reason/);
  assert.match(prodOrders, /getProductionOrderEditContext/);
  assert.match(prodOrders, /getProductionOrderRevisions/);
  assert.match(prodOrders, /updateProductionOrder/);

  assert.match(confirmDialog, /"production_order"/);
  assert.match(revisionsDrawer, /"production_order"/);
  assert.match(revisionsDrawer, /getProductionOrderRevisions/);

  assert.match(prodRoute, /validateSearch/);
  assert.match(prodRoute, /editOrderId=\{editId\}/);

  assert.match(manufacturePage, /editOrderId/);
  assert.match(manufacturePage, /getProductionOrderEditContext/);
  assert.match(manufacturePage, /updateProductionOrder/);
  assert.match(manufacturePage, /InvoiceEditConfirmDialog/);
  assert.match(manufacturePage, /InvoiceRevisionsDrawer/);

  assert.match(historyPage, /canEditOrders/);
  assert.match(historyPage, /InvoiceRevisionsDrawer/);
  assert.match(historyPage, /search: \{ editId: order\.id \}/);

  assert.match(costDrawer, /onEdit/);
  assert.match(costDrawer, /onViewRevisions/);
});
