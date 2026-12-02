// A snapshot is "the market as you saw it": the context Mast seals into a
// letter at writing time and captures again at opening time, so the two can
// sit side by side.

/**
 * @param {ReturnType<import('./cmc.js').createCmc>} cmc
 * @param {number[]} assetIds
 * @param {{ full?: boolean, global?: boolean, altseason?: boolean }} opts
 *   full=false skips global metrics and the Altcoin Season Index unless `global`
 *   or `altseason` asks for them (the cron tick only pays for what is armed).
 */
export async function takeSnapshot(cmc, assetIds, { full = true, global: wantGlobal = full, altseason: wantAlt = full } = {}) {
  const ids = [...new Set(assetIds.map(Number).filter(Number.isInteger))];
  const before = cmc.log.length;

  // Sequential on purpose: the keyless pool and small plans punish bursts.
  const assets = await cmc.quotes(ids);
  const fng = await cmc.fearGreedLatest();
  let global = null;
  let altseason = null;
  if (wantGlobal) global = await cmc.globalMetrics().catch(() => null);
  if (wantAlt) altseason = await cmc.altcoinSeason().catch(() => null);

  return {
    taken_at: new Date().toISOString(),
    fng,
    global,
    altseason,
    assets,
    postmarks: cmc.log.slice(before).map(({ endpoint, cmc_timestamp, credit_count, http, keyless, roundtrip_ms }) => ({
      endpoint,
      cmc_timestamp,
      credit_count,
      http,
      keyless,
      roundtrip_ms,
    })),
  };
}

/** Keep only the assets a pact cares about, so each letter stores its own context. */
export function narrow(snapshot, assetIds) {
  const keep = new Set(assetIds.map(String));
  const assets = {};
  for (const [id, a] of Object.entries(snapshot.assets || {})) if (keep.has(String(id))) assets[id] = a;
  return { ...snapshot, assets };
}
