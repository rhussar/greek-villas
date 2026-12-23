const RATE_URL = "https://api.frankfurter.dev/v2/providers/ecb/rate/eur/usd";
const CACHE_MS = 15 * 60 * 1000;
let cached;
let expiresAt = 0;
let pending;

async function refreshRate() {
  try {
    const response = await fetch(RATE_URL, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error("Exchange rate request failed");
    const { base, quote, rate, date } = await response.json();
    if (base !== "EUR" || quote !== "USD" || !Number.isFinite(rate) || rate <= 0 ||
        typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))) {
      throw new Error("Invalid exchange rate");
    }
    cached = { rate, date, source: "ECB", stale: false };
    expiresAt = Date.now() + CACHE_MS;
  } catch {
    if (!cached) {
      throw Object.assign(new Error("Exchange rate temporarily unavailable."), { status: 503 });
    }
    cached = { ...cached, stale: true };
    expiresAt = Date.now() + 60_000;
  }
  return cached;
}

export function getEurUsdRate() {
  if (cached && Date.now() < expiresAt) return Promise.resolve(cached);
  pending ??= refreshRate().finally(() => { pending = undefined; });
  return pending;
}
