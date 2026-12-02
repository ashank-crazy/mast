// Test helpers that need no network and no Cloudflare account:
//
// - replayFetch() answers CoinMarketCap requests with the real responses
//   captured in docs/evidence/ (refresh them with `npm run evidence`), and
//   records every outgoing request, including ntfy and Telegram messages.
// - fakeD1() wraps Node's built-in SQLite in the small slice of the D1 API
//   the Worker uses (prepare/bind/all/first/run/batch), loaded with schema.sql.

import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const evidenceDir = new URL('../../docs/evidence/', import.meta.url);

/** Captured responses keyed by endpoint path, e.g. "/v3/fear-and-greed/latest". */
export const EVIDENCE = Object.fromEntries(
  readdirSync(evidenceDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const e = JSON.parse(readFileSync(new URL(f, evidenceDir), 'utf8'));
      return [new URL(e.request.url).pathname, e];
    }),
);

export const raw = (endpoint) => EVIDENCE[endpoint].response;

export function replayFetch() {
  const calls = [];
  async function fetchImpl(url, init = {}) {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/public-api/, '');
    calls.push({ host: u.host, path, init });
    if (u.host === 'ntfy.sh') return new Response('{"id":"test"}', { status: 200 });
    if (u.host === 'api.telegram.org') {
      const result = path.endsWith('/getMe') ? { id: 1, is_bot: true, username: 'MastTestBot' } : { message_id: 1 };
      return new Response(JSON.stringify({ ok: true, result }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    const e = EVIDENCE[path];
    if (!e) {
      return new Response(JSON.stringify({ status: { error_code: 404, error_message: `No captured response for ${path}` } }), { status: 404 });
    }
    return new Response(JSON.stringify(e.response), { status: e.http, headers: { 'content-type': 'application/json' } });
  }
  fetchImpl.calls = calls;
  fetchImpl.cmcPaths = () => calls.filter((c) => c.host === 'pro-api.coinmarketcap.com').map((c) => c.path);
  return fetchImpl;
}

export function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8'));
  const statement = (sql, params = []) => ({
    bind: (...p) => statement(sql, p),
    all: async () => ({ results: db.prepare(sql).all(...params) }),
    first: async () => db.prepare(sql).get(...params) ?? null,
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...params).changes) } }),
  });
  return {
    sqlite: db,
    prepare: (sql) => statement(sql),
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const s of statements) out.push(await s.run());
        db.exec('COMMIT');
        return out;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
  };
}
