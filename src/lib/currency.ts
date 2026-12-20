import { displayPrice } from "./money";

/**
 * Prices in other currencies, for show only.
 *
 * Patience asked (December 2026) for prices to be viewable in pounds, US
 * dollars and euros, with GBP kept as the base. Every price is set, stored and
 * charged in pounds; a dollar or euro figure is today's equivalent, rounded to
 * a whole unit and always labelled as approximate, because the amount a
 * client's card is charged in their own currency is set by their card
 * provider, not by us.
 */
export const CURRENCIES = ["GBP", "USD", "EUR"] as const;
export type Currency = (typeof CURRENCIES)[number];

/** How many dollars and euros one pound buys, and the day the rate is for. */
export type Rates = { USD: number; EUR: number; date: string };

export const CURRENCY_SYMBOL: Record<Currency, string> = { GBP: "£", USD: "$", EUR: "€" };
export const CURRENCY_NAME: Record<Currency, string> = { GBP: "Pounds", USD: "US dollars", EUR: "Euros" };

/** Each currency written the way its own users expect: $38, €36. */
const LOCALE: Record<Exclude<Currency, "GBP">, string> = { USD: "en-US", EUR: "en-IE" };

export function isCurrency(value: unknown): value is Currency {
  return typeof value === "string" && (CURRENCIES as readonly string[]).includes(value);
}

/**
 * A rate as the rates service gives it, or null when it is not a sensible
 * one. A pound has been worth between about 1 and 3 dollars or euros for
 * decades; anything outside a generous band is a broken reply, and showing no
 * conversion is better than showing a wrong one.
 */
export function readRates(reply: unknown): Rates | null {
  if (!reply || typeof reply !== "object") return null;
  const r = reply as { base?: unknown; date?: unknown; rates?: Record<string, unknown> };
  if (r.base !== "GBP" || typeof r.date !== "string" || !r.rates) return null;
  const sane = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0.5 && v < 5;
  if (!sane(r.rates.USD) || !sane(r.rates.EUR)) return null;
  return { USD: r.rates.USD as number, EUR: r.rates.EUR as number, date: r.date };
}

/**
 * A price in pence shown in the chosen currency.
 *
 * Pounds are exact, as everywhere else on the site. Dollars and euros are
 * rounded to the nearest whole unit, as an approximate figure should be: "$38",
 * not "$38.39". Without rates, everything stays in pounds.
 */
export function formatIn(pence: number, currency: Currency, rates: Rates | null): string {
  if (currency === "GBP" || !rates) return displayPrice(pence);
  const amount = Math.round((pence / 100) * rates[currency]);
  return new Intl.NumberFormat(LOCALE[currency], { style: "currency", currency, maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(amount);
}

/** Whether a price shown in this currency is an approximation. */
export function isApproximate(currency: Currency, rates: Rates | null): boolean {
  return currency !== "GBP" && !!rates;
}

/** The line that goes with converted prices. */
export function conversionNote(currency: Currency, rates: Rates | null): string {
  if (!isApproximate(currency, rates)) return "Prices are in pounds sterling (GBP).";
  return `${CURRENCY_NAME[currency]} are approximate, at the European Central Bank's rate for ${rateDay(rates!.date)}. You always pay in pounds sterling (GBP); your card provider converts it and may charge a fee.`;
}

function rateDay(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(d);
}
