/**
 * Multi-provider pricing for Claude Code Token Monitor.
 *
 * Prices come from the remote catalog (Aliyun OSS, refreshed daily) or the
 * last good local cache; there is no built-in price table any more, because a
 * snapshot compiled into the extension goes stale within days. User custom
 * models are still supported. All prices are stored in the provider's native
 * currency and converted on display.
 *
 * Resolution never guesses. An unknown model resolves to `null` and is shown
 * with an explicit "unknown pricing" marker; it is never charged at the price
 * of the provider's most expensive model.
 */
import type {
  ModelPricing,
  ResolvedPricing,
  ProviderMeta,
  PricingCatalog,
  Currency,
  CustomModelConfig,
} from './types';

// ═══════════════════════════════════════════════════════════════
// Exchange rates: 1 USD = X units of target currency
// ═══════════════════════════════════════════════════════════════

export const DEFAULT_RATES: Record<string, number> = {
  USD: 1.0,
  CNY: 7.25,
  EUR: 0.92,
  GBP: 0.79,
  JPY: 157.0,
  KRW: 1380.0,
};

// ═══════════════════════════════════════════════════════════════
// Currency auto-detect
// ═══════════════════════════════════════════════════════════════

export function resolveCurrency(currencySetting: string, language: string): Currency {
  if (currencySetting !== 'auto') return currencySetting as Currency;
  if (language.startsWith('zh')) return 'CNY';
  if (language.startsWith('ja')) return 'JPY';
  if (language.startsWith('ko')) return 'KRW';
  if (language === 'es' || language === 'de' || language === 'fr' || language === 'pt') return 'EUR';
  if (language === 'en') return 'USD';
  if (language === 'ar' || language === 'ru') return 'USD';
  return 'USD';
}

// ═══════════════════════════════════════════════════════════════
// Model name normalization
// ═══════════════════════════════════════════════════════════════

export function normalizeModelName(raw: string): string {
  return (raw || '')
    .replace(/\[.*?\]/g, '')   // Remove [1m] and similar suffixes
    .replace(/-free$/i, '')    // Normalize free-tier model names
    .trim();
}

function canonicalKey(raw: string): string {
  return normalizeModelName(raw)
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/_/g, '-')
    .replace(/^-+|-+$/g, '');
}

function finite(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function isCurrency(value: unknown): value is Currency {
  return value === 'CNY' || value === 'USD' || value === 'EUR'
    || value === 'JPY' || value === 'KRW' || value === 'GBP';
}

// ═══════════════════════════════════════════════════════════════
// Catalog sanitizing and indexing
// ═══════════════════════════════════════════════════════════════

function sanitizePricing(raw: any): ModelPricing | null {
  if (!raw || typeof raw !== 'object') return null;
  // Accept the legacy flat shape and the nested {input:{cacheHit,cacheMiss}}
  // shape used by the published pricing.json.
  const flat = raw.input && typeof raw.input === 'object'
    ? { cacheHit: raw.input.cacheHit, cacheMiss: raw.input.cacheMiss, output: raw.output, cacheWrite: raw.cacheWrite }
    : raw;

  const cacheHit = finite(flat.cacheHit);
  const cacheMiss = finite(flat.cacheMiss);
  const output = finite(flat.output);
  const cacheWriteRaw = flat.cacheWrite;
  const cacheWrite = cacheWriteRaw === undefined || cacheWriteRaw === null
    ? undefined
    : finite(cacheWriteRaw);

  if (cacheHit <= 0 && cacheMiss <= 0 && output <= 0) return null;

  let offPeak: ModelPricing['offPeak'];
  if (flat.offPeak && typeof flat.offPeak === 'object') {
    const opHit = finite(flat.offPeak.cacheHit);
    const opMiss = finite(flat.offPeak.cacheMiss);
    const opOut = finite(flat.offPeak.output);
    if (opHit > 0 || opMiss > 0 || opOut > 0) {
      offPeak = { cacheHit: opHit, cacheMiss: opMiss, output: opOut };
      if (flat.offPeak.cacheWrite !== undefined) offPeak.cacheWrite = finite(flat.offPeak.cacheWrite);
    }
  }

  const pricing: ModelPricing = { cacheHit, cacheMiss, output };
  if (cacheWrite !== undefined) pricing.cacheWrite = cacheWrite;
  if (offPeak) pricing.offPeak = offPeak;
  if (typeof flat.verified === 'string') pricing.verified = flat.verified;
  if (typeof flat.notes === 'string') pricing.notes = flat.notes;
  return pricing;
}

function sanitizeAliases(raw: any): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const aliases: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') continue;
    const from = canonicalKey(key);
    const to = canonicalKey(value);
    if (!from || !to || from === 'error' || to === 'error') continue;
    aliases[from] = to;
  }
  return Object.keys(aliases).length > 0 ? aliases : undefined;
}

/**
 * Chinese statutory holidays (Beijing time), 2024–2026. Weekends inside a
 * holiday window are already off-peak by the weekday rule; this list covers the
 * weekday days (for example the Monday of a three-day break). The remote
 * catalog may add dates at runtime, so a new year's schedule can ship without
 * an extension release.
 */
const BUILTIN_HOLIDAYS = [
  // 2024
  '2024-01-01',
  '2024-02-10', '2024-02-11', '2024-02-12', '2024-02-13', '2024-02-14', '2024-02-15', '2024-02-16', '2024-02-17',
  '2024-04-04', '2024-04-05', '2024-04-06',
  '2024-05-01', '2024-05-02', '2024-05-03', '2024-05-04', '2024-05-05',
  '2024-06-08', '2024-06-09', '2024-06-10',
  '2024-09-15', '2024-09-16', '2024-09-17',
  '2024-10-01', '2024-10-02', '2024-10-03', '2024-10-04', '2024-10-05', '2024-10-06', '2024-10-07',
  // 2025
  '2025-01-01',
  '2025-01-28', '2025-01-29', '2025-01-30', '2025-01-31', '2025-02-01', '2025-02-02', '2025-02-03', '2025-02-04',
  '2025-04-04', '2025-04-05', '2025-04-06',
  '2025-05-01', '2025-05-02', '2025-05-03', '2025-05-04', '2025-05-05',
  '2025-05-31', '2025-06-01', '2025-06-02',
  '2025-10-01', '2025-10-02', '2025-10-03', '2025-10-04', '2025-10-05', '2025-10-06', '2025-10-07', '2025-10-08',
  // 2026
  '2026-01-01', '2026-01-02', '2026-01-03',
  '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
  '2026-04-04', '2026-04-05', '2026-04-06',
  '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
  '2026-06-19', '2026-06-20', '2026-06-21',
  '2026-09-25', '2026-09-26', '2026-09-27',
  '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07',
];

function sanitizeHolidays(raw: any): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const holidays: string[] = [];
  for (const value of raw) {
    if (typeof value !== 'string') continue;
    const day = value.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    if (!holidays.includes(day)) holidays.push(day);
  }
  return holidays.length > 0 ? holidays : undefined;
}

function sanitizeCatalog(input: any): PricingCatalog | null {
  if (!input || !Array.isArray(input.providers)) return null;

  const providers: ProviderMeta[] = [];
  for (const rawProvider of input.providers) {
    if (!rawProvider || typeof rawProvider !== 'object') continue;
    const rawModels = rawProvider.models;
    if (!rawModels || typeof rawModels !== 'object') continue;

    const models: Record<string, ModelPricing> = {};
    for (const [rawKey, rawPricing] of Object.entries(rawModels)) {
      const key = canonicalKey(rawKey);
      if (!key || key === 'error') continue;
      const pricing = sanitizePricing(rawPricing);
      if (pricing) models[key] = pricing;
    }
    if (Object.keys(models).length === 0) continue;

    const name = typeof rawProvider.name === 'string' && rawProvider.name.trim()
      ? rawProvider.name.trim()
      : 'Unknown';
    const nativeCurrency = isCurrency(rawProvider.nativeCurrency)
      ? rawProvider.nativeCurrency
      : isCurrency(rawProvider.currency)
        ? rawProvider.currency
        : 'USD';
    let matchPattern: RegExp;
    try {
      matchPattern = rawProvider.matchPattern instanceof RegExp
        ? rawProvider.matchPattern
        : new RegExp(String(rawProvider.matchPattern || rawProvider.id || name), 'i');
    } catch {
      matchPattern = /$^/;
    }

    const provider: ProviderMeta = {
      name,
      nativeCurrency,
      models,
      matchPattern,
    };
    if (typeof rawProvider.id === 'string' && rawProvider.id) provider.id = rawProvider.id;
    const aliases = sanitizeAliases(rawProvider.aliases);
    if (aliases) provider.aliases = aliases;
    providers.push(provider);
  }

  if (providers.length === 0) return null;
  return {
    schemaVersion: finite(input.schemaVersion) || 2,
    updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : undefined,
    source: typeof input.source === 'string' ? input.source : undefined,
    providers,
    aliases: sanitizeAliases(input.aliases),
    holidays: sanitizeHolidays(input.holidays),
  };
}

interface IndexedModel {
  provider: ProviderMeta;
  key: string;
  pricing: ModelPricing;
}

let activeCatalog: PricingCatalog = { schemaVersion: 2, source: 'none', providers: [] };
let modelIndex = new Map<string, IndexedModel>();
let aliasIndex = new Map<string, string>();
let prefixKeys: string[] = [];
let holidayKeys = new Set<string>(BUILTIN_HOLIDAYS);

function rebuildIndex(): void {
  modelIndex = new Map<string, IndexedModel>();
  aliasIndex = new Map<string, string>();
  prefixKeys = [];
  holidayKeys = new Set<string>(BUILTIN_HOLIDAYS);
  for (const day of activeCatalog.holidays || []) holidayKeys.add(day);

  for (const provider of activeCatalog.providers) {
    for (const [key, pricing] of Object.entries(provider.models)) {
      if (!modelIndex.has(key)) {
        modelIndex.set(key, { provider, key, pricing });
      }
    }
  }

  const addAlias = (from: string, to: string) => {
    const key = canonicalKey(from);
    let target = canonicalKey(to);
    if (!key || !target) return;
    if (!modelIndex.has(target)) target = canonicalKey(target.split('/').pop() || '');
    if (modelIndex.has(target)) aliasIndex.set(key, target);
  };

  for (const [from, to] of Object.entries(activeCatalog.aliases || {})) addAlias(from, to);
  for (const provider of activeCatalog.providers) {
    for (const [from, to] of Object.entries(provider.aliases || {})) addAlias(from, to);
  }

  prefixKeys = Array.from(modelIndex.keys())
    .filter((key) => key.length >= 3)
    .sort((a, b) => b.length - a.length);
}

type PricingCatalogListener = (catalog: PricingCatalog) => void;
const catalogListeners = new Set<PricingCatalogListener>();

/**
 * Subscribe to real catalog changes (models, prices, aliases or holidays).
 * Re-applying an identical catalog does NOT notify, so the daily refresh does
 * not trigger a needless re-price. Returns a disposable handle like a VS Code
 * subscription.
 */
export function onPricingCatalogChange(listener: PricingCatalogListener): { dispose(): void } {
  catalogListeners.add(listener);
  return { dispose: () => { catalogListeners.delete(listener); } };
}

/** True once a remote or cached catalog has been applied. */
export function hasPricingCatalog(): boolean {
  return activeCatalog.providers.length > 0;
}

function catalogFingerprint(catalog: PricingCatalog): string {
  // RegExp match patterns serialise to {} — harmless: equal catalogs always
  // produce equal strings, which is all the change check needs.
  return JSON.stringify({
    providers: catalog.providers,
    aliases: catalog.aliases,
    holidays: catalog.holidays,
  });
}

/** Replace the active catalog (validated remote update or local cache). */
export function setPricingCatalog(catalog: PricingCatalog): boolean {
  const sanitized = sanitizeCatalog(catalog);
  if (!sanitized) {
    console.warn('[TokenMonitor] Pricing catalog rejected: no usable providers');
    return false;
  }
  const before = catalogFingerprint(activeCatalog);
  activeCatalog = sanitized;
  rebuildIndex();
  if (catalogFingerprint(activeCatalog) !== before) {
    for (const listener of Array.from(catalogListeners)) {
      try {
        listener(sanitized);
      } catch (err) {
        console.warn('[TokenMonitor] Pricing catalog listener failed:', err);
      }
    }
  }
  return true;
}

export function getPricingCatalog(): PricingCatalog {
  return activeCatalog;
}

export function getPricingUpdatedAt(): string | undefined {
  return activeCatalog.updatedAt;
}

// Legacy API kept for compatibility with pricing-fetcher / older callers.
export function setCustomProviders(providers: ProviderMeta[] | null): void {
  if (!providers || providers.length === 0) {
    // There is no built-in table any more: clearing the catalog leaves every
    // model unknown until a remote or cached catalog is applied.
    const hadCatalog = hasPricingCatalog();
    activeCatalog = { schemaVersion: 2, source: 'none', providers: [] };
    rebuildIndex();
    if (hadCatalog) {
      for (const listener of Array.from(catalogListeners)) {
        try { listener(activeCatalog); } catch (err) { console.warn('[TokenMonitor] Pricing catalog listener failed:', err); }
      }
    }
    return;
  }
  if (!setPricingCatalog({ schemaVersion: 2, providers })) {
    console.warn('[TokenMonitor] Remote providers rejected');
  }
}

export function getCustomProviders(): ProviderMeta[] | null {
  return activeCatalog.providers;
}

// The catalog starts empty; the extension applies the cached/remote catalog
// at activation. With no catalog, resolvePricing() returns null (unknown price).
rebuildIndex();

// ═══════════════════════════════════════════════════════════════
// Pricing resolution
// ═══════════════════════════════════════════════════════════════

export function autoDetectProvider(modelName: string): ProviderMeta | null {
  const normalized = normalizeModelName(modelName);
  for (const provider of activeCatalog.providers) {
    try {
      if (provider.matchPattern.test(normalized)) return provider;
    } catch { /* invalid regex — skip */ }
  }
  return null;
}

function toResolved(hit: IndexedModel, override?: ModelPricing): ResolvedPricing {
  const pricing = override || hit.pricing;
  const resolved: ResolvedPricing = {
    ...pricing,
    currency: hit.provider.nativeCurrency,
    providerName: hit.provider.name,
    matchedModel: hit.key,
  };
  if (hit.provider.id) resolved.providerId = hit.provider.id;
  return resolved;
}

function isBoundary(char: string): boolean {
  return char === '' || char === '-' || char === '_' || char === '.'
    || char === ':' || char === '@' || char === '/';
}

/**
 * Resolve pricing for a model. Returns null when the model is unknown — callers
 * must display "unknown pricing" instead of inventing a number.
 *
 * Order: custom models → exact alias → exact key → snapshot suffix → longest
 * prefix (provider tables are not used to guess a price).
 */
export function resolvePricing(
  modelName: string,
  customModels: CustomModelConfig[] = [],
): ResolvedPricing | null {
  const normalized = normalizeModelName(modelName);
  const lower = normalized.toLowerCase();

  // 1. User custom models (first match wins)
  for (const cm of customModels) {
    if (!cm.matchPattern) continue;
    try {
      const re = new RegExp(cm.matchPattern, 'i');
      if (!re.test(normalized)) continue;
      const resolved: ResolvedPricing = {
        cacheHit: finite(cm.cacheHit),
        cacheMiss: finite(cm.cacheMiss),
        output: finite(cm.output),
        currency: isCurrency(cm.currency) ? cm.currency : 'USD',
        providerName: cm.name || 'Custom',
        matchedModel: cm.name || cm.matchPattern,
      };
      return resolved;
    } catch { /* invalid regex — skip */ }
  }

  if (!lower) return null;

  // 2. Exact alias
  const aliasTarget = aliasIndex.get(lower) || aliasIndex.get(canonicalKey(lower));
  if (aliasTarget) {
    const hit = modelIndex.get(aliasTarget);
    if (hit) return toResolved(hit);
  }

  // 3. Exact key (also try underscore ↔ dash canonical form)
  const exact = modelIndex.get(lower) || modelIndex.get(canonicalKey(lower));
  if (exact) return toResolved(exact);

  // 4. Strip a dated snapshot suffix, e.g. "-20250514" or "-1017"
  const stripped = lower.replace(/[-_/]?\d{4,8}$/, '');
  if (stripped !== lower) {
    const hit = modelIndex.get(stripped) || modelIndex.get(canonicalKey(stripped));
    if (hit) return toResolved(hit);
  }

  // 5. Longest prefix on a boundary — handles "model-2026-01-01" style names
  for (const key of prefixKeys) {
    if (lower.startsWith(key) && isBoundary(lower.charAt(key.length))) {
      const hit = modelIndex.get(key);
      if (hit) return toResolved(hit);
    }
  }

  return null;
}

// ═══════════════════════════════════════════════════════════════
// Exchange rates
// ═══════════════════════════════════════════════════════════════

/**
 * Where the rates currently in effect came from.
 *  - `remote`  — fetched from the rate API this session
 *  - `cache`   — restored from a previous run's cache file
 *  - `builtin` — the compiled-in DEFAULT_RATES table
 *
 * A rate is *always* in effect (the built-in table is the floor), so the UI
 * must never describe the state as "unknown" — only as less fresh.
 */
export type RatesSource = 'remote' | 'cache' | 'builtin';

let customRates: Record<string, number> = {};
let ratesUpdatedAt = 0;
let ratesSource: RatesSource = 'builtin';

export function setCustomRates(
  rates: Record<string, number>,
  updatedAt?: number,
  source?: RatesSource,
): void {
  const sanitized: Record<string, number> = {};
  if (rates) {
    for (const [k, v] of Object.entries(rates)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) sanitized[k.toUpperCase()] = n;
    }
  }
  customRates = sanitized;
  if (updatedAt) ratesUpdatedAt = updatedAt;
  if (source) ratesSource = source;
}
export function getRatesUpdatedAt(): number { return ratesUpdatedAt; }
export function getRatesSource(): RatesSource { return ratesSource; }

/** True once a real fetched/restored rate table is in effect. */
export function hasFetchedRates(): boolean { return ratesSource !== 'builtin'; }

function getRate(code: string): number {
  const upper = (code || '').toUpperCase();
  const fromCustom = customRates[upper];
  if (fromCustom !== undefined && Number.isFinite(fromCustom) && fromCustom > 0) return fromCustom;
  const fromDefault = DEFAULT_RATES[upper];
  if (fromDefault !== undefined && Number.isFinite(fromDefault) && fromDefault > 0) return fromDefault;
  return 1.0;
}

/**
 * Convert an amount from one currency to another.
 * Same currency → no conversion (zero precision loss).
 */
export function convertCurrency(amount: number, from: Currency, to: Currency): number {
  if (!Number.isFinite(amount)) return 0;
  if (from === to) return amount;
  const usd = amount / getRate(from);
  return usd * getRate(to);
}

// ═══════════════════════════════════════════════════════════════
// Cost calculation
// ═══════════════════════════════════════════════════════════════

export interface CostDetail {
  /** Cost in the provider's native currency */
  amount: number;
  currency: Currency;
  /** False when no pricing entry matched the model */
  known: boolean;
  providerName: string;
  matchedModel: string;
}

export interface UsageTokens {
  inputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens?: number;
  outputTokens: number;
}

/**
 * Aliyun Bailian peak hours (Beijing time): every day 08:00–22:00 is peak,
 * 22:00–08:00 is off-peak. Weekends and holidays are NOT special-cased — Bailian
 * bills them with the same daily window. Verified against
 * https://help.aliyun.com/zh/model-studio/model-pricing (2026-10-21).
 * Unknown timestamps are treated as peak (the conservative, higher price).
 */
export function isBailianOffPeak(timestampMs: number): boolean {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return false;
  const beijing = new Date(timestampMs + 8 * 3600_000);
  const minutes = beijing.getUTCHours() * 60 + beijing.getUTCMinutes();
  return minutes < 8 * 60 || minutes >= 22 * 60;
}

/**
 * DeepSeek official API peak hours (Beijing time): Monday–Friday 09:00–12:00
 * and 14:00–18:00, excluding Chinese statutory holidays. Everything else —
 * weekends, holidays, nights — is off-peak.
 * Unknown timestamps are treated as peak (the conservative, higher price).
 */
export function isDeepSeekOffPeak(timestampMs: number): boolean {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return false;
  const beijing = new Date(timestampMs + 8 * 3600_000);
  const day = beijing.getUTCDay();
  // `toISOString` on the shifted date yields the Beijing calendar day.
  if (holidayKeys.has(beijing.toISOString().slice(0, 10))) return true;
  if (day === 0 || day === 6) return true;
  const minutes = beijing.getUTCHours() * 60 + beijing.getUTCMinutes();
  const peak = (minutes >= 9 * 60 && minutes < 12 * 60)
    || (minutes >= 14 * 60 && minutes < 18 * 60);
  return !peak;
}

/**
 * Calculate the cost of one assistant response. Unknown models return
 * `{ known: false, amount: 0 }` — never a guessed price.
 */
export function calculateCostDetail(
  model: string,
  usage: UsageTokens,
  timestampMs: number = Date.now(),
  customModels: CustomModelConfig[] = [],
): CostDetail {
  const pricing = resolvePricing(model, customModels);
  if (!pricing) {
    return {
      amount: 0,
      currency: 'CNY',
      known: false,
      providerName: 'Unknown',
      matchedModel: '',
    };
  }

  let effective: ModelPricing = pricing;
  // Each channel has its own peak window: Bailian bills 08:00–22:00 every day,
  // the official API bills weekdays 09:00–12:00 / 14:00–18:00. Pick the rule
  // from the resolved provider, then apply the model's off-peak table.
  if (pricing.offPeak) {
    const offPeak = pricing.providerId === 'aliyun-bailian'
      ? isBailianOffPeak(timestampMs)
      : isDeepSeekOffPeak(timestampMs);
    if (offPeak) effective = { ...pricing, ...pricing.offPeak };
  }

  const input = finite(usage.inputTokens);
  const cacheRead = finite(usage.cacheReadTokens);
  const cacheCreation = finite(usage.cacheCreationTokens);
  const output = finite(usage.outputTokens);

  const cacheMissPrice = finite(effective.cacheMiss);
  const cacheHitPrice = finite(effective.cacheHit);
  const cacheWritePrice = effective.cacheWrite === undefined
    ? cacheMissPrice
    : finite(effective.cacheWrite);
  const outputPrice = finite(effective.output);

  const amount = (
    (input / 1_000_000) * cacheMissPrice
    + (cacheRead / 1_000_000) * cacheHitPrice
    + (cacheCreation / 1_000_000) * cacheWritePrice
    + (output / 1_000_000) * outputPrice
  );

  return {
    amount: Number.isFinite(amount) ? amount : 0,
    currency: pricing.currency,
    known: true,
    providerName: pricing.providerName,
    matchedModel: pricing.matchedModel,
  };
}

/** Cost in the provider's native currency (0 when the model is unknown). */
export function calculateCost(
  model: string,
  inputTokens: number,
  cacheReadTokens: number,
  outputTokens: number,
  cacheCreationTokens: number = 0,
  customModels: CustomModelConfig[] = [],
  timestampMs: number = Date.now(),
): number {
  return calculateCostDetail(
    model,
    { inputTokens, cacheReadTokens, cacheCreationTokens, outputTokens },
    timestampMs,
    customModels,
  ).amount;
}

// ═══════════════════════════════════════════════════════════════
// Formatting
// ═══════════════════════════════════════════════════════════════

const CURRENCY_SYMBOLS: Record<string, string> = {
  CNY: '¥', USD: '$', EUR: '€', JPY: '¥', KRW: '₩', GBP: '£',
};

export function formatCost(cost: number, currency: string = 'CNY'): string {
  const symbol = CURRENCY_SYMBOLS[currency] || currency;
  if (!Number.isFinite(cost)) return '—';
  if (cost >= 100)  return `${symbol}${cost.toFixed(2)}`;
  if (cost >= 1)    return `${symbol}${cost.toFixed(3)}`;
  if (cost >= 0.01) return `${symbol}${cost.toFixed(4)}`;
  return `${symbol}${cost.toFixed(5)}`;
}

export function abbreviateTokens(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0';
  if (count < 1000) return String(Math.round(count));
  if (count < 1_000_000) {
    const k = count / 1000;
    return k >= 100 ? `${Math.round(k)}K` : `${k.toFixed(1)}K`;
  }
  const m = count / 1_000_000;
  return m >= 100 ? `${Math.round(m)}M` : `${m.toFixed(1)}M`;
}