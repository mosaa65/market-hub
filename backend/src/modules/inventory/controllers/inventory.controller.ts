import { Controller, Post, Body, UseGuards, HttpCode, HttpStatus } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { InventoryService } from "../services/inventory.service";
import {
  SaveBatchDto,
  SaveBatchSettingsDto,
  DeleteBatchDto,
  DeleteProductGuardDto,
  SaveProductUomSettingsDto,
} from "../dto/inventory.dto";

@ApiTags("Inventory")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("inventory")
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Post("batch-settings")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حفظ وتحديث إعدادات الدفعات للمنشأة (المالك والمدير فقط)" })
  @ApiResponse({ status: 200, description: "تم حفظ الإعدادات بنجاح" })
  async saveBatchSettings(
    @CurrentUser() session: ServerSession,
    @Body() dto: SaveBatchSettingsDto,
  ) {
    const settings = await this.inventoryService.saveBatchSettings(session, dto);
    return { ok: true, settings };
  }

  @Post("batches")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء أو تحديث دفعة منتج مع مزامنة المخزون" })
  @ApiResponse({ status: 200, description: "تم حفظ الدفعة بنجاح" })
  async saveBatch(@CurrentUser() session: ServerSession, @Body() dto: SaveBatchDto) {
    const result = await this.inventoryService.saveBatch(session, dto);
    return { ok: true, ...result };
  }

  @Post("batches/delete")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حذف دفعة منتج وتعديل رصيد المخزون" })
  @ApiResponse({ status: 200, description: "تم حذف الدفعة بنجاح" })
  async deleteBatch(@CurrentUser() session: ServerSession, @Body() dto: DeleteBatchDto) {
    return this.inventoryService.deleteBatch(session, dto);
  }

  @Post("products/check-references")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "فحص مراجع وحركات المنتج قبل الحذف" })
  @ApiResponse({ status: 200, description: "تم فحص المراجع بنجاح" })
  async checkProductReferences(
    @CurrentUser() session: ServerSession,
    @Body() dto: DeleteProductGuardDto,
  ) {
    const counts = await this.inventoryService.checkProductReferences(session, dto);
    return { ok: true, counts };
  }

  @Post("batches/kpis")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "جلب مؤشرات الدفعات والصلاحية" })
  async getBatchKpis(@Body() body: { warningDays?: number }) {
    const kpis = await this.inventoryService.getBatchKpis(body.warningDays);
    return { ok: true, kpis };
  }

  @Post("batches/reconcile")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تسوية ومقارنة كميات الدفعات بالمخزون" })
  async reconcileBatches(@Body() body: { warehouseId?: string | null }) {
    const diffs = await this.inventoryService.reconcileBatches(body.warehouseId);
    return { ok: true, diffs };
  }

  @Post("custody/receive")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "استلام مادة مملوكة للعميل" })
  async receiveCustomerOwnedStock(
    @CurrentUser() session: ServerSession,
    @Body()
    body: {
      customerId: string;
      productId: string;
      warehouseId: string;
      quantity: number;
      unitCost?: number;
      note?: string | null;
    },
  ) {
    return this.inventoryService.receiveCustomerOwnedStock(session, body);
  }

  @Post("custody/release")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تسليم مادة مملوكة للعميل" })
  async releaseCustomerOwnedStock(
    @CurrentUser() session: ServerSession,
    @Body()
    body: {
      customerId: string;
      productId: string;
      warehouseId: string;
      quantity: number;
      note?: string | null;
    },
  ) {
    return this.inventoryService.releaseCustomerOwnedStock(session, body);
  }

  @Post("policy/save")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حفظ سياسة الصنف" })
  async saveItemPolicy(@CurrentUser() session: ServerSession, @Body() body: any) {
    return this.inventoryService.saveItemPolicy(session, body);
  }

  @Post("products/uom-settings")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حفظ وحدات الصنف وأسعاره وباركوداته" })
  async saveProductUomSettings(
    @CurrentUser() session: ServerSession,
    @Body() dto: SaveProductUomSettingsDto,
  ) {
    return this.inventoryService.saveProductUomSettings(session, dto);
  }

  @Post("policy/approve")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "اعتماد تغيير سياسة الصنف مع التدقيق" })
  async approveItemPolicyChange(@CurrentUser() session: ServerSession, @Body() body: any) {
    return this.inventoryService.approveItemPolicyChange(session, body);
  }
}
