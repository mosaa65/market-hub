/** تفقيط المبالغ بالريال اليمني — مُستخدم في مسيرات الرواتب والمطبوعات. */
export function tafqit(n: number): string {
  const ones = [
    "",
    "واحد",
    "اثنان",
    "ثلاثة",
    "أربعة",
    "خمسة",
    "ستة",
    "سبعة",
    "ثمانية",
    "تسعة",
    "عشرة",
  ];
  const tens = [
    "",
    "عشرة",
    "عشرون",
    "ثلاثون",
    "أربعون",
    "خمسون",
    "ستون",
    "سبعون",
    "ثمانون",
    "تسعون",
  ];
  const hundreds = [
    "",
    "مائة",
    "مائتان",
    "ثلاثمائة",
    "أربعمائة",
    "خمسمائة",
    "ستمائة",
    "سبعمائة",
    "ثمانمائة",
    "تسعمائة",
  ];

  const num = Math.floor(Math.abs(n));
  if (num === 0) return "صفر ريال يمني لا غير";

  function convertGroup(val: number): string {
    const h = Math.floor(val / 100);
    const rem = val % 100;
    const t = Math.floor(rem / 10);
    const o = rem % 10;

    const parts: string[] = [];
    if (h > 0) parts.push(hundreds[h]);

    if (rem > 10 && rem < 20) {
      const teens = [
        "",
        "أحد عشر",
        "اثنا عشر",
        "ثلاثة عشر",
        "أربعة عشر",
        "خمسة عشر",
        "ستة عشر",
        "سبعة عشر",
        "ثمانية عشر",
        "تسعة عشر",
      ];
      parts.push(teens[rem - 10]);
    } else {
      if (o > 0) parts.push(ones[o]);
      if (t > 0) parts.push(tens[t]);
    }
    return parts.join(" و");
  }

  const millions = Math.floor(num / 1000000);
  const thousands = Math.floor((num % 1000000) / 1000);
  const remainder = num % 1000;

  const resultParts: string[] = [];
  if (millions > 0) {
    resultParts.push(`${convertGroup(millions)} مليون`);
  }
  if (thousands > 0) {
    resultParts.push(`${convertGroup(thousands)} ألف`);
  }
  if (remainder > 0) {
    resultParts.push(convertGroup(remainder));
  }

  return `فقط ${resultParts.join(" و")} ريال يمني لا غير`;
}
