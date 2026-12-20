"use client";

import * as React from "react";
import {
  CURRENCIES,
  CURRENCY_NAME,
  CURRENCY_SYMBOL,
  conversionNote,
  formatIn,
  isApproximate,
  isCurrency,
  type Currency,
  type Rates,
} from "@/lib/currency";
import { displayPrice } from "@/lib/money";

/**
 * Showing prices in pounds, dollars or euros (see lib/currency).
 *
 * The choice is kept on this device only, as a setting the visitor chose, and
 * follows them from page to page. The page is drawn in pounds first; the
 * chosen currency appears as soon as the page is running in the browser.
 */
const KEY = "ts-currency";
const EVENT = "ts-currency-change";

function read(): Currency {
  try {
    const v = localStorage.getItem(KEY);
    return isCurrency(v) ? v : "GBP";
  } catch {
    return "GBP";
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function choose(currency: Currency) {
  try {
    if (currency === "GBP") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, currency);
  } catch {
    // Private browsing: the choice lasts until the page is left.
  }
  window.dispatchEvent(new Event(EVENT));
}

const RatesContext = React.createContext<Rates | null>(null);

/** Wraps the part of a page whose prices can be shown in another currency. */
export function CurrencyProvider({ rates, children }: { rates: Rates | null; children: React.ReactNode }) {
  return <RatesContext.Provider value={rates}>{children}</RatesContext.Provider>;
}

function useShownCurrency(): { currency: Currency; rates: Rates | null } {
  const rates = React.useContext(RatesContext);
  const chosen = React.useSyncExternalStore(subscribe, read, () => "GBP" as Currency);
  return { currency: rates ? chosen : "GBP", rates };
}

/**
 * A price. `large` is the headline figure on a price card, with the pounds
 * amount beneath when it is shown converted; inline, a converted price reads
 * "about $38 (£30)".
 */
export function Price({ pence, large, style }: { pence: number; large?: boolean; style?: React.CSSProperties }) {
  const { currency, rates } = useShownCurrency();
  const shown = formatIn(pence, currency, rates);
  if (!isApproximate(currency, rates)) return <span style={style}>{shown}</span>;
  if (large) {
    return (
      <span style={{ display: "inline-flex", flexDirection: "column", ...style }}>
        <span>
          <span style={{ fontSize: "0.5em", fontWeight: 700, marginRight: 4 }}>approx.</span>
          {shown}
        </span>
        <span style={{ fontSize: 13, fontWeight: 600, color: "var(--navy-soft)" }}>{displayPrice(pence)} charged</span>
      </span>
    );
  }
  return (
    <span style={style}>
      about {shown} ({displayPrice(pence)})
    </span>
  );
}

/** The £ / $ / € choice, with what a converted price means. Hidden when no rates could be had. */
export function CurrencySwitch({ align = "center" }: { align?: "center" | "start" }) {
  const { currency, rates } = useShownCurrency();
  if (!rates) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: align === "center" ? "center" : "flex-start", gap: 8, margin: "0 0 22px" }}>
      <div role="group" aria-label="Show prices in" style={{ display: "inline-flex", alignItems: "center", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
        <span style={{ fontSize: 13.5, fontWeight: 700, color: "var(--navy)" }}>Show prices in</span>
        <span style={{ display: "inline-flex", border: "1px solid rgba(15, 42, 61, 0.14)", borderRadius: 999, padding: 3, background: "#fff" }}>
          {CURRENCIES.map((c) => {
            const on = c === currency;
            return (
              <button
                key={c}
                type="button"
                aria-pressed={on}
                title={CURRENCY_NAME[c]}
                onClick={() => choose(c)}
                style={{
                  border: 0,
                  borderRadius: 999,
                  padding: "6px 14px",
                  minWidth: 44,
                  minHeight: 32,
                  cursor: "pointer",
                  fontSize: 14,
                  fontWeight: 800,
                  background: on ? "var(--teal-deep)" : "transparent",
                  color: on ? "#fff" : "var(--navy)",
                }}
              >
                <span aria-hidden="true">{CURRENCY_SYMBOL[c]}</span>
                <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>{CURRENCY_NAME[c]}</span>
              </button>
            );
          })}
        </span>
      </div>
      <p aria-live="polite" style={{ margin: 0, maxWidth: 620, fontSize: 13, lineHeight: 1.5, color: "var(--navy-soft)", textAlign: align === "center" ? "center" : "left" }}>
        {conversionNote(currency, rates)}
      </p>
    </div>
  );
}
