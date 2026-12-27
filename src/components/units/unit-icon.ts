import { Boxes, Droplet, Layers, Package, Ruler, Scale } from "lucide-react";

/** أيقونة تقريبية من اسم الوحدة: كيس، قطمة/كرتون، كيلو، لتر... */
export function unitIcon(label: string) {
  const l = label.toLowerCase();
  if (/كيس|شوال|جوال|bag|sack/.test(l)) return Package;
  if (/قطم|كرتون|صندوق|علب|باك|درزن|box|carton|pack|dozen/.test(l)) return Boxes;
  if (/كيلو|كجم|كغ|جرام|غرام|طن|رطل|kg|gram|ton/.test(l)) return Scale;
  if (/لتر|ليتر|جالون|برميل|liter|litre|gallon/.test(l)) return Droplet;
  if (/متر|سم|ياردة|meter|metre|cm/.test(l)) return Ruler;
  return Layers;
}
