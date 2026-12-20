import test from "node:test";
import assert from "node:assert/strict";
import { conversionNote, formatIn, isApproximate, isCurrency, readRates, type Rates } from "./currency";

const rates: Rates = { USD: 1.2796, EUR: 1.1955, date: "2026-12-18" };

test("pounds stay exact, as everywhere else on the site", () => {
  assert.equal(formatIn(3000, "GBP", rates), "£30");
  assert.equal(formatIn(3050, "GBP", rates), "£30.50");
});

test("dollars and euros are rounded to a whole unit", () => {
  assert.equal(formatIn(3000, "USD", rates), "$38"); // 38.39
  assert.equal(formatIn(3500, "EUR", rates), "€42"); // 41.84
  assert.equal(formatIn(22500, "USD", rates), "$288"); // 287.91
});

test("without rates every price stays in pounds", () => {
  assert.equal(formatIn(3000, "USD", null), "£30");
  assert.equal(isApproximate("USD", null), false);
  assert.equal(conversionNote("EUR", null), "Prices are in pounds sterling (GBP).");
});

test("a converted price says it is approximate and that payment is in pounds", () => {
  assert.equal(isApproximate("GBP", rates), false);
  assert.equal(isApproximate("EUR", rates), true);
  const note = conversionNote("USD", rates);
  assert.match(note, /approximate/);
  assert.match(note, /18 December 2026/);
  assert.match(note, /pay in pounds sterling/);
});

test("rates are read only from a sensible reply", () => {
  assert.deepEqual(readRates({ amount: 1, base: "GBP", date: "2026-12-18", rates: { EUR: 1.1955, USD: 1.2796 } }), rates);
  assert.equal(readRates({ base: "EUR", date: "2026-12-18", rates: { USD: 1.1, EUR: 1 } }), null);
  assert.equal(readRates({ base: "GBP", date: "2026-12-18", rates: { USD: 1.28 } }), null);
  assert.equal(readRates({ base: "GBP", date: "2026-12-18", rates: { USD: 128, EUR: 1.19 } }), null);
  assert.equal(readRates({ base: "GBP", date: "2026-12-18", rates: { USD: "1.28", EUR: 1.19 } }), null);
  assert.equal(readRates(null), null);
  assert.equal(readRates("oops"), null);
});

test("only the three currencies are accepted", () => {
  assert.equal(isCurrency("USD"), true);
  assert.equal(isCurrency("JPY"), false);
  assert.equal(isCurrency(undefined), false);
});
