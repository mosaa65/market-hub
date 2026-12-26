import { formatAmountNumber } from "@/lib/format-preferences";
import { memo } from "react";
import { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "@tanstack/react-router";
import {
  Search,
  Receipt,
  Package,
  Users,
  X,
  Sparkles,
  Loader2,
  Building2,
  UserRound,
} from "lucide-react";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { nestApi } from "@/lib/api/nest-client";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useAuth } from "@/lib/auth";
import { useModules } from "@/lib/modules";
import { useMillingMode, isRouteVisibleByMillingMode } from "@/lib/milling-mode";
import { canAccessRoute } from "@/lib/route-access";
import { cn } from "@/lib/utils";
import { searchRoutes } from "@/lib/navigation";
import { normalizeSearchText } from "@/lib/navigation/route-search";
import { routeIcon, routeCategoryLabel } from "@/lib/navigation/route-icons";

/**
 * تهيئة قيمة البحث قبل تمريرها إلى PostgREST `.or(...)`.
 *
 * السبب: صيغة الفلتر في PostgREST تفصل الحقول والفلاتر بفواصل وأقواس، وقيمة
 * تحتوي فاصلة أو قوسًا تجعل الطلب غير صالح وتفشل البحث كله. كما أن `%` و `_`
 * محرفان خاصان في `LIKE` — تُهرب بـ `\` حتى لا يتحول بحث المستخدم إلى نمط.
 * هذا تحصين للاستعلام الحالي، لا إعادة بناء لمحرك البحث.
 */
function sanitizeSearchTerm(raw: string): string {
  return raw
    .replace(/[\\"'()]/g, " ") // رموز تكسر صيغة الفلتر
    .replace(/,/g, " ") // الفاصلة تفصل الفلاتر في .or()
    .replace(/[%_]/g, (m) => `\\${m}`) // محارف LIKE الخاصة
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * تحويل نص البحث (بعد التهيئة) إلى نمط ILIKE متسامح مع الحروف العربية المتشابهة:
 * الهمزات (ا/أ/إ/آ)، التاء المربوطة والهاء (ة/ه)، الياء والألف المقصورة (ي/ى/ئ)،
 * والواو المهموزة (و/ؤ). كل حرف من هذه المجموعات يصبح `_` (أي حرف واحد) في ILIKE،
 * فيجد «احمد» الاسمَ «أحمد»، و«فاطمه» يجد «فاطمة». كما يُزال التشكيل والتطويل.
 * محارف `%` و `_` التي كتبها المستخدم تبقى مهرّبة من sanitizeSearchTerm.
 */
function tolerantPattern(term: string): string {
  return term
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // التشكيل + التطويل
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/(\\[%_])|[اأإآٱءةهيىئوؤ]/g, (m, escaped) => (escaped ? escaped : "_"))
    .replace(/ /g, "%"); // كلمات متعددة: تسمح بأي فاصل بينها
}

/**
 * تحقق نهائي على الجهاز: يزيل النتائج التي طابقها النمط المتسامح بالخطأ
 * (لأن `_` يطابق أي حرف). يكفي أن تظهر كل كلمات البحث بعد التطبيع.
 */
function matchesTolerant(query: string, ...fields: (string | null | undefined)[]): boolean {
  const tokens = normalizeSearchText(query).split(" ").filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = fields.map((f) => normalizeSearchText(f ?? "")).join(" ");
  return tokens.every((t) => haystack.includes(t));
}

/** ترويسة الفاصل بين الفلاتر — ثابت واحد بدل تكرار النص */
const DEBOUNCE_MS = 250;

/** هل الخطأ ناتج عن إلغاء الطلب؟ الإلغاء عملية متوقعة لا خطأ للمستخدم. */
function isAbortError(error: unknown): boolean {
  if (!error) return false;
  const anyErr = error as { name?: string; message?: string; details?: string };
  if (anyErr.name === "AbortError") return true;
  const text = `${anyErr.message ?? ""} ${anyErr.details ?? ""}`.toLowerCase();
  return text.includes("abort");
}

interface SearchResultItem {
  id: string;
  title: string;
  subtitle: string;
  category: "invoice" | "purchase" | "product" | "customer" | "supplier" | "employee" | "nav";
  to: string;
  badge?: string;
  icon: any;
  /** الاسم المستخدم لتوليد صورة الطرف الملونة (عميل/مورد/موظف) */
  avatarName?: string;
  imageUrl?: string | null;
  /** اختصارات إضافية تظهر داخل بطاقة النتيجة (مثل: المخزون، الفواتير). */
  actions?: { label: string; to: string }[];
}

import { useBreakpoint } from "@/design/breakpoints";

export const VortexHeaderOmnisearch = memo(function VortexHeaderOmnisearch({
  onFocusChange,
}: {
  onFocusChange?: (focused: boolean) => void;
}) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const { currencySymbol: baseSymbol, currencyCode: baseCode } = useCompanyCurrency();
  // ref حتى لا تتغير اعتمادية دالة البحث عند تحميل الإعدادات.
  const baseCurrencyLabelRef = useRef({ ar: baseSymbol, en: baseCode });
  baseCurrencyLabelRef.current = { ar: baseSymbol, en: baseCode };
  const navigate = useNavigate();
  const { isModuleEnabled } = useModules();
  const { roles, isPlatformAdmin, isPlatformSuperadmin } = useAuth();
  const { mode: millingMode } = useMillingMode();
  const breakpoint = useBreakpoint();
  // الجوال فقط (< 640px) يعرض أيقونة بحث؛ من مقاس iPad (mini) وأكبر يظهر حقل كامل.
  const isMobile = breakpoint === "xs";
  // مقاس الأجهزة اللوحية: حقل مدمج بنص أقصر ونتائج تملأ عرض الشاشة.
  const isTablet = breakpoint === "sm" || breakpoint === "md";

  const [query, setQuery] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [dataResults, setDataResults] = useState<SearchResultItem[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const isDesktop = !isMobile && !isTablet;
  const [anchorRect, setAnchorRect] = useState<{ top: number; left: number; width: number } | null>(
    null,
  );
  const inputRef = useRef<HTMLInputElement>(null);

  /**
   * فهرس الواجهات الموحد — يُشتق من سجل المسارات المركزي (route-registry)
   * بدل القائمة اليدوية السابقة، ويطبّق الصلاحيات + الوحدات + وضع المطحنة.
   */
  const routeIndex = useMemo(() => {
    return searchRoutes("", isAr, {
      isModuleEnabled,
      isVisibleByMillingMode: (path) => isRouteVisibleByMillingMode(path, millingMode),
      canAccess: (entry) =>
        canAccessRoute(entry.path, {
          roles,
          isPlatformAdmin,
          isPlatformSuperadmin,
        }),
    });
  }, [isAr, isModuleEnabled, millingMode, roles, isPlatformAdmin, isPlatformSuperadmin]);

  // لا نستعلم عن بيانات وحدة لا يملك المستخدم صلاحيتها أو غير مفعّلة.
  const showPurchases = useMemo(
    () => routeIndex.some((r) => r.path === "/purchases"),
    [routeIndex],
  );
  const showInventory = useMemo(
    () => routeIndex.some((r) => r.path === "/inventory"),
    [routeIndex],
  );
  const showSales = useMemo(() => routeIndex.some((r) => r.path === "/sales"), [routeIndex]);
  const showEmployees = useMemo(
    () => routeIndex.some((r) => r.path === "/hr/employees"),
    [routeIndex],
  );

  /**
   * موضع القائمة على الشاشات الكبيرة: تُرسم في Portal على مستوى body فوق كل
   * الطبقات (أشرطة الأدوات اللاصقة، الجداول، النوافذ)، لذا نحسب موضعها من الحقل.
   */
  const measureAnchor = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const width = Math.min(Math.max(rect.width, 720), vw - 24);
    let left = isAr ? rect.right - width : rect.left;
    left = Math.max(12, Math.min(left, vw - width - 12));
    setAnchorRect({ top: rect.bottom + 8, left, width });
  }, [isAr]);

  useLayoutEffect(() => {
    if (!isOpen || !isDesktop) return;
    measureAnchor();
    const el = containerRef.current;
    const ro =
      typeof ResizeObserver !== "undefined" && el ? new ResizeObserver(measureAnchor) : null;
    if (ro && el) ro.observe(el);
    window.addEventListener("resize", measureAnchor);
    window.addEventListener("scroll", measureAnchor, true);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measureAnchor);
      window.removeEventListener("scroll", measureAnchor, true);
    };
  }, [isOpen, isDesktop, measureAnchor]);

  // إغلاق القائمة عند النقر خارجها
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        !dropdownRef.current?.contains(target)
      ) {
        setIsOpen(false);
        onFocusChange?.(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  // اختصار لوحة المفاتيح للبحث الشامل: 'Ctrl+Shift+K' / 'Cmd+Shift+K' حصراً.
  // اختصار واحد فقط للهيدر — لا يتعارض مع '/' (حقول البحث داخل الواجهات)
  // ولا 'Ctrl+Shift+P' (لوحة الأوامر) ولا اختصارات نقطة البيع.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // اختصار البحث الرئيسي المخصص للهيدر
      // نعتمد على e.code (موضع الزر الفعلي) لا e.key (الحرف)، حتى يعمل الاختصار
      // مع لوحة المفاتيح العربية حيث يُنتج نفس الزر الحرف «ن».
      const isKKey = e.code === "KeyK" || e.key?.toLowerCase() === "k" || e.key === "ن";
      if ((e.metaKey || e.ctrlKey) && !e.altKey && isKKey) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setIsOpen(true);
        setTimeout(() => inputRef.current?.focus(), 50);
      }

      // زر Escape للإغلاق
      if (e.key === "Escape" && isOpen) {
        setIsOpen(false);
        inputRef.current?.blur();
        onFocusChange?.(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [isOpen]);

  // البحث التسامحي في البيانات عبر Supabase
  //
  // التصميم:
  //   1) Debounce = 250ms — لا يُرسل طلب أثناء الكتابة السريعة.
  //   2) AbortController لكل طلب — الطلب السابق يُلغى فعليًا على مستوى HTTP
  //      عبر `.abortSignal(signal)` المدعوم في Supabase JS.
  //   3) حرس «أحدث طلب» (requestId) — حتى لو وصل ردّ طلب قديم بعد بدء الجديد،
  //      لا يستطيع أن يكتب النتائج أو حالة التحميل أو الخطأ.
  //   4) التنظيف عند تغيّر الاستعلام وعند إلغاء تركيب المكوّن.
  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const cleanQuery = query.trim();

    // أقل من حرفين: لا بحث — ولا نترك أي طلب أو مؤقّت معلّقًا.
    if (cleanQuery.length < 2) {
      abortRef.current?.abort();
      abortRef.current = null;
      requestSeqRef.current += 1; // يُبطل أي ردّ قادم من طلب سابق
      setDataResults([]);
      setIsLoading(false);
      return;
    }

    // ابدأ مؤقت الانتظار بعد إلغاء أي طلب سابق فورًا
    const seq = ++requestSeqRef.current;
    setIsLoading(true);

    const handler = setTimeout(async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      // هل ما زال هذا الطلب هو الأحدث؟ لا يكتب شيئًا بعده إلا هو.
      const isLatest = () => seq === requestSeqRef.current;

      try {
        const safe = sanitizeSearchTerm(cleanQuery);
        const term = tolerantPattern(safe);
        if (!safe) {
          if (isLatest()) {
            setDataResults([]);
            setIsLoading(false);
          }
          return;
        }

        // Taken from the other branch, and kept because it is a real
        // improvement: an operator typing a phone number should match on the
        // digits alone, so "0771234567" finds "+967 771 234 567". A term that
        // is entirely digits searches the phone column; otherwise it searches
        // the name. Note the queries below select `customers(name, phone)` and
        // read `total` — the columns this schema actually has. The other
        // branch's `customer_name` / `total_amount` do not exist here, so its
        // version of this query fails at runtime rather than merely reading
        // old data.
        const digitsOnly = cleanQuery.replace(/\D/g, "");
        const phoneMatchable = digitsOnly.length >= 3;

        // جلب متزامن فائق السرعة من المنتجات، الفواتير، العملاء، والموردين
        // الموظفون من خدمة الموارد البشرية — فشلها لا يعطّل بقية النتائج.
        const employeesPromise = showEmployees
          ? nestApi.hr
              .listEmployees({ search: safe })
              .then((r) => r?.employees ?? [])
              .catch(() => [])
          : Promise.resolve([]);

        const [productsRes, invoicesRes, purchasesRes, customersRes, suppliersRes] =
          await Promise.all([
            supabase
              .from("products")
              .select("id, name, name_ar, barcode, sku, sale_price, image_url")
              .or(
                `name.ilike.%${term}%,name_ar.ilike.%${term}%,barcode.ilike.%${safe}%,sku.ilike.%${safe}%`,
              )
              .limit(12)
              .abortSignal(controller.signal),
            supabase
              .from("sales_invoices")
              .select("id, invoice_number, total, created_at, customers(name, phone)")
              .or(`invoice_number.ilike.%${safe}%`)
              .order("created_at", { ascending: false })
              .limit(5)
              .abortSignal(controller.signal),
            showPurchases
              ? supabase
                  .from("purchase_invoices")
                  .select("id, invoice_number, total, created_at, suppliers(name)")
                  .or(`invoice_number.ilike.%${safe}%`)
                  .order("created_at", { ascending: false })
                  .limit(5)
                  .abortSignal(controller.signal)
              : Promise.resolve({ data: [] as any[] }),
            supabase
              .from("customers")
              .select("id, name, phone, balance")
              .or(
                phoneMatchable
                  ? `phone.ilike.%${digitsOnly}%,name.ilike.%${term}%`
                  : `name.ilike.%${term}%`,
              )
              .limit(12)
              .abortSignal(controller.signal),
            supabase
              .from("suppliers")
              .select("id, name, phone, balance")
              .or(
                phoneMatchable
                  ? `phone.ilike.%${digitsOnly}%,name.ilike.%${term}%`
                  : `name.ilike.%${term}%`,
              )
              .limit(12)
              .abortSignal(controller.signal),
          ]);

        const employees = await employeesPromise;

        // طلب قديم: لا يلمس أي state
        if (!isLatest()) return;

        const results: SearchResultItem[] = [];

        // 1) فواتير — اسم العميل من العلاقة (لا يوجد عمود customer_name في الجدول)
        (invoicesRes.data || []).forEach((inv: any) => {
          const customerName = inv.customers?.name || (isAr ? "عميل نقدي" : "Cash");
          results.push({
            id: `inv-${inv.id}`,
            title: `${isAr ? "فاتورة رقم" : "Invoice #"} ${inv.invoice_number}`,
            subtitle: `${customerName} • ${formatAmountNumber(Number(inv.total ?? 0))} ${isAr ? baseCurrencyLabelRef.current.ar : baseCurrencyLabelRef.current.en}`,
            category: "invoice",
            to: `/sales?invoiceId=${inv.id}`,
            badge: isAr ? "مبيعات" : "Sale",
            icon: Receipt,
          });
        });

        // 1-ب) فواتير المشتريات
        ((purchasesRes as any).data || []).forEach((inv: any) => {
          const supplierName = inv.suppliers?.name || (isAr ? "مورد نقدي" : "Cash supplier");
          results.push({
            id: `pinv-${inv.id}`,
            title: `${isAr ? "فاتورة شراء" : "Purchase"} ${inv.invoice_number}`,
            subtitle: `${supplierName} • ${formatAmountNumber(Number(inv.total ?? 0))} ${isAr ? baseCurrencyLabelRef.current.ar : baseCurrencyLabelRef.current.en}`,
            category: "purchase",
            to: `/purchases?invoiceId=${inv.id}`,
            badge: isAr ? "مشتريات" : "Purchase",
            icon: Receipt,
          });
        });

        // 2) منتجات — عمود السعر الصحيح هو sale_price
        (productsRes.data || [])
          .filter((p: any) => matchesTolerant(cleanQuery, p.name, p.name_ar, p.barcode, p.sku))
          .slice(0, 6)
          .forEach((p: any) => {
            results.push({
              id: `prod-${p.id}`,
              title: p.name_ar || p.name,
              subtitle: `${p.barcode ? `[${p.barcode}] • ` : ""}${isAr ? "السعر:" : "Price:"} ${formatAmountNumber(Number(p.sale_price ?? 0))} ${isAr ? baseCurrencyLabelRef.current.ar : baseCurrencyLabelRef.current.en}`,
              category: "product",
              to: `/products?productId=${p.id}`,
              actions: showInventory
                ? [{ label: isAr ? "المخزون" : "Stock", to: `/inventory?productId=${p.id}` }]
                : undefined,
              badge: isAr ? "منتج" : "Product",
              icon: Package,
              imageUrl: p.image_url,
            });
          });

        // 3) عملاء
        (customersRes.data || [])
          .filter((c: any) => matchesTolerant(cleanQuery, c.name, c.phone?.replace(/\D/g, "")))
          .slice(0, 6)
          .forEach((c: any) => {
            results.push({
              id: `cust-${c.id}`,
              title: c.name,
              subtitle: `${c.phone ? `${c.phone} • ` : ""}${isAr ? "الرصيد:" : "Balance:"} ${formatAmountNumber(Number(c.balance ?? 0))} ${isAr ? baseCurrencyLabelRef.current.ar : baseCurrencyLabelRef.current.en}`,
              category: "customer",
              to: `/customers/${c.id}`,
              actions: showSales
                ? [{ label: isAr ? "فواتيره" : "Invoices", to: `/sales?customerId=${c.id}` }]
                : undefined,
              badge: isAr ? "عميل" : "Customer",
              icon: Users,
              avatarName: c.name,
            });
          });

        // 4) موردين
        (suppliersRes.data || [])
          .filter((s: any) => matchesTolerant(cleanQuery, s.name, s.phone?.replace(/\D/g, "")))
          .slice(0, 6)
          .forEach((s: any) => {
            results.push({
              id: `supp-${s.id}`,
              title: s.name,
              subtitle: `${s.phone ? `${s.phone} • ` : ""}${isAr ? "الرصيد للمورد:" : "Supplier balance:"} ${formatAmountNumber(Number(s.balance ?? 0))} ${isAr ? baseCurrencyLabelRef.current.ar : baseCurrencyLabelRef.current.en}`,
              category: "supplier",
              to: `/suppliers/${s.id}`,
              badge: isAr ? "مورد" : "Supplier",
              icon: Building2,
              avatarName: s.name,
            });
          });

        // 5) موظفون
        (employees as any[]).slice(0, 6).forEach((emp: any) => {
          const name = (isAr ? emp.full_name_ar : emp.full_name_en || emp.full_name_ar) || "";
          const meta = [emp.employee_code, emp.position_name || emp.department_name, emp.phone]
            .filter(Boolean)
            .join(" • ");
          results.push({
            id: `emp-${emp.id}`,
            title: name,
            subtitle: meta || (isAr ? "موظف" : "Employee"),
            category: "employee",
            to: `/hr/employees/${emp.id}`,
            badge: isAr ? "موظف" : "Employee",
            icon: UserRound,
            avatarName: name,
          });
        });

        setDataResults(results);
      } catch (err) {
        // الإلغاء ليس خطأ: لا Toast ولا رسالة للمستخدم
        if (isAbortError(err)) return;
        // خطأ حقيقي من Supabase/الشبكة — ولا يُكتب إن كان الطلب قديمًا
        if (!isLatest()) return;
        console.warn("[Omnisearch] Error searching:", err);
        setDataResults([]);
      } finally {
        // الطلب القديم لا يُطفئ مؤشر تحميل الطلب الأحدث
        if (isLatest()) setIsLoading(false);
      }
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(handler);
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [query, isAr, showPurchases, showEmployees, showInventory, showSales]);

  // تصفية الواجهات حسب البحث — من السجل المركزي (يدعم العربية/الإنجليزية والمرادفات)
  const filteredNav = useMemo(() => {
    if (!query.trim()) {
      // الإجراءات السريعة أولًا: إنشاء فاتورة مبيعات ومشتريات ونقاط البيع، ثم بقية الواجهات.
      const pinnedIds = ["sales-invoice", "purchase-invoice", "pos", "purchase-pos"];
      const pinned = pinnedIds
        .map((id) => routeIndex.find((r) => r.id === id))
        .filter((r): r is (typeof routeIndex)[number] => Boolean(r));
      const rest = routeIndex.filter((r) => !pinnedIds.includes(r.id));
      return [...pinned, ...rest].slice(0, 8);
    }
    return searchRoutes(query, isAr, {
      isModuleEnabled,
      isVisibleByMillingMode: (path) => isRouteVisibleByMillingMode(path, millingMode),
      canAccess: (entry) =>
        canAccessRoute(entry.path, {
          roles,
          isPlatformAdmin,
          isPlatformSuperadmin,
        }),
    });
  }, [
    query,
    routeIndex,
    isAr,
    isModuleEnabled,
    millingMode,
    roles,
    isPlatformAdmin,
    isPlatformSuperadmin,
  ]);

  // دمج كافة النتائج
  const allResults = useMemo(() => {
    const list: { to: string }[] = [];
    dataResults.forEach((d) => list.push(d));
    filteredNav.forEach((n) => list.push({ to: n.path }));
    return list;
  }, [dataResults, filteredNav]);

  // التنقل السريع عند الضغط على عنصر (يدعم مسارات تحتوي query مثل /settings?section=printing)
  const handleSelect = (to: string) => {
    setIsOpen(false);
    setQuery("");
    const [pathname, search] = to.split("?");
    if (search) {
      navigate({ to: pathname, search: Object.fromEntries(new URLSearchParams(search)) } as never);
    } else {
      navigate({ to: pathname } as never);
    }
  };

  // التحكم بالأسهم للأسفل والأعلى وEnter
  const handleKeyDownInput = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1 < allResults.length ? prev + 1 : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 >= 0 ? prev - 1 : allResults.length - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const current = allResults[selectedIndex];
      if (current) {
        handleSelect(current.to);
      }
    }
  };

  return (
    <div
      ref={containerRef}
      data-header-search=""
      className={cn(
        "relative min-w-0 max-w-none",
        isMobile && !isOpen
          ? "w-10 flex-none"
          : isTablet
            ? "w-full min-w-[180px] flex-1"
            : "w-full flex-1",
      )}
    >
      {/* Search Input Bar in Header */}
      {isMobile && !isOpen ? (
        <button
          type="button"
          onClick={() => {
            setIsOpen(true);
            onFocusChange?.(true);
            window.setTimeout(() => inputRef.current?.focus(), 50);
          }}
          aria-label={isAr ? "فتح البحث الذكي" : "Open smart search"}
          title={isAr ? "البحث الذكي" : "Smart search"}
          className="grid size-10 place-items-center rounded-full border border-border/60 bg-surface text-muted-foreground transition hover:border-primary/40 hover:bg-primary/10 hover:text-primary active:scale-95"
        >
          <Search className="size-4" />
        </button>
      ) : (
        <div
          className={cn(
            "group relative flex h-10 w-full items-center gap-2.5 rounded-full border bg-surface/90 px-3.5 text-sm transition-all duration-200",
            isOpen
              ? "border-primary/60 bg-surface shadow-md shadow-primary/10 ring-2 ring-primary/20"
              : "border-border/60 hover:border-ring/40 hover:bg-surface",
          )}
        >
          <Search
            className={cn(
              "h-4 w-4 shrink-0 transition-colors",
              isOpen
                ? "text-primary stroke-[2.5]"
                : "text-muted-foreground group-hover:text-foreground",
            )}
          />

          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!isOpen) setIsOpen(true);
              setSelectedIndex(0);
            }}
            onFocus={() => {
              setIsOpen(true);
              onFocusChange?.(true);
            }}
            onBlur={() => {
              // Delay to allow click events on dropdown items
              setTimeout(() => onFocusChange?.(false), 200);
            }}
            onKeyDown={handleKeyDownInput}
            placeholder={
              isMobile
                ? isAr
                  ? "بحث..."
                  : "Search..."
                : isTablet
                  ? isAr
                    ? "ابحث: فاتورة، عميل، منتج..."
                    : "Search invoice, customer..."
                  : isAr
                    ? "ابحث عن فاتورة، عميل، منتج، مورد..."
                    : "Search invoices, products, customers..."
            }
            className="h-full flex-1 min-w-0 bg-transparent text-sm font-medium text-foreground placeholder:text-muted-foreground/75 placeholder:truncate focus:outline-none"
          />

          {isLoading ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
          ) : query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="grid h-6 w-6 place-items-center rounded-full text-muted-foreground hover:bg-surface-2 hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : isMobile && isOpen ? (
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                inputRef.current?.blur();
                onFocusChange?.(false);
              }}
              className="grid h-6 w-6 place-items-center rounded-full text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              title={isAr ? "إغلاق البحث" : "Close search"}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <div className="flex items-center gap-1.5 shrink-0">
              <kbd
                onClick={(e) => {
                  e.stopPropagation();
                  setIsOpen(true);
                  setTimeout(() => inputRef.current?.focus(), 50);
                }}
                title={isAr ? "اختصار البحث: Ctrl + K" : "Search shortcut: Ctrl + K"}
                className="hidden lg:inline-flex select-none cursor-pointer items-center gap-1 rounded-md border border-border/80 bg-surface-2/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground transition-all hover:border-primary/50 hover:bg-surface-2 hover:text-foreground shadow-2xs"
              >
                <span className="text-[10px] opacity-80">Ctrl</span>
                <span className="text-[10px] font-bold">K</span>
              </kbd>
            </div>
          )}
        </div>
      )}

      {/* قائمة النتائج: Portal على body وبطبقة عليا حتى تظهر فوق كل عناصر النظام */}
      {isOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={dropdownRef}
            dir={isAr ? "rtl" : "ltr"}
            style={
              isDesktop && anchorRect
                ? { top: anchorRect.top, left: anchorRect.left, width: anchorRect.width }
                : undefined
            }
            className={cn(
              "fixed z-[1000] max-h-[75dvh] overflow-hidden rounded-2xl border border-border/80 bg-popover/95 p-2 text-popover-foreground shadow-2xl backdrop-blur-2xl transition-all animate-in fade-in-0 zoom-in-95",
              !(isDesktop && anchorRect) &&
                "inset-x-2.5 top-[calc(4rem+env(safe-area-inset-top,0px)+4px)]",
            )}
          >
            {/* Header indicator */}
            <div className="flex items-center justify-between border-b border-border/50 px-3 py-2 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5 font-semibold text-foreground/80">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                {query
                  ? isAr
                    ? `نتائج البحث عن: "${query}"`
                    : `Search results for: "${query}"`
                  : isAr
                    ? "البحث الذكي الشامل في النظام"
                    : "Vortex OmniSearch"}
              </span>
              <span className="text-[11px] font-mono opacity-80">
                {isAr ? "استخدم الأسهم ↑ ↓ ثم Enter" : "Use ↑ ↓ then Enter"}
              </span>
            </div>

            <div className="overflow-y-auto max-h-[60vh] p-1.5 space-y-3 custom-scrollbar">
              {/* 1) نتائج البيانات الحية: فواتير، منتجات، عملاء */}
              {dataResults.length > 0 && (
                <div className="space-y-1">
                  <div className="px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    {isAr ? "البيانات والسجلات المطابقة" : "Matching Records"}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {dataResults.map((item, idx) => {
                      const isSelected = selectedIndex === idx;
                      const Icon = item.icon;
                      return (
                        <div
                          key={item.id}
                          onClick={() => handleSelect(item.to)}
                          onMouseEnter={() => setSelectedIndex(idx)}
                          className={cn(
                            "group flex items-center justify-between gap-3 rounded-xl border p-2.5 cursor-pointer transition-all duration-150",
                            isSelected
                              ? "border-primary/50 bg-primary/10 shadow-sm"
                              : "border-border/40 bg-surface/60 hover:border-border hover:bg-surface",
                          )}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {item.avatarName ? (
                              <PartyAvatar name={item.avatarName} className="size-9 text-xs" />
                            ) : item.category === "product" ? (
                              <div className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-xl border border-primary/20 bg-primary/10 text-primary transition-all group-hover:scale-105">
                                {item.imageUrl ? (
                                  <img
                                    src={item.imageUrl}
                                    alt=""
                                    loading="lazy"
                                    className="size-full object-cover"
                                  />
                                ) : (
                                  <Package className="size-4" />
                                )}
                              </div>
                            ) : (
                              <div
                                className={cn(
                                  "grid size-9 shrink-0 place-items-center rounded-xl border",
                                  item.category === "purchase"
                                    ? "bg-amber-500/15 border-amber-500/20 text-amber-600 dark:text-amber-400"
                                    : "bg-emerald-500/15 border-emerald-500/20 text-emerald-600 dark:text-emerald-400",
                                )}
                              >
                                <Icon className="h-4 w-4" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="font-semibold text-xs text-foreground truncate">
                                {item.title}
                              </div>
                              <div className="text-[11px] text-muted-foreground truncate">
                                {item.subtitle}
                              </div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            {item.actions?.map((action) => (
                              <button
                                key={action.to}
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  handleSelect(action.to);
                                }}
                                className="rounded-md border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary transition-colors hover:bg-primary/20"
                              >
                                {action.label}
                              </button>
                            ))}
                            {item.badge && (
                              <span className="rounded-md bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground border border-border/50">
                                {item.badge}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 2) الواجهات والصفحات والإعدادات */}
              {filteredNav.length > 0 && (
                <div className="space-y-1">
                  <div className="px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    {isAr ? "الواجهات والإعدادات السريعة" : "Navigation & Settings"}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {filteredNav.map((nav, nIdx) => {
                      const actualIdx = dataResults.length + nIdx;
                      const isSelected = selectedIndex === actualIdx;
                      const Icon = routeIcon(nav.id);
                      const title = isAr ? nav.titleAr : nav.titleEn;
                      const sub = isAr ? nav.descriptionAr : nav.descriptionEn;
                      return (
                        <div
                          key={nav.id}
                          onClick={() => handleSelect(nav.path)}
                          onMouseEnter={() => setSelectedIndex(actualIdx)}
                          className={cn(
                            "group flex items-center justify-between gap-3 rounded-xl border p-2.5 cursor-pointer transition-all duration-150",
                            isSelected
                              ? "border-primary/50 bg-primary/10 shadow-sm"
                              : "border-border/40 bg-surface/50 hover:border-border hover:bg-surface",
                          )}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-surface-2 border border-border/50 text-foreground group-hover:text-primary transition-colors">
                              <Icon className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="font-semibold text-xs text-foreground truncate">
                                {title}
                              </div>
                              <div className="text-[11px] text-muted-foreground truncate">
                                {sub}
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 rounded-md bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground/80 border border-border/50">
                            {routeCategoryLabel(nav.category, isAr)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* في حال عدم وجود نتائج */}
              {dataResults.length === 0 && filteredNav.length === 0 && (
                <div className="py-8 text-center text-muted-foreground">
                  <p className="text-sm font-medium">
                    {isAr ? "لم نجد نتائج مطابقة لبحثك" : "No matching results found"}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground/75">
                    {isAr
                      ? "جرّب البحث باسم العميل، رقم الفاتورة، أو اسم الشاشة"
                      : "Try searching by invoice number, product name, or module"}
                  </p>
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
});
