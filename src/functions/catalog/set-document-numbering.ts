/** Transport (NestJS) — تحديث ترقيم المستندات عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const setDocumentNumberingFn = async (args: { data: any }) => {
  const res = await nestApi.catalog.setDocumentNumbering(args.data);
  return { ok: true as const, numbering: res.numbering };
};
