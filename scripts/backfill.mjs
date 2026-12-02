// One-time backfill of the CMC 100 index's daily history for rehearsals.
// /v3/index/cmc100-historical returns at most ten points per call, so a year
// takes about 37 calls (37 credits). The Worker serves this file and tops it up
// with the days since; rerun it whenever you like.
//
//   npm run backfill          (needs CMC_API_KEY in the environment or .dev.vars)

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createCmc } from '../src/cmc.js';

function keyFromDevVars() {
  try {
    const line = readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8')
      .split('\n')
      .find((l) => l.startsWith('CMC_API_KEY='));
    return line?.slice('CMC_API_KEY='.length).trim() || undefined;
  } catch {
    return undefined;
  }
}

const key = process.env.CMC_API_KEY || keyFromDevVars();
if (!key) {
  console.error('The backfill needs a CMC_API_KEY (environment or .dev.vars).');
  process.exit(1);
}
const cmc = createCmc({ CMC_API_KEY: key }, { timeoutMs: 30000 });
const DAYS = Number(process.env.BACKFILL_DAYS || 370);
const points = await cmc.cmc100History({ start: new Date(Date.now() - DAYS * 86400000).toISOString(), maxCalls: 45 });

mkdirSync(new URL('../public/data/', import.meta.url), { recursive: true });
writeFileSync(
  new URL('../public/data/cmc100-daily.json', import.meta.url),
  JSON.stringify(
    {
      generated_at: new Date().toISOString(),
      source: 'GET /v3/index/cmc100-historical (interval=daily, count=10, paged by time_start)',
      points,
      postmarks: cmc.log.map(({ endpoint, params, cmc_timestamp, credit_count, http }) => ({
        endpoint,
        time_start: params?.time_start ?? null,
        cmc_timestamp,
        credit_count,
        http,
      })),
    },
    null,
    1,
  ) + '\n',
);
console.log(`${points.length} days, ${points[0]?.day} to ${points.at(-1)?.day}, ${cmc.log.length} calls, ${cmc.log.reduce((n, p) => n + (p.credit_count ?? 0), 0)} credits`);
