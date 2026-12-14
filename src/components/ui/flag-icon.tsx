import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface FlagIconProps {
  /** ISO 3166-1 alpha-2 country code (e.g. "YE", "SA", "US") */
  code: string;
  /** Optional emoji fallback if no SVG flag exists for the code */
  emoji?: string;
  /** CSS size class — defaults to "size-5" */
  size?: string;
  className?: string;
}

const RED = "#CE1126";
const GREEN = "#007A3D";
const SA_GREEN = "#006C35";
const BLACK = "#111827";
const WHITE = "#FFFFFF";
const GOLD = "#D4AF37";
const BLUE = "#0A3161";

function renderFlagSvg(upper: string): ReactNode | null {
  switch (upper) {
    // 🇾🇪 اليمن: أحمر / أبيض / أسود
    case "YE":
      return (
        <>
          <rect width="24" height="6" y="0" fill={RED} />
          <rect width="24" height="6" y="6" fill={WHITE} />
          <rect width="24" height="6" y="12" fill={BLACK} />
        </>
      );
    // 🇸🇦 السعودية: أخضر + سيف وشهادة مبسطة واضحة
    case "SA":
      return (
        <>
          <rect width="24" height="18" fill={SA_GREEN} />
          <path
            d="M6.5 6.8c1.2-.8 2.4.2 3.6-.3 1.2-.5 2.4.4 3.7-.2 1.2-.5 2.4.3 3.7-.1"
            fill="none"
            stroke={WHITE}
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <path d="M6.5 9.2h10.8" stroke={WHITE} strokeWidth="1.15" strokeLinecap="round" />
          <line
            x1="7"
            y1="12.6"
            x2="17"
            y2="12.6"
            stroke={WHITE}
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <path d="M16.2 11.4v2.4" stroke={WHITE} strokeWidth="1.1" strokeLinecap="round" />
        </>
      );
    // 🇦🇪 الإمارات: شريط أحمر عمودي يسار + أخضر/أبيض/أسود
    case "AE":
      return (
        <>
          <rect width="18" height="6" x="6" y="0" fill={GREEN} />
          <rect width="18" height="6" x="6" y="6" fill={WHITE} />
          <rect width="18" height="6" x="6" y="12" fill={BLACK} />
          <rect width="6.5" height="18" x="0" y="0" fill={RED} />
        </>
      );
    // 🇰🇼 الكويت: أخضر/أبيض/أحمر + شبه منحرف أسود يسار
    case "KW":
      return (
        <>
          <rect width="24" height="6" y="0" fill={GREEN} />
          <rect width="24" height="6" y="6" fill={WHITE} />
          <rect width="24" height="6" y="12" fill={RED} />
          <polygon points="0,0 6.5,5.5 6.5,12.5 0,18" fill={BLACK} />
        </>
      );
    // 🇶🇦 قطر: أبيض يسار + عنابي مسنن
    case "QA":
      return (
        <>
          <rect width="24" height="18" fill="#8D1B3D" />
          <polygon
            points="0,0 7.2,0 9,1.5 7.2,3 9,4.5 7.2,6 9,7.5 7.2,9 9,10.5 7.2,12 9,13.5 7.2,15 9,16.5 7.2,18 0,18"
            fill={WHITE}
          />
        </>
      );
    // 🇧🇭 البحرين: أبيض يسار + أحمر مسنن
    case "BH":
      return (
        <>
          <rect width="24" height="18" fill={RED} />
          <polygon
            points="0,0 6.8,0 9.4,1.8 6.8,3.6 9.4,5.4 6.8,7.2 9.4,9 6.8,10.8 9.4,12.6 6.8,14.4 9.4,16.2 6.8,18 0,18"
            fill={WHITE}
          />
        </>
      );
    // 🇴🇲 عُمان: شريط أحمر عمودي يسار + أبيض/أحمر/أخضر
    case "OM":
      return (
        <>
          <rect width="17.5" height="6" x="6.5" y="0" fill={WHITE} />
          <rect width="17.5" height="6" x="6.5" y="6" fill="#DB161B" />
          <rect width="17.5" height="6" x="6.5" y="12" fill={GREEN} />
          <rect width="7" height="18" x="0" y="0" fill="#DB161B" />
          <circle cx="3.5" cy="4" r="1.4" fill="none" stroke={WHITE} strokeWidth="0.9" />
        </>
      );
    // 🇪🇬 مصر: أحمر / أبيض / أسود + نسر ذهبي في المنتصف
    case "EG":
      return (
        <>
          <rect width="24" height="6" y="0" fill={RED} />
          <rect width="24" height="6" y="6" fill={WHITE} />
          <rect width="24" height="6" y="12" fill={BLACK} />
          <path d="M12 6.8l1.2 2-.6 2.1h-1.2l-.6-2.1z" fill={GOLD} />
        </>
      );
    // 🇯🇴 الأردن: أسود/أبيض/أخضر + مثلث أحمر بنجمة بيضاء
    case "JO":
      return (
        <>
          <rect width="24" height="6" y="0" fill={BLACK} />
          <rect width="24" height="6" y="6" fill={WHITE} />
          <rect width="24" height="6" y="12" fill={GREEN} />
          <polygon points="0,0 11,9 0,18" fill={RED} />
          <circle cx="3.6" cy="9" r="1.3" fill={WHITE} />
        </>
      );
    // 🇮🇶 العراق: أحمر / أبيض / أسود + كتابة خضراء مبسطة
    case "IQ":
      return (
        <>
          <rect width="24" height="6" y="0" fill={RED} />
          <rect width="24" height="6" y="6" fill={WHITE} />
          <rect width="24" height="6" y="12" fill={BLACK} />
          <path
            d="M7.5 9.2h2m1.5 0h2m1.5 0h2"
            stroke={GREEN}
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </>
      );
    // 🇱🇧 لبنان: أحمر / أبيض مضاعف / أحمر + أرزة خضراء
    case "LB":
      return (
        <>
          <rect width="24" height="4.5" y="0" fill="#ED1C24" />
          <rect width="24" height="9" y="4.5" fill={WHITE} />
          <rect width="24" height="4.5" y="13.5" fill="#ED1C24" />
          <polygon
            points="12,5.3 8.8,11 11.2,11 11.2,12.7 12.8,12.7 12.8,11 15.2,11"
            fill={GREEN}
          />
        </>
      );
    // 🇸🇾 سوريا: أحمر / أبيض / أسود + نجمتان خضراوان
    case "SY":
      return (
        <>
          <rect width="24" height="6" y="0" fill={RED} />
          <rect width="24" height="6" y="6" fill={WHITE} />
          <rect width="24" height="6" y="12" fill={BLACK} />
          <circle cx="9.2" cy="9" r="1.25" fill={GREEN} />
          <circle cx="14.8" cy="9" r="1.25" fill={GREEN} />
        </>
      );
    // 🇵🇸 فلسطين: أسود/أبيض/أخضر + مثلث أحمر
    case "PS":
      return (
        <>
          <rect width="24" height="6" y="0" fill={BLACK} />
          <rect width="24" height="6" y="6" fill={WHITE} />
          <rect width="24" height="6" y="12" fill={GREEN} />
          <polygon points="0,0 10.5,9 0,18" fill={RED} />
        </>
      );
    // 🇸🇩 السودان: أحمر/أبيض/أسود + مثلث أخضر
    case "SD":
      return (
        <>
          <rect width="24" height="6" y="0" fill="#D21034" />
          <rect width="24" height="6" y="6" fill={WHITE} />
          <rect width="24" height="6" y="12" fill={BLACK} />
          <polygon points="0,0 10.5,9 0,18" fill="#007229" />
        </>
      );
    // 🇲🇦 المغرب: أحمر + نجمة خماسية خضراء
    case "MA":
      return (
        <>
          <rect width="24" height="18" fill="#C1272D" />
          <polygon
            points="12,5.1 13.1,8.3 16.5,8.3 13.7,10.2 14.8,13.4 12,11.5 9.2,13.4 10.3,10.2 7.5,8.3 10.9,8.3"
            fill="none"
            stroke="#006233"
            strokeWidth="1.2"
          />
        </>
      );
    // 🇩🇿 الجزائر: أخضر يسار / أبيض يمين + هلال ونجمة حمراء
    case "DZ":
      return (
        <>
          <rect width="12" height="18" x="0" fill="#006233" />
          <rect width="12" height="18" x="12" fill={WHITE} />
          <circle cx="12" cy="9" r="4" fill="#D21034" />
          <circle cx="13.2" cy="9" r="3.1" fill={WHITE} />
          <circle cx="13.6" cy="9" r="1.15" fill="#D21034" />
        </>
      );
    // 🇹🇳 تونس: أحمر + دائرة بيضاء وهلال ونجمة
    case "TN":
      return (
        <>
          <rect width="24" height="18" fill="#E70013" />
          <circle cx="12" cy="9" r="4.8" fill={WHITE} />
          <circle cx="12" cy="9" r="3.1" fill="#E70013" />
          <circle cx="12.9" cy="9" r="2.45" fill={WHITE} />
          <circle cx="13.5" cy="9" r="1.05" fill="#E70013" />
        </>
      );
    // 🇱🇾 ليبيا: أحمر / أسود مضاعف / أخضر + هلال ونجمة بيضاء
    case "LY":
      return (
        <>
          <rect width="24" height="4.5" y="0" fill="#E70013" />
          <rect width="24" height="9" y="4.5" fill={BLACK} />
          <rect width="24" height="4.5" y="13.5" fill="#239E46" />
          <circle cx="11.5" cy="9" r="2.6" fill={WHITE} />
          <circle cx="12.3" cy="9" r="2.05" fill={BLACK} />
          <circle cx="13.3" cy="9" r="0.85" fill={WHITE} />
        </>
      );
    // 🇹🇷 تركيا: أحمر + هلال ونجمة بيضاء
    case "TR":
      return (
        <>
          <rect width="24" height="18" fill="#E30A17" />
          <circle cx="9.8" cy="9" r="4.1" fill={WHITE} />
          <circle cx="10.9" cy="9" r="3.25" fill="#E30A17" />
          <circle cx="13.9" cy="9" r="1.25" fill={WHITE} />
        </>
      );
    // 🇺🇸 الولايات المتحدة
    case "US":
      return (
        <>
          <rect width="24" height="18" fill={WHITE} />
          {[0, 2.57, 5.14, 7.71, 10.28, 12.85, 15.42].map((yPos, idx) => (
            <rect key={idx} width="24" height="1.38" y={yPos} fill="#B22234" />
          ))}
          <rect width="10.5" height="9.6" x="0" y="0" fill="#3C3B6E" />
          {[
            [2, 2],
            [5, 2],
            [8, 2],
            [3.5, 4.5],
            [6.5, 4.5],
            [2, 7],
            [5, 7],
            [8, 7],
          ].map(([cx, cy], idx) => (
            <circle key={idx} cx={cx} cy={cy} r="0.65" fill={WHITE} />
          ))}
        </>
      );
    // 🇬🇧 المملكة المتحدة
    case "GB":
      return (
        <>
          <rect width="24" height="18" fill="#012169" />
          <path d="M0,0 L24,18 M24,0 L0,18" stroke={WHITE} strokeWidth="3.2" />
          <path d="M0,0 L24,18 M24,0 L0,18" stroke="#C8102E" strokeWidth="1.4" />
          <path d="M12,0 V18 M0,9 H24" stroke={WHITE} strokeWidth="5" />
          <path d="M12,0 V18 M0,9 H24" stroke="#C8102E" strokeWidth="2.8" />
        </>
      );
    // 🇪🇺 الاتحاد الأوروبي (لليورو)
    case "EU":
      return (
        <>
          <rect width="24" height="18" fill="#003399" />
          {[0, 1, 2, 3, 4, 5, 6, 7].map((idx) => {
            const angle = (idx * Math.PI) / 4;
            const cx = 12 + Math.cos(angle) * 5;
            const cy = 9 + Math.sin(angle) * 5;
            return <circle key={idx} cx={cx} cy={cy} r="0.85" fill="#FFCC00" />;
          })}
        </>
      );
    // أعلام عملات شائعة أخرى
    case "CN":
      return (
        <>
          <rect width="24" height="18" fill="#DE2910" />
          <circle cx="5.2" cy="5.2" r="2.2" fill="#FFDE00" />
          <circle cx="9.2" cy="3.1" r="0.7" fill="#FFDE00" />
          <circle cx="10.4" cy="5" r="0.7" fill="#FFDE00" />
          <circle cx="9.2" cy="7" r="0.7" fill="#FFDE00" />
        </>
      );
    case "JP":
      return (
        <>
          <rect width="24" height="18" fill={WHITE} />
          <circle cx="12" cy="9" r="4.6" fill="#BC002D" />
        </>
      );
    case "IN":
      return (
        <>
          <rect width="24" height="6" y="0" fill="#FF9933" />
          <rect width="24" height="6" y="6" fill={WHITE} />
          <rect width="24" height="6" y="12" fill="#138808" />
          <circle cx="12" cy="9" r="2.1" fill="none" stroke={BLUE} strokeWidth="0.9" />
        </>
      );
    case "CA":
      return (
        <>
          <rect width="6" height="18" x="0" fill="#D80621" />
          <rect width="12" height="18" x="6" fill={WHITE} />
          <rect width="6" height="18" x="18" fill="#D80621" />
          <polygon
            points="12,4.8 13.5,8.2 15.8,8 14,10.3 14.5,12.5 12,11.6 9.5,12.5 10,10.3 8.2,8 10.5,8.2"
            fill="#D80621"
          />
        </>
      );
    case "CH":
      return (
        <>
          <rect width="24" height="18" fill="#D52B1E" />
          <rect width="3.6" height="10" x="10.2" y="4" fill={WHITE} />
          <rect width="10" height="3.6" x="7" y="7.2" fill={WHITE} />
        </>
      );
    case "AU":
      return (
        <>
          <rect width="24" height="18" fill="#00008B" />
          <rect width="11" height="9" fill="#012169" />
          <path d="M5.5,0 V9 M0,4.5 H11" stroke={WHITE} strokeWidth="2.2" />
          <path d="M5.5,0 V9 M0,4.5 H11" stroke="#C8102E" strokeWidth="1.2" />
          <circle cx="18" cy="5" r="0.9" fill={WHITE} />
          <circle cx="19.5" cy="9.5" r="0.9" fill={WHITE} />
          <circle cx="16.5" cy="12" r="0.9" fill={WHITE} />
          <circle cx="5.5" cy="13.5" r="1.4" fill={WHITE} />
        </>
      );
    case "MY":
      return (
        <>
          <rect width="24" height="18" fill={WHITE} />
          {[0, 3, 6, 9, 12, 15].map((yPos, idx) => (
            <rect key={idx} width="24" height="1.5" y={yPos} fill="#CC0001" />
          ))}
          <rect width="12" height="9.5" fill="#010066" />
          <circle cx="5.4" cy="4.8" r="2.5" fill="#FFCC00" />
          <circle cx="6.2" cy="4.8" r="2" fill="#010066" />
        </>
      );
    default:
      return null;
  }
}

/**
 * أعلام الدول برسوم SVG متجهة مدمجة بدون أي طلب شبكة وبدون الاعتماد على خط الإيموجي
 * (لأن Windows Chrome/Edge لا يرسمان إيموجي الأعلام ويعرضان رموزاً نصية مثل "YE").
 */
export function FlagIcon({ code, emoji, size = "size-5", className }: FlagIconProps) {
  const upper = (code || "").toUpperCase();
  const valid = /^[A-Z]{2}$/.test(upper);
  const svgArtwork = valid ? renderFlagSvg(upper) : null;

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden leading-none",
        size,
        className,
      )}
      title={valid ? upper : undefined}
      aria-hidden="true"
    >
      {svgArtwork ? (
        <svg
          viewBox="0 0 24 18"
          className="h-[76%] w-full rounded-[3px] shadow-2xs ring-1 ring-black/10 dark:ring-white/15"
          preserveAspectRatio="xMidYMid slice"
        >
          {svgArtwork}
        </svg>
      ) : valid ? (
        <span className="inline-flex h-[76%] w-full items-center justify-center rounded-[3px] border border-border/80 bg-surface-2 font-mono text-[9px] font-bold text-foreground">
          {upper}
        </span>
      ) : (
        <span className="text-[0.95em] leading-none">{emoji || "🌐"}</span>
      )}
    </span>
  );
}

/**
 * Extracts the country code from a currency code.
 * Most ISO 4217 currency codes share the first 2 letters with
 * the ISO 3166-1 country code (e.g. USD → US, YER → YE, SAR → SA).
 */
const CURRENCY_TO_COUNTRY: Record<string, string> = {
  EUR: "eu",
  XAF: "cm",
  XOF: "sn",
  XCD: "ag",
  XPF: "pf",
};

export function currencyToCountryCode(currencyCode: string): string | null {
  if (CURRENCY_TO_COUNTRY[currencyCode]) return CURRENCY_TO_COUNTRY[currencyCode];
  if (/^[A-Z]{3}$/.test(currencyCode)) return currencyCode.slice(0, 2).toLowerCase();
  return null;
}
