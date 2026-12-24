import type { Locale } from "./i18n/config";

const magnitudes = [
  { divisor: 1e12, en: "T", it: "mila Mld" },
  { divisor: 1e9, en: "B", it: "Mld" },
  { divisor: 1e6, en: "M", it: "Mln" },
  { divisor: 1e3, en: "K", it: "mila" },
];

// Node and browsers may use different CLDR compact-number conventions.
// Keep the site's compact units and rounding identical during hydration.
export function formatActivityNumber(value: number | null, locale: Locale, compact = true, digits = 1): string {
  if (value === null) return "—";
  const magnitude = compact ? magnitudes.find(unit => value >= unit.divisor) : undefined;
  const scaled = value / (magnitude?.divisor ?? 1);
  const [whole, fraction] = scaled.toFixed(digits).replace(/(\.\d*?)0+$|\.0+$/, "$1").replace(/\.$/, "").split(".");
  const integer = whole.replace(/\B(?=(\d{3})+(?!\d))/g, locale === "it" ? "." : ",");
  const number = fraction ? `${integer}${locale === "it" ? "," : "."}${fraction}` : integer;
  return magnitude ? `${number}${locale === "it" ? " " : ""}${magnitude[locale]}` : number;
}
