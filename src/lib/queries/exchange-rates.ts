import "server-only";

import { readRates, type Rates } from "@/lib/currency";

/**
 * Today's pound-to-dollar and pound-to-euro rates, for showing approximate
 * prices (see ../currency). Nothing is ever charged at these rates.
 *
 * From Frankfurter, which republishes the European Central Bank's daily
 * reference rates: free, no key, and nothing about the visitor is sent. The
 * ECB publishes once each working day, so the answer is kept for six hours.
 * When it can't be had, prices are simply shown in pounds only.
 */
const RATES_URL = "https://api.frankfurter.dev/v1/latest?base=GBP&symbols=USD,EUR";

export async function getExchangeRates(): Promise<Rates | null> {
  try {
    const response = await fetch(RATES_URL, { next: { revalidate: 6 * 60 * 60 }, signal: AbortSignal.timeout(5_000) });
    if (!response.ok) return null;
    return readRates(await response.json());
  } catch (err) {
    console.error("[currency] exchange rates unavailable", err instanceof Error ? err.message : err);
    return null;
  }
}
