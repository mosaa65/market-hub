import assert from "node:assert/strict";
import {
  evaluateExpression,
  formatResult,
  CalcError,
  normalizeExpression,
  previewExpression,
} from "../engine";

const ev = (s: string) => evaluateExpression(s).toFixed();
let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`✓ ${name}`);
}

check("دقة عشرية", () => assert.equal(ev("0.1+0.2"), "0.3"));
check("أولوية العمليات", () => assert.equal(ev("2+3×4"), "14"));
check("أقواس", () => assert.equal(ev("(2+3)×4"), "20"));
check("قوس غير مغلق", () => assert.equal(ev("(2+3"), "5"));
check("سالب أحادي", () => assert.equal(ev("-5+2"), "-3"));
check("إضافة نسبة", () => assert.equal(ev("200+10%"), "220"));
check("خصم نسبة", () => assert.equal(ev("200-10%"), "180"));
check("ضرب بنسبة", () => assert.equal(ev("200×15%"), "30"));
check("نسبة منفردة", () => assert.equal(ev("50%"), "0.5"));
check("عامل معلّق", () => assert.equal(ev("12+"), "12"));
check("أرقام عربية", () => assert.equal(ev("١٢٫٥×٢"), "25"));
check("رموز لوحة المفاتيح", () => assert.equal(normalizeExpression("3*4/2"), "3×4÷2"));
check("قسمة", () => assert.equal(ev("10÷4"), "2.5"));
check("قسمة على صفر", () => assert.throws(() => evaluateExpression("5÷0"), CalcError));
check("صيغة خاطئة", () => assert.equal(previewExpression("5××2"), null));
check("تنسيق الآلاف", () =>
  assert.equal(formatResult(evaluateExpression("1234567.5")), "1,234,567.5"),
);
check("تنسيق السالب", () => assert.equal(formatResult(evaluateExpression("-1000")), "-1,000"));
check("فاصلة الآلاف في الإدخال", () => assert.equal(ev("1,000+1"), "1001"));
console.log(`\n${passed} checks passed`);
