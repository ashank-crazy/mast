// A snapshot is "the market as you saw it": the context Mast seals into a
// letter at writing time and captures again at opening time, so the two can
// sit side by side.

import { VISITS_LIST_SIZE } from './rules.js';

/**
 * @param {ReturnType<import('./cmc.js').createCmc>} cmc
 * @param {number[]} assetIds
 * @param {object} [opts]
 * @param {boolean} [opts.full]          everything below (used when sealing and reading letters)
 * @param {boolean} [opts.global]        global metrics: total market cap, BTC dominance
 * @param {boolean} [opts.altseason]     the Altcoin Season Index
 * @param {boolean} [opts.cmc100]        the CMC 100 index
 * @param {boolean} [opts.liquidations]  24h liquidations across derivatives exchanges
 * @param {boolean|number[]} [opts.coinLiquidations]  24h liquidations per coin (true = every asset)
 * @param {boolean|number[]} [opts.performance]  all-time highs (true = every asset)
 * @param {boolean} [opts.attention]     CMC's most-visited list
 * @param {string[]} [opts.sectors]      category ids whose market cap to record
 *
 * The cron passes full=false and asks only for what armed rules watch.
 */
export async function takeSnapshot(
  cmc,
  assetIds,
  {
    full = true,
    global: wantGlobal = full,
    altseason: wantAlt = full,
    cmc100: wantIndex = full,
    liquidations: wantLiq = full,
    coinLiquidations = full,
    performance = full,
    attention = full,
    sectors = [],
  } = {},
) {
  const ids = [...new Set(assetIds.map(Number).filter(Number.isInteger))];
  const before = cmc.log.length;

  // Sequential on purpose: the keyless pool and small plans punish bursts.
  const assets = await cmc.quotes(ids);
  const fng = await cmc.fearGreedLatest();
  const global = wantGlobal ? await cmc.globalMetrics().catch(() => null) : null;
  const altseason = wantAlt ? await cmc.altcoinSeason().catch(() => null) : null;
  const cmc100 = wantIndex ? await cmc.cmc100().catch(() => null) : null;
  const liquidations = wantLiq ? await cmc.liquidations().catch(() => null) : null;

  const liqIds = coinLiquidations === true ? ids : Array.isArray(coinLiquidations) ? coinLiquidations.filter((id) => assets[id]) : [];
  if (liqIds.length) applyCoinLiquidations(assets, liqIds, await cmc.coinLiquidations(liqIds).catch(() => null));

  const athIds = performance === true ? ids : Array.isArray(performance) ? performance.filter((id) => assets[id]) : [];
  if (athIds.length) applyPerformance(assets, await cmc.performance(athIds).catch(() => ({})));

  const visits = attention ? attentionFrom(await cmc.mostVisited(VISITS_LIST_SIZE).catch(() => null)) : null;

  let sectorMap = null;
  if (sectors.length) {
    const all = await cmc.categories().catch(() => null);
    if (all) {
      const want = new Set(sectors.map(String));
      sectorMap = Object.fromEntries(
        all.filter((c) => want.has(String(c.id))).map((c) => [c.id, { name: c.name, market_cap: c.market_cap, num_tokens: c.num_tokens }]),
      );
    }
  }

  return {
    taken_at: new Date().toISOString(),
    fng,
    global,
    altseason,
    cmc100,
    liquidations,
    attention: visits,
    sectors: sectorMap,
    assets,
    postmarks: postmarksSince(cmc, before),
  };
}

/** The most-visited list as stored in a snapshot: every place by id, and the top 10 by name. */
export function attentionFrom(list) {
  if (!list) return null;
  return { period: '24h', size: list.length, positions: Object.fromEntries(list.map((r) => [r.id, r.position])), top: list.slice(0, 10) };
}

/**
 * Merge per-coin liquidations into a snapshot's assets. Every asset asked about
 * gets a \`liq\` key (null when the coin has no derivatives market), so a reading
 * can tell "no liquidations for this coin" from "the call failed" (no key at all).
 */
export function applyCoinLiquidations(assets, ids, byId) {
  if (!byId) return;
  for (const id of ids) if (assets[id]) assets[id].liq = byId[id] ?? null;
}

/** Merge all-time highs into a snapshot's assets. */
export function applyPerformance(assets, perf) {
  for (const [id, p] of Object.entries(perf || {})) {
    if (assets[id] && p.ath) Object.assign(assets[id], { ath: p.ath, ath_at: p.ath_at });
  }
}

/**
 * The sectors Mast offers as rule targets: CMC categories with at least three
 * coins and $100M of market cap, largest first. A category's last_updated is
 * when its definition last changed, not its market data (which is live), so it
 * is no guide to freshness. Several categories hold the same coins under
 * different names; keep the first of each.
 */
export function sectorChoices(categories) {
  const seen = new Set();
  return categories
    .filter((c) => c.market_cap >= 1e8 && c.num_tokens >= 3)
    .sort((a, b) => b.market_cap - a.market_cap)
    .filter((c) => {
      const twin = `${c.num_tokens}:${Math.round(c.market_cap / 1e6)}`;
      if (seen.has(twin)) return false;
      seen.add(twin);
      return true;
    })
    .map(({ id, name, num_tokens, market_cap, market_cap_change }) => ({ id, name: name.trim(), num_tokens, market_cap, market_cap_change }));
}

export function postmarksSince(cmc, before) {
  return cmc.log.slice(before).map(({ endpoint, cmc_timestamp, credit_count, http, keyless, roundtrip_ms }) => ({
    endpoint,
    cmc_timestamp,
    credit_count,
    http,
    keyless,
    roundtrip_ms,
  }));
}

/** Keep only the assets and sectors a pact cares about, so each letter stores its own context. */
export function narrow(snapshot, assetIds, sectorIds = null) {
  const keep = new Set(assetIds.map(String));
  const assets = {};
  for (const [id, a] of Object.entries(snapshot.assets || {})) if (keep.has(String(id))) assets[id] = a;
  let sectors = snapshot.sectors ?? null;
  if (sectors && sectorIds) {
    const want = new Set(sectorIds.map(String));
    sectors = Object.fromEntries(Object.entries(sectors).filter(([id]) => want.has(id)));
  }
  return { ...snapshot, assets, sectors };
}
