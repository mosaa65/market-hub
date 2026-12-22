import {
  AE,
  AU,
  BH,
  CA,
  CH,
  CN,
  DJ,
  DZ,
  EG,
  ET,
  EU,
  GB,
  ID,
  IN,
  IQ,
  JO,
  JP,
  KE,
  KW,
  LB,
  LY,
  MA,
  MY,
  OM,
  PK,
  QA,
  RU,
  SA,
  SD,
  SO,
  SY,
  TN,
  TR,
  US,
  YE,
  type FlagComponent,
} from "country-flag-icons/react/1x1";
import { currencyCountry } from "@/lib/currency/currency-catalog";
import { cn } from "@/lib/utils";

/**
 * CurrencyFlag — علم دائري للعملة (SVG محلي، بلا طلبات خارجية).
 * للعملات غير المعروفة يُعرض رمز مختصر بلون ثابت مشتق من الرمز.
 */

const FLAGS: Record<string, FlagComponent> = {
  AE,
  AU,
  BH,
  CA,
  CH,
  CN,
  DJ,
  DZ,
  EG,
  ET,
  EU,
  GB,
  ID,
  IN,
  IQ,
  JO,
  JP,
  KE,
  KW,
  LB,
  LY,
  MA,
  MY,
  OM,
  PK,
  QA,
  RU,
  SA,
  SD,
  SO,
  SY,
  TN,
  TR,
  US,
  YE,
};

const FALLBACK_TONES = [
  "from-sky-500 to-indigo-600",
  "from-emerald-500 to-teal-600",
  "from-amber-500 to-orange-600",
  "from-rose-500 to-pink-600",
  "from-violet-500 to-purple-600",
  "from-cyan-500 to-blue-600",
];

const SIZES = {
  xs: "size-5 text-[8px]",
  sm: "size-7 text-[9px]",
  md: "size-9 text-[10px]",
  lg: "size-12 text-xs",
  xl: "size-16 text-sm",
} as const;

export function CurrencyFlag({
  code,
  size = "md",
  className,
  muted = false,
}: {
  code: string;
  size?: keyof typeof SIZES;
  className?: string;
  /** يُبهت العلم للعملات المعطّلة. */
  muted?: boolean;
}) {
  const country = currencyCountry(code);
  const Flag = country ? FLAGS[country] : undefined;
  const hash = [...code].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);

  return (
    <span
      className={cn(
        "relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full shadow-sm ring-2 ring-background",
        "after:pointer-events-none after:absolute after:inset-0 after:rounded-full after:shadow-[inset_0_0_0_1px_rgb(0_0_0/0.08)]",
        SIZES[size],
        muted && "opacity-50 grayscale",
        className,
      )}
      aria-hidden="true"
    >
      {Flag ? (
        <Flag className="!size-full object-cover" />
      ) : (
        <span
          className={cn(
            "grid size-full place-items-center bg-gradient-to-br font-mono font-black text-white",
            FALLBACK_TONES[hash % FALLBACK_TONES.length],
          )}
        >
          {code.slice(0, 3).toUpperCase()}
        </span>
      )}
    </span>
  );
}
