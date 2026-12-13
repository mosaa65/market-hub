import { Controller, Get, Post, Body, UseGuards, HttpCode, HttpStatus } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { CatalogService } from "../services/catalog.service";
import {
  SetDocumentNumberingDto,
  SetDocumentNumberingResponseDto,
} from "../dto/set-document-numbering.dto";
import { SetMillingModeDto, SetMillingModeResponseDto } from "../dto/set-milling-mode.dto";

@ApiTags("Catalog")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("catalog")
export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}

  @Post("document-numbering")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تحديث قواعد وترقيم المستندات (المالك والمدير فقط)" })
  @ApiResponse({
    status: 200,
    description: "تم تحديث ترقيم المستندات بنجاح",
    type: SetDocumentNumberingResponseDto,
  })
  async setDocumentNumbering(
    @CurrentUser() session: ServerSession,
    @Body() dto: SetDocumentNumberingDto,
  ): Promise<SetDocumentNumberingResponseDto> {
    const numbering = await this.catalogService.setDocumentNumbering(session, dto);
    return { ok: true, numbering };
  }

  @Post("milling-mode")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تغيير نمط نشاط المنشأة وإدارة المطحنة (السوبر أدمن فقط)" })
  @ApiResponse({
    status: 200,
    description: "تم تحديث نمط المنشأة بنجاح",
    type: SetMillingModeResponseDto,
  })
  async setMillingMode(
    @CurrentUser() session: ServerSession,
    @Body() dto: SetMillingModeDto,
  ): Promise<SetMillingModeResponseDto> {
    const mode = await this.catalogService.setMillingMode(session, dto.mode);
    return { ok: true, mode };
  }

  @Get("products")
  @ApiOperation({ summary: "جلب قائمة الأصناف والمنتجات النشطة للبيع والشراء" })
  @ApiResponse({ status: 200, description: "تم جلب الأصناف بنجاح" })
  async getProducts() {
    const products = await this.catalogService.getProducts();
    return { ok: true, products };
  }

  @Get("customers")
  @ApiOperation({ summary: "جلب قائمة العملاء النشطين وأرصدتهم وحدود الائتمان" })
  @ApiResponse({ status: 200, description: "تم جلب العملاء بنجاح" })
  async getCustomers() {
    const customers = await this.catalogService.getCustomers();
    return { ok: true, customers };
  }

  @Get("suppliers")
  @ApiOperation({ summary: "جلب قائمة الموردين النشطين وأرصدتهم القائمة" })
  @ApiResponse({ status: 200, description: "تم جلب الموردين بنجاح" })
  async getSuppliers() {
    const suppliers = await this.catalogService.getSuppliers();
    return { ok: true, suppliers };
  }

  @Get("warehouses")
  @ApiOperation({ summary: "جلب قائمة المستودعات النشطة والمستودع الافتراضي" })
  @ApiResponse({ status: 200, description: "تم جلب المستودعات بنجاح" })
  async getWarehouses() {
    const warehouses = await this.catalogService.getWarehouses();
    return { ok: true, warehouses };
  }
}
