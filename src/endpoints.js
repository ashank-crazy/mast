// One small call per endpoint in public/shared/endpoints.js, through the same
// client methods the features use. `npm run evidence` captures them to
// docs/evidence/, and /api/endpoints runs them as a live check for the judges
// page (at most once every 30 minutes, about 20 credits).

export { ENDPOINTS } from '../public/shared/endpoints.js';
import { ENDPOINTS } from '../public/shared/endpoints.js';

const ago = (d) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);

export const PROBES = {
  '/v3/cryptocurrency/quotes/latest': (cmc) => cmc.quotes([1, 1027]),
  '/v3/cryptocurrency/listings/latest': (cmc) => cmc.listings(5),
  '/v3/fear-and-greed/latest': (cmc) => cmc.fearGreedLatest(),
  '/v3/fear-and-greed/historical': (cmc) => cmc.fearGreedHistory(5),
  '/v1/global-metrics/quotes/latest': (cmc) => cmc.globalMetrics(),
  '/v1/global-metrics/quotes/historical': (cmc) => cmc.globalHistory({ start: ago(6), end: ago(0) }),
  '/v1/altcoin-season-index/latest': (cmc) => cmc.altcoinSeason(),
  '/v1/altcoin-season-index/historical': (cmc) => cmc.altseasonHistory('7d'),
  '/v3/index/cmc100-latest': (cmc) => cmc.cmc100(),
  '/v3/index/cmc100-historical': (cmc) => cmc.cmc100History({ start: new Date(Date.now() - 12 * 86400000).toISOString(), maxCalls: 1 }),
  '/v5/derivatives/liquidations/quotes/latest': (cmc) => cmc.liquidations(),
  '/v5/derivatives/liquidations/cryptocurrency/list/latest': (cmc) => cmc.coinLiquidations([1]),
  '/v2/cryptocurrency/ohlcv/latest': (cmc) => cmc.ohlcvLatest([1, 1027]),
  '/v2/cryptocurrency/ohlcv/historical': (cmc) => cmc.ohlcvHistory([1, 1027], { start: ago(6), end: ago(0) }),
  '/v2/cryptocurrency/quotes/historical': (cmc) => cmc.history(1, { start: ago(5), end: ago(0), interval: 'daily' }),
  '/v2/cryptocurrency/price-performance-stats/latest': (cmc) => cmc.performance([1, 1027]),
  '/v1/cryptocurrency/trending/most-visited': (cmc) => cmc.mostVisited(50),
  '/v1/cryptocurrency/categories': (cmc) => cmc.categories(500),
  '/v2/cryptocurrency/info': (cmc) => cmc.info([1, 1027]),
  '/v1/key/info': (cmc) => cmc.keyInfo(),
};

/**
 * Call every endpoint once, in order, and report how each answered:
 * [{ path, http, credits, cmc_timestamp, ms, error }]. Never throws.
 */
export async function checkEndpoints(cmc, { pause = 0 } = {}) {
  const results = [];
  for (const { path } of ENDPOINTS) {
    const before = cmc.log.length;
    let thrown = null;
    try {
      await PROBES[path](cmc);
    } catch (err) {
      thrown = err.message;
    }
    const entry = cmc.log.slice(before).find((l) => l.endpoint === path) ?? cmc.log[before] ?? null;
    results.push({
      path,
      http: entry?.http ?? 0,
      credits: entry?.credit_count ?? null,
      cmc_timestamp: entry?.cmc_timestamp ?? null,
      ms: entry?.roundtrip_ms ?? null,
      error: entry?.error ?? thrown,
    });
    if (pause) await new Promise((r) => setTimeout(r, pause));
  }
  return results;
}
