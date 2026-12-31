/**
 * خيارات فلاتر التقارير (العملاء، الموردون، المستودعات، الأصناف).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { searchTerm } from "./shared";

const filterOptionsSchema = z.object({
  source: z.enum([
    "customers",
    "suppliers",
    "warehouses",
    "products",
    "categories",
    "branches",
    "users",
  ]),
  search: z.string().trim().max(80).optional(),
});

/** خيارات الفلاتر المعروضة في الواجهة، من دالة خادم وبحد أقصى ثابت. */
export const searchReportFilterOptions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => filterOptionsSchema.parse(data))
  .handler(async ({ data, context }: any) => {
    const term = searchTerm(data.search);
    const supabase: any = (context as any).supabase;
    const config = {
      customers: { table: "customers", columns: "id,name", label: "name", searchColumns: ["name"] },
      suppliers: { table: "suppliers", columns: "id,name", label: "name", searchColumns: ["name"] },
      warehouses: {
        table: "warehouses",
        columns: "id,name",
        label: "name",
        searchColumns: ["name"],
      },
      products: {
        table: "products",
        columns: "id,name,name_ar,sku",
        label: "name_ar",
        searchColumns: ["name_ar", "name", "sku"],
      },
      categories: {
        table: "categories",
        columns: "id,name,name_ar",
        label: "name_ar",
        searchColumns: ["name_ar", "name"],
      },
      branches: {
        table: "branches",
        columns: "id,name",
        label: "name",
        searchColumns: ["name"],
      },
      users: {
        table: "profiles",
        columns: "id,full_name",
        label: "full_name",
        searchColumns: ["full_name"],
      },
    } as const;
    const source = (config as Record<string, any>)[data.source] ?? config.customers;
    let query = supabase
      .from(source.table)
      .select(source.columns)
      .order(source.label, { ascending: true })
      .limit(100);
    if (term) {
      query = query.or(
        source.searchColumns.map((column: string) => `${column}.ilike.%${term}%`).join(","),
      );
    }
    let options: any[] = [];
    try {
      const res = await query;
      if (!res.error && res.data) {
        options = res.data;
      }
    } catch {
      options = [];
    }
    return (options ?? []).map((option: any) => ({
      id: option.id,
      label: option.full_name || option.name_ar || option.name || option.sku || "—",
      secondaryLabel: option.sku || null,
    }));
  });
