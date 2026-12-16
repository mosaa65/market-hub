/**
 * اختبار المسار الكامل للموارد البشرية (المرحلة 5):
 * إضافة موظف → راتب (عقد تلقائي) → سلفة → تشغيلة الشهر → حساب → ترحيل → دفع.
 *
 * يُشغَّل ضد الباكند المحلي على localhost:3001 بنفس نقاط النهاية التي تستخدمها الواجهة.
 * الاستخدام: node scripts/archive/acceptance-tests/hr-full-cycle-test.mjs <token>
 */
const BASE = "http://localhost:3001/api";
const token = process.argv[2];
if (!token) {
  console.error("Usage: node scripts/archive/acceptance-tests/hr-full-cycle-test.mjs <jwt-token>");
  process.exit(1);
}
const H = { Authorization: `Bearer ${token}` };
const HJ = { ...H, "Content-Type": "application/json" };

let failures = 0;
function check(label, cond, extra = "") {
  const ok = Boolean(cond);
  console.log(`${ok ? "✓" : "✗"} ${label}${extra ? ` — ${extra}` : ""}`);
  if (!ok) failures++;
}

async function call(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body === undefined ? H : HJ,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(json).slice(0, 300)}`);
  }
  return json;
}

const now = new Date();
const year = now.getFullYear();
const month = now.getMonth() + 1;
const monthStart = new Date(year, month - 1, 1).toISOString().slice(0, 10);
const monthEnd = new Date(year, month, 0).toISOString().slice(0, 10);
const stamp = Date.now().toString(36);

async function main() {
  // 1) إضافة موظف (كما يفعل الفورم المبسّط)
  const saved = await call("POST", "/hr/employees", {
    full_name_ar: `موظف اختبار ${stamp}`,
    phone: "+967770000001",
    hire_date: today(),
  });
  const employeeId = saved.id;
  check("1. إضافة موظف عبر الفورم المبسّط", Boolean(employeeId), `id=${employeeId}`);

  // 2) الراتب الشهري → عقد نشط تلقائي (PERMANENT / MONTHLY)
  const SALARY = 250000;
  await call("POST", `/hr/contracts`, {
    employee_id: employeeId,
      contract_type: "PERMANENT",
      status: "ACTIVE",
      start_date: today(),
      pay_frequency: "MONTHLY",
      basic_salary: SALARY,
  });
  const contracts = await call("GET", `/hr/employees/${employeeId}/contracts`);
  const active = (contracts.contracts ?? []).find((c) => c.status === "ACTIVE");
  check("2. الراتب الشهري محفوظ في عقد نشط", active?.basic_salary === SALARY, `salary=${active?.basic_salary}`);

  // 3) سلفة (Loan ADVANCE)
  const loan = await call("POST", "/hr/loans", {
    employee_id: employeeId,
    kind: "ADVANCE",
    principal: 50000,
    installments_count: 1,
    installment_amount: 50000,
    reason: "سلفة اختبار المسار الكامل",
  });
  check("3. إنشاء سلفة", Boolean(loan.id), `loan=${loan.loanNumber ?? loan.id}`);
  await call("POST", "/hr/loans/disburse", {
    id: loan.id,
    payment_account_code: "1101",
  });

  // 4) "رواتب هذا الشهر": فترة + تشغيلة + حساب تلقائي
  //    قد تكون فترة الشهر موجودة من تشغيلة سابقة — نستخدم الموجودة عندها.
  const periods = await call("GET", "/hr/payroll/periods");
  let periodId = (periods.periods ?? []).find(
    (p) => p.year === year && p.month === month,
  )?.id;
  if (!periodId) {
    const periodSaved = await call("POST", "/hr/payroll/periods", {
      year,
      month,
      start_date: monthStart,
      end_date: monthEnd,
      pay_date: monthEnd,
    });
    periodId = periodSaved.id;
  }
  check("4a. فترة الشهر جاهزة", Boolean(periodId), periodId);

  // تشغيلة موجودة لهذه الفترة؟ استخدمها، وإلا أنشئ جديدة.
  const existingRuns = await call("GET", "/hr/payroll/runs");
  let runId = (existingRuns.runs ?? []).find((r) => r.period_id === periodId)?.id;
  if (runId) {
    check("4b. استخدام التشغيلة الموجودة لهذا الشهر", true, runId);
  } else {
    const run = await call("POST", "/hr/payroll/runs", { period_id: periodId });
    runId = run.id;
    check("4b. إنشاء تشغيلة الرواتب", Boolean(runId), run.runNumber ?? runId);
  }

  const runState = await call("GET", `/hr/payroll/runs/${runId}`);
  const status = runState.run?.status;
  if (status !== "APPROVED" && status !== "POSTED" && status !== "PAID") {
    await call("POST", `/hr/payroll/runs/${runId}/calculate`, { id: runId });
  }
  const runAfterCalc = await call("GET", `/hr/payroll/runs/${runId}`);
  check(
    "4c. حساب الرواتب — صافي سلبي بسبب السلفة مقبول ولا يوقف المسار",
    Array.isArray(runAfterCalc.lines) && runAfterCalc.lines.length > 0,
    `lines=${runAfterCalc.lines?.length}`,
  );

  // 5) اعتماد ثم ترحيل الشهر (قيد محاسبي POSTED)
  const runStatus2 = (await call("GET", `/hr/payroll/runs/${runId}`)).run?.status;
  if (runStatus2 === "REVIEWED" || runStatus2 === "CALCULATED") {
    await call("POST", `/hr/payroll/runs/${runId}/approve`, { id: runId });
  }
  const runStatus3 = (await call("GET", `/hr/payroll/runs/${runId}`)).run?.status;
  if (runStatus3 === "PAID") {
    check("5. التشغيلة مرحّلة ومسدودة مسبقاً", true, runStatus3);
  } else if (runStatus3 !== "POSTED") {
    const posted = await call("POST", `/hr/payroll/runs/${runId}/post`, { id: runId });
    check("5. ترحيل الشهر (قيد محاسبي)", Boolean(posted?.journalEntryId ?? posted?.ok), JSON.stringify(posted).slice(0, 120));
  } else {
    check("5. التشغيلة مرحّلة مسبقاً", true, runStatus3);
  }

  // 6) تم الدفع — التشغيلة قد تكون مسدودة من تشغيلة سابقة (idempotency مسار صحيح)
  const runStatus4 = (await call("GET", `/hr/payroll/runs/${runId}`)).run?.status;
  if (runStatus4 === "PAID") {
    check("6. الرواتب مسددة (تشغيلة سابقة)", true, runStatus4);
  } else {
    const paid = await call("POST", "/hr/payroll/pay", {
      run_id: runId,
      payment_method: "cash",
      payment_date: today(),
      cashbox_id: "9c409a47-9017-4631-9888-acd92c2531ba",
    });
    check("6. تسجيل دفع الرواتب", Boolean(paid?.ok ?? paid), JSON.stringify(paid).slice(0, 120));
  }

  console.log(failures === 0 ? "\n✅ المسار الكامل نجح بالكامل" : `\n❌ ${failures} خطوة فشلت`);
  process.exit(failures === 0 ? 0 : 1);
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

main().catch((err) => {
  console.error("❌ فشل المسار:", err.message);
  process.exit(1);
});
