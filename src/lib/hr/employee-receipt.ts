import { openPrintWindow } from "@/lib/print/print-window";

/**
 * إيصال سحب من الراتب — صفحة طباعة صغيرة (A5/Half) منسّقة بنفس هوية النظام.
 * لا يحسب شيئًا؛ يعرض بيانات القيد الذي تم ترحيله فعلاً.
 */

interface ReceiptCompany {
  name?: string | null;
  address?: string | null;
  phone?: string | null;
}

export interface EmployeeReceiptOptions {
  company: ReceiptCompany | null;
  currencySymbol: string;
  employeeName: string;
  employeeCode: string | null;
  amount: number;
  monthly: number;
  months: number;
  accountLabel: string;
  reference: string | null;
  entryNumber: string | null;
  date: string;
  reason: string | null;
  periodLabel: string | null;
}

function esc(v: unknown): string {
  return String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );
}

function money(v: number, symbol: string): string {
  const n = new Intl.NumberFormat("ar", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(v) ? v : 0);
  return `${n} <span class="cur">${esc(symbol)}</span>`;
}

export function printEmployeeReceipt(o: EmployeeReceiptOptions): void {
  const html = `<!doctype html><html dir="rtl" lang="ar">
<head><meta charset="utf-8">
<title>إيصال سحب من الراتب — ${esc(o.employeeName)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet">
<style>
  @page { size: A5; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: "Cairo","Segoe UI",sans-serif; color:#111827; margin:0; background:#fff; }
  .doc { border: 1.5px solid #111827; border-radius: 10px; overflow: hidden; }
  .head { display:flex; justify-content:space-between; align-items:flex-start;
          background:#111827; color:#fff; padding: 10px 14px; }
  .brand { font-size:15px; font-weight:800; }
  .muted { color:#9ca3af; font-size:10px; }
  .head .muted { color:#d1d5db; }
  .title { text-align:end; }
  .title .t { font-size:16px; font-weight:800; }
  .meta { padding: 4px 14px; }
  table { width:100%; border-collapse:collapse; font-size:11.5px; }
  .meta td { padding:5px 0; border-bottom:1px dashed #e5e7eb; }
  .meta td.k { color:#6b7280; width:45%; }
  .meta td.v { font-weight:700; text-align:end; }
  .amount { margin: 8px 14px; padding: 10px 12px; background:#f3f4f6; border-radius:8px;
            display:flex; justify-content:space-between; align-items:center; }
  .amount .lab { font-size:11px; color:#6b7280; }
  .amount .val { font-size:20px; font-weight:800; }
  .note { padding: 0 14px 8px; font-size:10.5px; color:#4b5563; }
  .sign { display:flex; justify-content:space-between; gap:16px; padding: 14px; }
  .sign div { flex:1; border-top:1px dashed #9ca3af; padding-top:6px; text-align:center;
              font-size:10px; color:#6b7280; }
  .cur { font-size:9px; opacity:.6; }
  .foot { text-align:center; font-size:9px; color:#9ca3af; padding-bottom:8px; }
</style>
</head><body>
<div class="doc">
  <div class="head">
    <div>
      <div class="brand">${esc(o.company?.name ?? "الشركة")}</div>
      <div class="muted">${esc(o.company?.address ?? "")}${o.company?.phone ? ` · ${esc(o.company.phone)}` : ""}</div>
    </div>
    <div class="title">
      <div class="t">إيصال سحب من الراتب</div>
      <div class="muted">${esc(o.date)}</div>
    </div>
  </div>

  <div class="meta">
    <table>
      <tr><td class="k">الموظف</td><td class="v">${esc(o.employeeName)}</td></tr>
      <tr><td class="k">الرقم الوظيفي</td><td class="v">${esc(o.employeeCode ?? "—")}</td></tr>
      <tr><td class="k">طريقة الصرف</td><td class="v">${esc(o.accountLabel)}</td></tr>
      <tr><td class="k">مرجع السلفة</td><td class="v">${esc(o.reference ?? "—")}</td></tr>
      <tr><td class="k">رقم القيد</td><td class="v">${esc(o.entryNumber ?? "—")}</td></tr>
      <tr><td class="k">تبدأ استقطاعاتها من</td><td class="v">${esc(o.periodLabel ?? "أول تشغيلة قادمة")}</td></tr>
      <tr><td class="k">عدد الأشهر</td><td class="v">${esc(o.months)}</td></tr>
      <tr><td class="k">الاستقطاع الشهري</td><td class="v">${money(o.monthly, o.currencySymbol)}</td></tr>
    </table>
  </div>

  <div class="amount">
    <span class="lab">المبلغ المصروف</span>
    <span class="val">${money(o.amount, o.currencySymbol)}</span>
  </div>

  ${o.reason ? `<div class="note">البيان: ${esc(o.reason)}</div>` : ""}
  <div class="note">يُستقطع هذا المبلغ من رواتب الأشهر المذكورة أعلاه. هذا الإيصال صادر آليًا بعد ترحيل القيد.</div>

  <div class="sign">
    <div>توقيع المستلم</div>
    <div>المحاسب</div>
    <div>المدير</div>
  </div>
  <div class="foot">Vortex ERP — إيصال سحب من الراتب</div>
</div>
</body></html>`;

  openPrintWindow(html, { title: `إيصال سحب — ${o.employeeName}` });
}
