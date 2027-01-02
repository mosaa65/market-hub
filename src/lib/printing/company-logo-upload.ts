import { supabase } from "@/integrations/supabase/client";

/** أنواع الصور المقبولة لشعار المنشأة. */
export const ACCEPTED_LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const MAX_LOGO_BYTES = 3 * 1024 * 1024;

/** نسخة مضغوطة مضمّنة (Data URL) — بديل عند تعذر التخزين السحابي. */
export function fileToCompactLogoDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read image file"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file"));
      img.onload = () => {
        const maxDim = 360;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round((img.width || 1) * scale));
        const height = Math.max(1, Math.round((img.height || 1) * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const mime = file.type === "image/png" ? "image/png" : "image/webp";
        resolve(canvas.toDataURL(mime, 0.9));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export type LogoUploadResult = { ok: true; url: string } | { ok: false; reason: "type" | "size" };

/**
 * يرفع شعار المنشأة إلى مخزن `company-logos` (نفس مسار إعدادات المنشأة)،
 * ويعود إلى نسخة مضمّنة مضغوطة إن تعذّر المخزن. لا يحفظ في الإعدادات —
 * المستدعي يضع الرابط في النموذج ويحفظه شريط الحفظ الموحّد.
 */
export async function uploadCompanyLogo(file: File): Promise<LogoUploadResult> {
  if (!ACCEPTED_LOGO_TYPES.includes(file.type)) return { ok: false, reason: "type" };
  if (file.size > MAX_LOGO_BYTES) return { ok: false, reason: "size" };
  const extension = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const path = `company/logo-${Date.now()}.${extension}`;
  const { error } = await supabase.storage.from("company-logos").upload(path, file, {
    contentType: file.type,
    cacheControl: "31536000",
    upsert: false,
  });
  if (!error) {
    const { data } = supabase.storage.from("company-logos").getPublicUrl(path);
    return { ok: true, url: data.publicUrl };
  }
  return { ok: true, url: await fileToCompactLogoDataUrl(file) };
}
