import "server-only";

import { cache } from "react";
import { unstable_cache } from "next/cache";
import { z } from "zod";
import { addCalendarDays } from "./calendar";
import { financeRateSchema } from "./finance-movements";
import { getKyivDateOnly } from "./validation/project";

const nbuRows = z.array(z.object({ cc: z.string(), exchangedate: z.string(), rate_per_unit: z.number().finite().positive() }));

// React cache scopes this map to the server render, never to another user/request.
const getRequestRates = cache(() => new Map<string, Promise<string>>());

// NBU's range endpoint returns effective dates and rates per one unit, including weekends.
// https://bank.gov.ua/admin_uploads/article/Instr_API_KURS_VAL_data_Full_eng.pdf
export function parseNbuRate(payload: unknown, currency: string, date: string) {
  const wanted = date.split("-").reverse().join(".");
  const matches = nbuRows.parse(payload).filter((row) => row.cc === currency && row.exchangedate === wanted);
  if (matches.length !== 1) throw new Error("finance_fx_unavailable");
  return financeRateSchema.parse(String(matches[0].rate_per_unit));
}

function datesByYear(dates: string[]) {
  const years = new Map<string, string[]>();
  for (const date of dates) {
    const year = date.slice(0, 4);
    const days = years.get(year);
    if (days) days.push(date);
    else years.set(year, [date]);
  }
  return years;
}

async function requestNbuRates(currency: string, from: string, through: string): Promise<unknown> {
  const url = new URL("https://bank.gov.ua/NBU_Exchange/exchange_site");
  url.search = new URLSearchParams({ start: from.replaceAll("-", ""), end: through.replaceAll("-", ""), valcode: currency.toLowerCase(), sort: "exchangedate", order: "desc", json: "" }).toString();
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error("finance_fx_unavailable");
  return response.json();
}

class HistoricalNbuUnavailable extends Error {}

const getCachedHistoricalNbuYear = unstable_cache(async (currency: string, year: string, asOf: string) => {
  const from = `${year}-01-01`;
  const through = year === asOf.slice(0, 4) ? addCalendarDays(asOf, -1) : `${year}-12-31`;
  const seen = new Set<string>();
  const rates = new Map<string, string>();
  try {
    for (const row of nbuRows.parse(await requestNbuRates(currency, from, through))) {
      if (row.cc !== currency) continue;
      const date = row.exchangedate.split(".").reverse().join("-");
      if (date < from || date > through || !z.iso.date().safeParse(date).success) continue;
      if (seen.has(date)) {
        rates.delete(date);
        continue;
      }
      seen.add(date);
      const rate = financeRateSchema.safeParse(String(row.rate_per_unit));
      if (rate.success) rates.set(date, rate.data);
    }
  } catch (cause) {
    throw new HistoricalNbuUnavailable("finance_fx_unavailable", { cause });
  }
  if (!rates.size) throw new Error("No historical rates returned");
  return [...rates];
}, ["finance-nbu-historical-year-v1"], { revalidate: 24 * 60 * 60 });

const historicalReads = new Map<string, ReturnType<typeof getCachedHistoricalNbuYear>>();

function readHistoricalNbuYear(currency: string, year: string, asOf: string) {
  // The Kyiv day is also part of the persistent key, so a previous day's bucket cannot be served after midnight.
  const key = `${currency}:${year}:${asOf}`;
  const inFlight = historicalReads.get(key);
  if (inFlight) return inFlight;
  const request = getCachedHistoricalNbuYear(currency, year, asOf).catch(error => {
    if (error instanceof HistoricalNbuUnavailable) throw error;
    // Infrastructure errors in the optional cache leave the ordinary dated lookup available.
    return [];
  }).finally(() => historicalReads.delete(key));
  historicalReads.set(key, request);
  return request;
}

async function nbuUahRates(currency: string, dates: string[]) {
  if (currency === "UAH") return new Map(dates.map(date => [date, "1"]));
  const rates = getRequestRates();
  const missing = dates.filter(date => !rates.has(`${currency}:${date}`));
  for (const days of datesByYear(missing).values()) {
    const first = days.reduce((a, b) => a < b ? a : b);
    const last = days.reduce((a, b) => a > b ? a : b);
    const payload = requestNbuRates(currency, first, last);
    for (const date of days) {
      const key = `${currency}:${date}`;
      const rate = payload.then(data => parseNbuRate(data, currency, date));
      rates.set(key, rate);
      // Outages/missing dates remain retryable; never retain a failed or substitute rate.
      void rate.catch(() => { if (rates.get(key) === rate) rates.delete(key); });
    }
  }
  return new Map(await Promise.all(dates.map(async date => {
    const rate = await rates.get(`${currency}:${date}`);
    if (!rate) throw new Error("finance_fx_unavailable");
    return [date, rate] as const;
  })));
}

async function reportingNbuUahRates(currency: string, dates: string[], asOf: string) {
  if (currency === "UAH") return nbuUahRates(currency, dates);
  const live = getRequestRates();
  const historical = dates.filter(date => date < asOf && !live.has(`${currency}:${date}`));
  const historicalDates = new Set(historical);
  const [liveRates, cachedYears] = await Promise.all([
    nbuUahRates(currency, dates.filter(date => !historicalDates.has(date))),
    Promise.all([...datesByYear(historical).keys()].map(year => readHistoricalNbuYear(currency, year, asOf))),
  ]);
  const cachedRates = new Map(cachedYears.flat());
  const missingDates = historical.filter(date => !cachedRates.has(date));
  // An exact date missing in the yearly response can still be resolved by the ordinary dated lookup.
  const recoveredRates = await nbuUahRates(currency, missingDates);
  return new Map([...cachedRates, ...liveRates, ...recoveredRates]);
}

function crossRate(fromUah: string, toUah: string, reportingCurrency: string) {
  return reportingCurrency === "UAH" ? fromUah : financeRateSchema.parse((Number(fromUah) / Number(toUah)).toFixed(10).replace(/0+$/, "").replace(/\.$/, ""));
}

async function resolveNbuFxDates(currency: string, reportingCurrency: string, dates: string[], reportingAsOf?: string) {
  const unique = [...new Set(dates)];
  if (currency === reportingCurrency) return new Map(unique.map(date => [date, "1"]));
  const resolveRates = (code: string) => {
    if (code !== "UAH") z.string().regex(/^[A-Z]{3}$/).parse(code);
    return reportingAsOf ? reportingNbuUahRates(code, unique, reportingAsOf) : nbuUahRates(code, unique);
  };
  for (const date of unique) z.iso.date().parse(date);
  const [fromRates, toRates] = await Promise.all([resolveRates(currency), resolveRates(reportingCurrency)]);
  return new Map(unique.map(date => {
    const from = fromRates.get(date), to = toRates.get(date);
    if (!from || !to) throw new Error("finance_fx_unavailable");
    const rate = crossRate(from, to, reportingCurrency);
    return [date, rate] as const;
  }));
}

// Reporting providers share the same dated, units-per-one contract. Manual rates
// and economic settlement rates remain explicit decisions in their own flows.
const reportingFxProviders = { nbu: resolveNbuFxDates };
export const defaultFinanceReportingSource: keyof typeof reportingFxProviders = "nbu";

export async function resolveFinanceFxDates(currency: string, reportingCurrency: string, dates: string[], source: keyof typeof reportingFxProviders = defaultFinanceReportingSource) {
  return reportingFxProviders[source](currency, reportingCurrency, dates, getKyivDateOnly());
}

export async function resolveFinanceFx(currency: string, reportingCurrency: string, date: string, mode: keyof typeof reportingFxProviders | "manual", manualRate: string) {
  if (currency === reportingCurrency) return { rate: "1", source: "identity", effectiveDate: date };
  if (mode === "manual") return { rate: financeRateSchema.parse(manualRate), source: "manual", effectiveDate: date };
  const rate = (await reportingFxProviders[mode](currency, reportingCurrency, [date])).get(date);
  if (!rate) throw new Error("finance_fx_unavailable");
  return { rate, source: mode, effectiveDate: date };
}
