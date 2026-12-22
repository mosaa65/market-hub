"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Drawer as DrawerPrimitive } from "vaul";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useBreakpoint } from "@/design/breakpoints";

export type VortexDialogSize = "sm" | "md" | "lg" | "xl" | "full";

const sizeClasses: Record<VortexDialogSize, string> = {
  sm: "sm:max-w-md",
  md: "sm:max-w-lg",
  lg: "sm:max-w-2xl",
  xl: "sm:max-w-4xl",
  full: "sm:max-w-[95vw] sm:h-[90vh]",
};

export interface VortexDrawerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  eyebrow?: string;
  icon?: React.ReactNode;
  description?: React.ReactNode;
  footer?: React.ReactNode;
  /** أزرار إضافية في رأس النافذة بجانب زر الإغلاق (مثل زر الإعدادات). */
  headerAction?: React.ReactNode;
  size?: VortexDialogSize;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  dismissible?: boolean;
  hideClose?: boolean;
  /**
   * اتجاه الظهور على سطح المكتب فقط:
   * - "center" (افتراضي): نافذة عائمة بالمنتصف.
   * - "left": لوحة تنزلق بأناقة من يسار الشاشة (موفور للنوافذ ذات الحقول
   *   الكثيرة كشيت الفلترة/الترتيب لتوفير المساحة).
   * الجوال غير متأثر إطلاقاً — يبقى Bottom Sheet من الأسفل.
   */
  desktopSide?: "center" | "left" | "right";
}

/**
 * VortexDrawerDialog:
 * High-performance dual-surface container:
 * - Desktop (>= md): Floating centered Dialog with multi-layered depth, backdrop blur, and smooth entrance.
 * - Mobile (< md): Native-feeling bottom Sheet/Drawer with swipe-to-dismiss handle and keyboard-safe scrolling.
 */
export function VortexDrawerDialog({
  open,
  onOpenChange,
  title,
  subtitle,
  eyebrow,
  icon,
  description,
  footer,
  headerAction,
  size = "md",
  children,
  className,
  bodyClassName,
  dismissible = true,
  hideClose = false,
  desktopSide = "center",
}: VortexDrawerDialogProps) {
  const breakpoint = useBreakpoint();
  const isMobile = breakpoint === "xs" || breakpoint === "sm";

  // Desktop Presentation
  if (!isMobile) {
    // "left": لوحة جانبية أنيقة تنزلق من يسار الشاشة (المحور 10 — توفير المساحة
    // في الابتوب). الجوال يبقى Bottom Sheet كما هو دون أي تغيير.
    const isLeftPanel = desktopSide === "left";
    const isSidePanel = desktopSide !== "center";
    return (
      <DialogPrimitive.Root open={open} onOpenChange={dismissible ? onOpenChange : undefined}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 transition-all duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
          <DialogPrimitive.Content
            className={cn(
              /* المحور 12 — الارتفاع الذكي (Adaptive Height):
               * لوحة عائمة أعلى اليسار تُحاسَب على قياس محتواها الفعلي:
               * - محتوى قليل => فورم منبثق صغير أنيق لا يمتد على طول الشاشة.
               * - محتوى كثير => تتمدد حتى قرب الحافة السفلية ثم يصبح الجسم قابلاً للتمرير.
               */
              isSidePanel
                ? cn(
                    "fixed top-4 z-50 flex h-auto max-h-[calc(100vh-2rem)] w-[min(760px,calc(100vw-2rem))] flex-col rounded-3xl border border-border/70 bg-card text-card-foreground shadow-2xl transition-all duration-300 ease-out focus:outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
                    isLeftPanel
                      ? "left-4 rounded-s-2xl data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left"
                      : "right-4 rounded-e-2xl data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right",
                  )
                : "fixed left-1/2 top-1/2 z-50 flex max-h-[92vh] w-[95vw] -translate-x-1/2 -translate-y-1/2 flex-col rounded-3xl border border-border/70 bg-card text-card-foreground shadow-2xl transition-all duration-200 focus:outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%]",
              !isSidePanel && sizeClasses[size],
              className,
            )}
            onPointerDownOutside={(e) => {
              if (!dismissible) e.preventDefault();
            }}
            onEscapeKeyDown={(e) => {
              if (!dismissible) e.preventDefault();
            }}
          >
            {/* Header */}
            {(title || eyebrow) && (
              <div className="flex shrink-0 items-start justify-between border-b border-border/50 px-6 py-4.5 bg-muted/20">
                <div className="flex items-center gap-3">
                  {icon && (
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-primary/10 text-primary shadow-sm">
                      {icon}
                    </div>
                  )}
                  <div className="space-y-0.5">
                    {eyebrow && (
                      <span className="text-[11px] font-semibold tracking-wider text-primary uppercase">
                        {eyebrow}
                      </span>
                    )}
                    <DialogPrimitive.Title className="text-lg font-bold tracking-tight text-foreground">
                      {title}
                    </DialogPrimitive.Title>
                    {(subtitle || description) && (
                      <DialogPrimitive.Description className="text-xs text-muted-foreground leading-relaxed">
                        {subtitle || description}
                      </DialogPrimitive.Description>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {headerAction}
                  {!hideClose && dismissible && (
                    <DialogPrimitive.Close asChild>
                      <button
                        type="button"
                        onClick={() => onOpenChange(false)}
                        className="grid size-9 shrink-0 place-items-center rounded-full border border-border bg-background text-muted-foreground shadow-sm transition-all duration-200 hover:rotate-90 hover:border-foreground/20 hover:bg-foreground/5 hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 active:scale-90"
                        aria-label="إغلاق"
                      >
                        <X className="size-4" />
                      </button>
                    </DialogPrimitive.Close>
                  )}
                </div>
              </div>
            )}

            {/* Scrollable Body — min-h-0 شرط عمل التمرير داخل عمود flex:
             * بدونها لا يتقلص الابن المرن ويصبح overflow-y-auto بلا مفعول
             * (المحتوى يتدفق خارج الحاوية ولا تمرّر العجلة، فقط الشريط).
             *
             * `text-start` مضافة أيضًا: مع `dir=rtl` وبعض المتصفحات، العنصر
             * القابل للتمرير بدون `touch-action` قد يفسّر الإيماءات كتمرير أفقي.
             */}
            <div
              data-vaul-no-drag
              className={cn(
                "min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-y-contain px-6 py-5 custom-scrollbar",
                bodyClassName,
              )}
            >
              {children}
            </div>

            {/* Sticky/Docked Footer */}
            {footer && (
              <div className="shrink-0 border-t border-border/50 bg-muted/20 px-6 py-3.5 flex items-center justify-end gap-2.5">
                {footer}
              </div>
            )}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    );
  }

  // Mobile Presentation: Bottom Sheet (Drawer)
  return (
    <DrawerPrimitive.Root
      open={open}
      onOpenChange={onOpenChange}
      dismissible={dismissible}
      shouldScaleBackground={false}
    >
      <DrawerPrimitive.Portal>
        <DrawerPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 transition-opacity duration-200" />
        <DrawerPrimitive.Content
          className={cn(
            "fixed inset-x-0 bottom-0 z-50 flex h-[94dvh] max-h-[94dvh] flex-col rounded-t-[26px] border-t border-border/70 bg-card text-card-foreground shadow-2xl focus:outline-none pb-safe sm:h-auto",
            className,
          )}
        >
          {/* Drag Handle */}
          <div className="mx-auto my-2.5 h-1.5 w-12 shrink-0 rounded-full bg-muted-foreground/30 hover:bg-muted-foreground/50 transition-colors" />

          {/* Mobile Header */}
          {(title || eyebrow) && (
            <div className="flex shrink-0 items-center justify-between border-b border-border/40 px-5 pb-3">
              <div className="flex items-center gap-2.5">
                {icon && (
                  <div className="flex size-9 shrink-0 aspect-square items-center justify-center rounded-full border border-border/80 bg-primary/10 text-primary">
                    {icon}
                  </div>
                )}
                <div>
                  {eyebrow && (
                    <span className="block text-[10px] font-semibold text-primary uppercase">
                      {eyebrow}
                    </span>
                  )}
                  <DrawerPrimitive.Title className="text-base font-bold text-foreground">
                    {title}
                  </DrawerPrimitive.Title>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {headerAction}
                {!hideClose && dismissible && (
                  <button
                    type="button"
                    onClick={() => onOpenChange(false)}
                    className="grid size-8 shrink-0 place-items-center rounded-full border border-border bg-background text-muted-foreground shadow-sm transition-all duration-200 hover:rotate-90 hover:text-foreground active:scale-90"
                    aria-label="إغلاق"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Scrollable Content — min-h-0 مثل سطح المكتب (شرط عمل التمرير)
           *
           * `data-vaul-no-drag` يمنع جرّ الدرج من داخل المحتوى، لكنه *لا*
           * يعفي الحاوية من فحص Vaul لسلسلة التمرير. و`overscroll-contain`
           * كان يمنع العجلة من تمرير هذا القسم حين يقف المؤشر فوق عنوان أو فراغ
           * داخل نفس الشيت، فيبدو التمرير «ميتًا». الآن: `touch-pan-y` يضمن
           * تمرير اللمس عموديًا، و`overscroll-y-contain` يمنع التسلسل إلى الصفحة
           * خلف الشيت مع إبقاء التمرير داخل القسم يعمل.
           */}
          <div
            data-vaul-no-drag
            className={cn(
              "min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-y-contain px-4 py-3 custom-scrollbar sm:px-5 sm:py-4",
              bodyClassName,
            )}
          >
            {children}
          </div>

          {/* Mobile Sticky Footer */}
          {footer && (
            <div className="shrink-0 border-t border-border/40 bg-card/95 px-3.5 py-2.5 shadow-lg sm:px-5 sm:py-3">
              {footer}
            </div>
          )}
        </DrawerPrimitive.Content>
      </DrawerPrimitive.Portal>
    </DrawerPrimitive.Root>
  );
}
