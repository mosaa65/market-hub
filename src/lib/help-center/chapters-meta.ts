import type { HelpChapter, RoleOnboardingPath } from "./types";

export const HELP_CHAPTERS: HelpChapter[] = [
  {
    id: "getting-started",
    order: 1,
    title: "البداية السريعة والتعرّف على النظام",
    subtitle: "اليوم الأول في Vortex ERP",
    description:
      "تعرّف على فلسفة النظام، تسجيل الدخول، أوضاع القائمة الجانبية الأربعة، البحث الشامل Omnisearch، وجرس الاستحقاقات.",
    accentTone: "sapphire",
    rolesFocus: ["owner", "manager", "accountant", "cashier", "warehouse"],
    journeyStage: "التهيئة والانطلاق",
  },
  {
    id: "company-setup",
    order: 2,
    title: "تأسيس المنشأة وإعدادها لأول مرة",
    subtitle: "قائمة التحقق التأسيسية",
    description:
      "إعداد بيانات المنشأة والضريبة والعملة (ر.ي)، الفروع والمستودعات، طرق الدفع والأوعية، الترقيم الموحد، قوالب الطباعة، وواتساب.",
    accentTone: "teal",
    rolesFocus: ["owner", "manager"],
    journeyStage: "الإعداد الأولي",
  },
  {
    id: "catalog-opening",
    order: 3,
    title: "الكتالوج والأصناف والأرصدة الافتتاحية",
    subtitle: "بناء قاعدة البيانات الأساسية",
    description:
      "تخصيص أبعاد النشاط، التصنيفات والوحدات، تعريف بطاقات الأصناف المخزنية والخدمية، وإدخال الأرصدة الافتتاحية المتوازنة.",
    accentTone: "cyan",
    rolesFocus: ["owner", "manager", "accountant", "warehouse"],
    journeyStage: "بناء البيانات الأساسية",
  },
  {
    id: "sales-pos",
    order: 4,
    title: "المبيعات ونقطة البيع (POS) والعملاء",
    subtitle: "من أول فاتورة حتى التحصيل والمرتجع",
    description:
      "دليل الكاشير السريع، فواتير البيع الرسمية للآجل والخصومات، حدود الائتمان، جدولة الديون وسندات القبض، المرتجعات، ونقاط الولاء.",
    accentTone: "emerald",
    rolesFocus: ["owner", "manager", "accountant", "cashier"],
    journeyStage: "الإيرادات والعملاء",
  },
  {
    id: "procurement",
    order: 5,
    title: "المشتريات والتوريد والموردون",
    subtitle: "من المورد حتى سداد الالتزامات",
    description:
      "المقارنة بين الشراء السريع وفاتورة الشراء الرسمية، تحميل تكاليف الشحن والتخليص، دفتر أستاذ المورد، سندات الصرف، والمرتجعات.",
    accentTone: "amber",
    rolesFocus: ["owner", "manager", "accountant", "warehouse"],
    journeyStage: "التوريد والمشتريات",
  },
  {
    id: "inventory",
    order: 6,
    title: "إدارة المخزون والرقابة والباركود",
    subtitle: "ضبط الكميات والصلاحية والباركود",
    description:
      "متابعة أرصدة المخزون، قراءة سجل حركة الأصناف، التسوية الجردية، التحويل بين المستودعات، تتبع الدفعات FEFO/FIFO، وطباعة الملصقات.",
    accentTone: "cyan",
    rolesFocus: ["owner", "manager", "accountant", "warehouse"],
    journeyStage: "الرقابة المخزنية",
  },
  {
    id: "treasury-expenses",
    order: 7,
    title: "الخزينة والمصروفات وتدفقات النقد",
    subtitle: "الصناديق والبنوك والإنفاق التشغيلي",
    description:
      "إدارة الصناديق والحسابات البنكية والمحافظ، التحويل المالي TRF، كشوف الحساب التراكمية، وتهيئة واعتماد المصروفات ومراكز التكلفة.",
    accentTone: "violet",
    rolesFocus: ["owner", "manager", "accountant", "cashier"],
    journeyStage: "النقدية والمصروفات",
  },
  {
    id: "production",
    order: 8,
    title: "التصنيع والإنتاج الذاتي",
    subtitle: "تحويل الخامات إلى منتجات الشركة",
    description:
      "تنفيذ تشغيلات الإنتاج، صرف الخامات والتغليف، تحميل تكاليف التحويل المباشرة والمصروفات، احتساب الفاقد الطبيعي وغير الطبيعي، ومراجعة النسخ.",
    accentTone: "amber",
    rolesFocus: ["owner", "manager", "accountant", "warehouse"],
    journeyStage: "العمليات الإنتاجية",
  },
  {
    id: "milling",
    order: 9,
    title: "إدارة المطحنة وأمانات العملاء",
    subtitle: "دورة الأمانات الثلاثية الخاصة بالمطاحن",
    description:
      "الاستلام وفاتورة أجر الطحن، عمليات الطحن واستهلاك الديزل والعمالة الإلزاميين، تسليم النواتج ومنع السالب، أرصدة الأمانات، وتقرير الأداء.",
    accentTone: "orange",
    rolesFocus: ["owner", "manager", "accountant", "cashier", "warehouse"],
    journeyStage: "نشاط أمانات المطحنة",
  },
  {
    id: "hr",
    order: 10,
    title: "الموارد البشرية والرواتب",
    subtitle: "الوضع الأساسي المبسط والوضع المتقدم",
    description:
      "المقارنة بين الوضع الأساسي والمتقدم، ملفات الموظفين والعقود، صرف الرواتب والسلف، الأقسام والورديات، الحضور CSV، الإجازات، وربط الحسابات.",
    accentTone: "indigo",
    rolesFocus: ["owner", "manager", "accountant", "warehouse"],
    journeyStage: "شؤون الموظفين والرواتب",
  },
  {
    id: "accounting",
    order: 11,
    title: "المحاسبة العامة والضرائب والإقفال",
    subtitle: "القيود التلقائية والقوائم المالية",
    description:
      "دليل الحسابات واليومية للقراءة فقط كسياسة رقابية، الأستاذ وفحص التطابق، القوائم المالية، الأصول الثابتة، الإقرار الضريبي، وإقفال السنة.",
    accentTone: "violet",
    rolesFocus: ["owner", "manager", "accountant"],
    journeyStage: "الإقفال والرقابة المالية",
  },
  {
    id: "reports-analytics",
    order: 12,
    title: "التقارير التحليلية والرقابة",
    subtitle: "ذكاء الأعمال وسجل التدقيق",
    description:
      "لوحة التحكم ومؤشرات RFM، استخدام محرك التقارير المركزي في المجالات الستة (15 تقريرًا) مع التصدير، وسجل التدقيق والعمليات الحساسة.",
    accentTone: "sapphire",
    rolesFocus: ["owner", "manager", "accountant", "cashier", "warehouse"],
    journeyStage: "التحليل والقرارات",
  },
  {
    id: "admin-troubleshooting",
    order: 13,
    title: "إدارة المنشأة والصلاحيات والحلول السريعة",
    subtitle: "الفريق، الاشتراكات، وحل الأخطاء",
    description:
      "إدارة المستخدمين ومصفوفة الأدوار الخمسة، خطط الاشتراك وحدود الباقات، النسخ الاحتياطي والاستعادة، والمرجع الشامل لحل الأخطاء الشائعة.",
    accentTone: "rose",
    rolesFocus: ["owner", "manager"],
    journeyStage: "الإدارة والحوكمة",
  },
];

export const ROLE_ONBOARDING_PATHS: RoleOnboardingPath[] = [
  {
    role: "owner",
    title: "مسار صاحب العمل والمدير العام",
    subtitle: "التأسيس الشامل والرقابة المالية",
    summary:
      "خطوات تأسيس المنشأة لأول مرة، ضبط الصلاحيات، تفعيل النشاط والمستودعات، وقراءة تقارير الأرباح وفحص التطابق.",
    recommendedSlugs: [
      "what-is-vortex-erp",
      "company-profile-and-tax",
      "branches-and-warehouses",
      "opening-balances",
      "dashboard-and-analytics-rfm",
      "users-roles-and-plans",
    ],
  },
  {
    role: "cashier",
    title: "مسار الكاشير وموظف نقطة البيع",
    subtitle: "البيع السريع، التحصيل، والمرتجع",
    summary:
      "كل ما يحتاجه الكاشير لإتقان البيع في نقطة البيع POS بالباركود والدفع المقسّم وطباعة الإيصال ومعالجة مرتجع الزبون.",
    recommendedSlugs: [
      "login-and-interface",
      "omnisearch-and-shortcuts",
      "pos-vs-sales-invoice",
      "pos-cashier-journey",
      "sales-returns",
      "loyalty-program",
    ],
  },
  {
    role: "accountant",
    title: "مسار المحاسب والمراقب المالي",
    subtitle: "الذمم، القيود التلقائية، الضرائب، والإقفال",
    summary:
      "فهم الترحيل الآلي، مراجعة الذمم وسندات القبض والصرف، مطابقة ميزان المراجعة، الإقرارات الضريبية، وإقفال السنة المالية.",
    recommendedSlugs: [
      "opening-balances",
      "debts-and-receipt-vouchers",
      "expenses-workflow-approvals",
      "how-auto-accounting-works",
      "ledger-trial-balance-reconciliation",
      "tax-declarations",
      "fiscal-periods-and-year-close",
    ],
  },
  {
    role: "warehouse",
    title: "مسار أمين المستودع والإنتاج",
    subtitle: "التوريد، الجرد، التحويلات، والتشغيلات",
    summary:
      "استلام المشتريات، ضبط الدفعات وتواريخ الصلاحية، المناقلات بين المخازن، الجرد الفعلي، وتنفيذ تشغيلات الإنتاج أو المطحنة.",
    recommendedSlugs: [
      "products-master",
      "purchases-and-landed-costs",
      "inventory-and-stock-movements",
      "stock-settlement-count",
      "stock-transfers",
      "batches-and-expiry",
      "production-order-execution",
    ],
  },
  {
    role: "manager",
    title: "مسار مشرف المطحنة والعمليات",
    subtitle: "دورة الأمانات الثلاثية والرقابة اليومية",
    summary:
      "إدارة دورة استلام حبوب العملاء، إصدار فواتير الأجر، تشغيل الطحن بالوقود والعمالة، تسليم النواتج، ومتابعة أرباح المطحنة.",
    recommendedSlugs: [
      "milling-overview-and-products",
      "milling-step1-intake",
      "milling-step2-process",
      "milling-step3-delivery",
      "milling-balances-and-statements",
      "milling-performance",
    ],
  },
];
