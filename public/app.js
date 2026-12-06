// Mast front end. No framework: a small router, template strings and
// hand-drawn SVG. Every user-written string goes through esc().

import {
  KINDS,
  ACTIONS,
  METRICS,
  UNLISTED,
  VISITS_LIST_SIZE,
  belowAth,
  compactUsd,
  directionOf,
  fngLabel,
  formatMetric,
  isCrossed,
  lineOf,
  metricValue,
  usd,
} from '/shared/rules.js';
import { ENDPOINTS } from '/shared/endpoints.js';

const app = document.getElementById('app');

// ---------------------------------------------------------------- helpers

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const pct = (x, digits = 1) => {
  if (x === null || x === undefined || Number.isNaN(x)) return '—';
  const r = Number(x.toFixed(digits)) || 0; // never "-0.0%"
  return `${r >= 0 ? '+' : ''}${r.toFixed(digits)}%`;
};
const signClass = (x) => (x > 0 ? 'up' : x < 0 ? 'down' : '');
const big = (n) => {
  if (n === null || n === undefined) return '—';
  const abs = Math.abs(n);
  if (abs >= 1e12) return `$${(n / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  return usd(n);
};
/** A signed change with one decimal, never "-0.0". */
const signed1 = (x) => { const t = (Math.abs(x) < 0.05 ? 0 : x).toFixed(1); return (Number(t) >= 0 ? '+' : '') + t; };
const when = (iso, opts = { dateStyle: 'medium', timeStyle: 'short' }) =>
  iso ? new Date(iso).toLocaleString(undefined, opts) : '—';
const day = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const isoDay = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);

const FNG_COLORS = [
  [25, 'var(--fear)'],
  [45, 'var(--fear-2)'],
  [55, 'var(--neutral)'],
  [75, 'var(--greed-2)'],
  [101, 'var(--greed)'],
];
const fngColor = (v) => (FNG_COLORS.find(([max]) => v < max) ?? FNG_COLORS[4])[1];

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// Coin logos come with the asset list (from CMC's /v2/cryptocurrency/info).
const LOGOS = new Map();
let assetsPromise = null;
const loadAssets = () =>
  (assetsPromise ??= api('/api/assets')
    .then((list) => {
      for (const a of list) if (a.logo) LOGOS.set(a.id, a.logo);
      return list;
    })
    .catch((e) => ((assetsPromise = null), Promise.reject(e))));
const coinImg = (id) =>
  LOGOS.has(Number(id)) ? `<img class="coin" src="${esc(LOGOS.get(Number(id)))}" alt="" width="18" height="18" loading="lazy" decoding="async"/>` : '';
const assetLabel = (a) => `${a.symbol} · ${a.name}`;
function resolveAsset(assets, text) {
  const t = String(text || '').trim();
  if (!t) return null;
  return (
    assets.find((a) => assetLabel(a) === t) ??
    assets.find((a) => a.symbol.toLowerCase() === t.toLowerCase()) ??
    assets.find((a) => a.name.toLowerCase() === t.toLowerCase()) ??
    null
  );
}
const assetDatalist = (assets) =>
  `<datalist id="asset-list">${assets.map((a) => `<option value="${esc(assetLabel(a))}"></option>`).join('')}</datalist>`;

function errorBox(err) {
  return `<div class="error" role="alert">${esc(err.message || err)}</div>`;
}

// ---------------------------------------------------------------- pieces

function gauge(value, label) {
  const R = 78;
  const pt = (v, r = R) => {
    const t = Math.PI * (1 - v / 100);
    return [100 + r * Math.cos(t), 100 - r * Math.sin(t)].map((n) => n.toFixed(2));
  };
  const bands = [0, 25, 45, 55, 75, 100];
  const arcs = bands
    .slice(0, -1)
    .map((v, i) => {
      const [x1, y1] = pt(v + 0.6);
      const [x2, y2] = pt(bands[i + 1] - 0.6);
      return `<path d="M${x1} ${y1} A${R} ${R} 0 0 1 ${x2} ${y2}" stroke="${fngColor(v + 1)}" stroke-width="14" fill="none" stroke-linecap="butt" opacity="0.9"/>`;
    })
    .join('');
  const [mx, my] = pt(value);
  return `<svg class="gauge" viewBox="0 0 200 118" role="img" aria-label="Fear and Greed index ${value} of 100, ${esc(label)}">
    ${arcs}
    <circle cx="${mx}" cy="${my}" r="9" fill="var(--night)" stroke="var(--foam)" stroke-width="3"/>
    <text class="val" x="100" y="92" text-anchor="middle">${value}</text>
    <text class="lbl" x="100" y="112" text-anchor="middle">${esc(label)}</text>
  </svg>`;
}

function moodLine(v) {
  if (v <= 25) return 'Extreme fear. If you wrote a letter on a calmer day, this is the day it was written for.';
  if (v <= 45) return 'Fear. Prices are falling faster than plans are being made.';
  if (v < 55) return 'Neutral. A calm day — the best kind for writing rules.';
  if (v < 75) return 'Greed. Write down what you will do when it turns.';
  return 'Extreme greed. The letter your future self will need is easiest to write today.';
}

function postmarksTable(postmarks = []) {
  if (!postmarks.length) return '<p class="muted">No calls recorded.</p>';
  return `<div class="table-scroll"><table class="pm-table">
    <thead><tr><th>Endpoint</th><th>CMC timestamp</th><th>Credits</th><th>HTTP</th><th>Access</th></tr></thead>
    <tbody>${postmarks
      .map(
        (p) => `<tr><td>${esc(p.endpoint)}</td><td>${esc(p.cmc_timestamp ?? '—')}</td><td>${esc(p.credit_count ?? '—')}</td><td>${esc(p.http)}</td><td>${p.keyless ? 'keyless' : 'API key'}</td></tr>`,
      )
      .join('')}</tbody></table></div>`;
}

const statTile = (k, v, sub = '', cls = '') => `<div class="stat"><div class="k">${k}</div><div class="v ${cls}">${v}</div><div class="s">${sub}</div></div>`;

let studyPromise = null;
const loadStudy = () => (studyPromise ??= fetch('/data/study.json').then((r) => (r.ok ? r.json() : null)).catch(() => null));
const creditsOf = (study) => study.postmarks.reduce((n, p) => n + (p.credit_count ?? 0), 0);

function thenNowRow(label, thenHtml, nowHtml, icon = '') {
  return { label, thenHtml, nowHtml, icon };
}

/** Side-by-side: the market you sealed the letter in, and the market you are reading it in. */
function thenNow(sealed, now, { thenTitle = 'Then', nowTitle = 'Now', thenWhen, nowWhen } = {}) {
  const rows = [];
  if (sealed.fng && now.fng) {
    const d = now.fng.value - sealed.fng.value;
    rows.push(
      thenNowRow(
        'Fear & Greed',
        `<div class="v" style="color:${fngColor(sealed.fng.value)}">${sealed.fng.value}</div><div class="mood">${esc(fngLabel(sealed.fng.value))}</div>`,
        `<div class="v" style="color:${fngColor(now.fng.value)}">${now.fng.value}<small class="${signClass(d)}">${d >= 0 ? '+' : ''}${d}</small></div><div class="mood">${esc(fngLabel(now.fng.value))}</div>`,
      ),
    );
  }
  for (const [id, a] of Object.entries(sealed.assets || {})) {
    const b = now.assets?.[id];
    if (!b) continue;
    const ch = (b.price / a.price - 1) * 100;
    rows.push(
      thenNowRow(
        `${a.symbol} price`,
        `<div class="v">${usd(a.price)}</div><div class="mood">${pct(a.pct_30d)} over the 30 days before</div>`,
        `<div class="v">${usd(b.price)}<small class="${signClass(ch)}">${pct(ch)}</small></div><div class="mood">since you wrote it</div>`,
        coinImg(id),
      ),
    );
  }
  for (const [id, a] of Object.entries(sealed.assets || {})) {
    const b = now.assets?.[id];
    const then = belowAth(a.price, a.ath);
    const nowBelow = belowAth(b?.price, b?.ath ?? a.ath);
    if (then == null || nowBelow == null) continue;
    const d = nowBelow - then;
    rows.push(
      thenNowRow(
        `${a.symbol} under its all-time high`,
        `<div class="v">${then.toFixed(1)}%</div><div class="mood">high ${usd(a.ath)}</div>`,
        `<div class="v">${nowBelow.toFixed(1)}%<small class="${signClass(-d)}">${signed1(d)} pts</small></div><div class="mood">${b?.ath && b.ath > a.ath ? `new high ${usd(b.ath)}` : 'CMC price performance stats'}</div>`,
      ),
    );
  }
  for (const [id, a] of Object.entries(sealed.assets || {})) {
    const l0 = a.liq;
    const l1 = now.assets?.[id]?.liq;
    if (l0?.total_24h == null || l1?.total_24h == null) continue;
    const longs = (l) => (l.long_24h != null && l.total_24h ? `${Math.round((l.long_24h / l.total_24h) * 100)}% longs` : '');
    rows.push(
      thenNowRow(
        `${a.symbol} liquidated, 24h`,
        `<div class="v">${compactUsd(l0.total_24h)}</div><div class="mood">${longs(l0)}</div>`,
        `<div class="v">${compactUsd(l1.total_24h)}</div><div class="mood">${longs(l1)}</div>`,
        coinImg(id),
      ),
    );
  }
  if (sealed.attention && now.attention) {
    for (const [id, a] of Object.entries(sealed.assets || {})) {
      const then = sealed.attention.positions?.[id] ?? UNLISTED;
      const nowPos = now.attention.positions?.[id] ?? UNLISTED;
      if (then >= UNLISTED && nowPos >= UNLISTED) continue;
      rows.push(
        thenNowRow(
          `${a.symbol} on CMC’s most-visited list`,
          `<div class="v">${placeText(then)}</div>`,
          `<div class="v">${placeText(nowPos)}</div><div class="mood">${now.attention.top?.slice(0, 3).map((t) => esc(t.symbol)).join(' · ') || ''} lead it now</div>`,
        ),
      );
    }
  }
  for (const [id, x] of Object.entries(sealed.sectors || {})) {
    const y = now.sectors?.[id];
    if (!y) continue;
    const ch = (y.market_cap / x.market_cap - 1) * 100;
    rows.push(
      thenNowRow(
        `${x.name} sector`,
        `<div class="v">${compactUsd(x.market_cap)}</div><div class="mood">${x.num_tokens} coins</div>`,
        `<div class="v">${compactUsd(y.market_cap)}<small class="${signClass(ch)}">${pct(ch)}</small></div>`,
      ),
    );
  }
  if (sealed.global && now.global) {
    const ch = (now.global.total_market_cap / sealed.global.total_market_cap - 1) * 100;
    rows.push(
      thenNowRow(
        'Total crypto market cap',
        `<div class="v">${big(sealed.global.total_market_cap)}</div>`,
        `<div class="v">${big(now.global.total_market_cap)}<small class="${signClass(ch)}">${pct(ch)}</small></div>`,
      ),
    );
    const dd = now.global.btc_dominance - sealed.global.btc_dominance;
    rows.push(
      thenNowRow(
        'Bitcoin dominance',
        `<div class="v">${sealed.global.btc_dominance?.toFixed(1)}%</div>`,
        `<div class="v">${now.global.btc_dominance?.toFixed(1)}%<small>${signed1(dd)} pts</small></div>`,
      ),
    );
  }
  if (sealed.cmc100 && now.cmc100) {
    const ch = (now.cmc100.value / sealed.cmc100.value - 1) * 100;
    rows.push(
      thenNowRow(
        'CMC 100 index',
        `<div class="v">${formatMetric('cmc100', sealed.cmc100.value)}</div>`,
        `<div class="v">${formatMetric('cmc100', now.cmc100.value)}<small class="${signClass(ch)}">${pct(ch)}</small></div>`,
      ),
    );
  }
  if (sealed.liquidations?.total_24h != null && now.liquidations?.total_24h != null) {
    const l = now.liquidations;
    rows.push(
      thenNowRow(
        'Liquidated in 24 hours',
        `<div class="v">${compactUsd(sealed.liquidations.total_24h)}</div>`,
        `<div class="v">${compactUsd(l.total_24h)}</div><div class="mood">${l.long_24h != null ? `${Math.round((l.long_24h / l.total_24h) * 100)}% of it longs` : ''}</div>`,
      ),
    );
  }
  if (sealed.altseason && now.altseason) {
    rows.push(
      thenNowRow(
        'Altcoin Season Index',
        `<div class="v">${sealed.altseason.value}</div>`,
        `<div class="v">${now.altseason.value}</div>`,
      ),
    );
  }
  const col = (title, cls, whenText, key) => `<section>
      <h3 class="${cls}">${esc(title)}</h3>
      <div class="when">${esc(whenText)}</div>
      ${rows.map((r) => `<div class="tn-row"><div class="k">${r.icon}${esc(r.label)}</div>${r[key]}</div>`).join('')}
    </section>`;
  return `<div class="then-now">${col(thenTitle, 'then-h', thenWhen, 'thenHtml')}${col(nowTitle, 'now-h', nowWhen, 'nowHtml')}</div>`;
}

// ---------------------------------------------------------------- views

async function viewHome() {
  app.innerHTML = `
    <section class="hero">
      <div class="hero-top">
        <p class="eyebrow">Letters to your future self · opened by the market</p>
        <h1>Write your rules while you're calm. <em>Read them when you're not.</em></h1>
      </div>
      <div></div>
      <div class="hero-bottom">
        <div>
          <p class="lede">Mast seals your plan with today's market, postmarked by CoinMarketCap, and hands it back the moment the market crosses the line you drew. That's the moment you'd otherwise forget it.</p>
          <div class="btn-row">
            <a class="btn" href="/write" data-link>Write a letter</a>
            <a class="btn ghost" href="/rehearse" data-link>Would a letter have saved you last time?</a>
          </div>
          <p class="hero-links" id="hero-links"><a href="/write?template=testdrive" data-link>Take a test drive: a letter that opens within the hour</a><span aria-hidden="true">·</span><a href="/judges" data-link>Judging? Mast in three minutes</a></p>
        </div>
        <aside class="paper today" id="today"><div class="skeleton" style="padding:20px 0">Reading the market</div></aside>
      </div>
    </section>

    <div class="section-title"><p class="eyebrow">How it works</p><h2>Three moves. <em>One of them is yours.</em></h2></div>
    <section class="steps">
      <div class="paper step"><span class="n">I · Seal</span><h3>Draw your lines</h3><p>“If BTC drops 25% from here, I hold and buy $200.” Add why you own it and what would actually prove you wrong.</p></div>
      <div class="paper step"><span class="n">II · Wait</span><h3>Mast keeps watch</h3><p>Every five minutes it checks your lines against live CoinMarketCap prices and the Fear &amp; Greed index. You don't have to.</p></div>
      <div class="paper step"><span class="n">III · Open</span><h3>Hear yourself out</h3><p>When a line is crossed, your phone buzzes and the letter opens beside the market you wrote it in. Then you decide, and mark whether you kept your word.</p></div>
    </section>

    <div id="study-home"></div>

    ${(() => {
      const mine = rememberedLetters();
      return mine.length
        ? `<section class="paper" style="margin-top:28px"><p class="eyebrow">Letters you wrote on this device</p><ul class="rules-list">${mine
            .slice(0, 8)
            .map((l) => `<li><a href="/p/${esc(l.id)}" data-link>Letter sealed ${esc(when(l.at))}</a></li>`)
            .join('')}</ul></section>`
        : '';
    })()}

    <section class="band">
      <div class="band-copy">
        <p class="quote">Ulysses had his crew tie him to the mast so he could hear the sirens <em>without steering onto the rocks.</em> Mast is the rope. It never trades and never touches your keys; it only hands you back your own words.<cite>After Homer, Odyssey XII</cite></p>
        <div class="counts" id="counts"></div>
      </div>
    </section>`;

  try {
    const [m] = await Promise.all([api('/api/market'), loadAssets().catch(() => null)]);
    const btc = m.assets?.[1];
    const eth = m.assets?.[1027];
    document.getElementById('today').innerHTML = `
      <div class="stamp-head"><span class="eyebrow" style="margin:0">The sea right now</span><span class="mono muted" style="font-size:12px">${esc(when(m.taken_at))}</span></div>
      <div class="gauge-wrap">${gauge(m.fng.value, m.fng.classification || m.fng_label)}<p class="mood-line">${esc(moodLine(m.fng.value))}</p></div>
      <dl class="kv">
        ${btc ? `<div><dt>${coinImg(1)}BTC</dt><dd>${usd(btc.price)}<small class="${signClass(btc.pct_30d)}">${pct(btc.pct_30d)} 30d</small></dd></div>` : ''}
        ${eth ? `<div><dt>${coinImg(1027)}ETH</dt><dd>${usd(eth.price)}<small class="${signClass(eth.pct_30d)}">${pct(eth.pct_30d)} 30d</small></dd></div>` : ''}
        ${m.global ? `<div><dt>Total market cap</dt><dd>${big(m.global.total_market_cap)}</dd></div><div><dt>BTC dominance</dt><dd>${m.global.btc_dominance?.toFixed(1)}%</dd></div>` : ''}
        ${btc?.ath ? `<div><dt>BTC under its high</dt><dd>${belowAth(btc.price, btc.ath).toFixed(1)}%<small>${usd(btc.ath)}</small></dd></div>` : ''}
        ${m.altseason ? `<div><dt>Altcoin Season</dt><dd>${m.altseason.value}<small>of 100</small></dd></div>` : ''}
        ${m.cmc100 ? `<div><dt>CMC 100</dt><dd>${formatMetric('cmc100', m.cmc100.value)}<small class="${signClass(m.cmc100.pct_24h)}">${pct(m.cmc100.pct_24h)} 24h</small></dd></div>` : ''}
        ${m.liquidations?.total_24h != null ? `<div><dt>Liquidated, 24h</dt><dd>${compactUsd(m.liquidations.total_24h)}<small>${Math.round((m.liquidations.long_24h / m.liquidations.total_24h) * 100)}% longs</small></dd></div>` : ''}
        ${m.attention?.top?.length ? `<div class="wide"><dt>Most visited on CMC, 24h</dt><dd class="visited">${m.attention.top.slice(0, 5).map((t) => esc(t.symbol)).join(' · ')}</dd></div>` : ''}
      </dl>
      <p class="postmark-line">Postmarked by CoinMarketCap · ${m.postmarks.length} live calls · ${m.keyless ? 'keyless API' : 'Pro API key'} · <a href="/receipts" data-link>receipts</a></p>`;
    if (m.sample) {
      document.getElementById('hero-links').insertAdjacentHTML(
        'afterbegin',
        `<a href="/p/${esc(m.sample)}" data-link>See a letter the market opened</a><span aria-hidden="true">·</span>`,
      );
    }
    const s = m.stats || {};
    document.getElementById('counts').innerHTML = `<span><b>${s.sealed ?? 0}</b>letters sealed</span><span><b>${s.opened ?? 0}</b>opened by the market</span><span><b>${s.kept ?? 0}</b>promises kept</span><span><b>${s.broke ?? 0}</b>broken</span>`;
  } catch (err) {
    document.getElementById('today').innerHTML = errorBox(err);
  }

  const study = await loadStudy();
  const el = document.getElementById('study-home');
  if (!study || !el) return;
  const S = study.summary;
  el.innerHTML = `
    <div class="section-title"><p class="eyebrow">What the past year says</p><h2>${S.opened} of the ${S.coins} largest coins fell 20% from their high. <em>Half of them within ${S.median_days_waited} days.</em></h2></div>
    <section class="stats study-stats">
      ${statTile('Median wait', `${S.median_days_waited} days`, 'from the year’s highest close to a 20% drop')}
      ${statTile('Landed on a fearful day', `${S.fng.fearful_at_open} of ${S.fng.with_reading}`, `Fear &amp; Greed read fear that day (median ${S.fng.median_at_open})`)}
      ${statTile('Lower still 90 days on', `${S.after.lower_d90} of ${S.after.with_d90}`, `median ${pct(S.after.median_d90 * 100)} from the drop`, 'down')}
      ${statTile('Back to the high', `${S.after.recovered} of ${S.opened}`, `by ${day(study.window.end)}`)}
    </section>
    <p class="lede study-lede">The moment comes, it comes fast, and it lands on a day that feels bad. And this year, “just hold” was mostly the wrong answer. That is the case for deciding before: hold, trim or sell, decide it while you are calm.</p>
    <p class="postmark-line">Replayed from CoinMarketCap’s daily OHLCV and Fear &amp; Greed history for ${esc(study.universe)}, ${day(study.window.start)} to ${day(study.window.end)} · ${study.postmarks.length} API calls, ${creditsOf(study)} credits · <a href="/rehearse#study" data-link>every coin</a> · <a href="/data/study.json">study.json</a></p>`;
}

// ----- write

// Rehearsals replay what CMC keeps daily history for: prices (OHLCV), Fear &
// Greed, Bitcoin dominance and the CMC 100 for a year, Altcoin Season for 90 days.
const REHEARSE_KINDS = [
  'drop_pct',
  'price_below',
  'rise_pct',
  'price_above',
  'cmc100_drop_pct',
  'cmc100_rise_pct',
  'fng_at_most',
  'fng_at_least',
  'alt_at_least',
  'alt_at_most',
  'dom_above',
  'dom_below',
];
const REHEARSE_DEFAULTS = { drop_pct: 20, rise_pct: 30, fng_at_most: 20, fng_at_least: 75, alt_at_least: 75, alt_at_most: 25, dom_above: 62, dom_below: 55, cmc100_drop_pct: 20, cmc100_rise_pct: 20 };
const HISTORY_SOURCE = {
  altseason: '<span class="mono">/v1/altcoin-season-index/historical</span> (CMC keeps 90 days)',
  btc_dom: '<span class="mono">/v1/global-metrics/quotes/historical</span>',
  cmc100: '<span class="mono">/v3/index/cmc100-historical</span>',
};
const KIND_GROUPS = [
  ['A coin’s price', ['drop_pct', 'price_below', 'rise_pct', 'price_above']],
  ['A coin on CoinMarketCap', ['ath_drawdown', 'coin_liq_above', 'visited_top']],
  ['A sector', ['sector_drop_pct', 'sector_rise_pct']],
  ['The whole market', ['cmc100_drop_pct', 'cmc100_rise_pct', 'liq_above', 'fng_at_most', 'fng_at_least', 'alt_at_least', 'alt_at_most', 'dom_above', 'dom_below']],
];
const KIND_TEXT = {
  drop_pct: 'drops by (%)',
  price_below: 'falls below ($)',
  rise_pct: 'rises by (%)',
  price_above: 'rises above ($)',
  ath_drawdown: 'falls under its ATH by (%)',
  visited_top: 'enters most-visited top (N)',
  coin_liq_above: 'liquidations in 24h reach ($)',
  sector_drop_pct: 'sector drops by (%)',
  sector_rise_pct: 'sector rises by (%)',
  fng_at_most: 'Fear & Greed ≤',
  fng_at_least: 'Fear & Greed ≥',
  alt_at_least: 'Altcoin Season ≥',
  alt_at_most: 'Altcoin Season ≤',
  dom_above: 'BTC dominance above (%)',
  dom_below: 'BTC dominance below (%)',
  cmc100_drop_pct: 'CMC 100 drops by (%)',
  cmc100_rise_pct: 'CMC 100 rises by (%)',
  liq_above: '24h liquidations reach ($)',
};
const kindOptions = (selected, only = null) =>
  KIND_GROUPS.map(([label, kinds]) => [label, only ? kinds.filter((k) => only.includes(k)) : kinds])
    .filter(([, kinds]) => kinds.length)
    .map(
    ([label, kinds]) =>
      `<optgroup label="${esc(label)}">${kinds.map((k) => `<option value="${k}" ${k === selected ? 'selected' : ''}>${esc(KIND_TEXT[k])}</option>`).join('')}</optgroup>`,
  ).join('');

// Sectors people recognise, tried in order when a sector rule needs a default.
const FAMILIAR_SECTORS = ['Memes', 'Layer 1', 'Decentralized Finance (DeFi)', 'DeFi', 'AI Big Data', 'Layer 2'];

function roundNice(n) {
  if (!n) return n;
  const mag = 10 ** Math.floor(Math.log10(n) - 1);
  return Math.round(n / mag) * mag;
}

/** A sensible first line for a rule, from today's reading. `ctx` carries { below, position, liq } for ATH, most-visited and liquidation rules. */
function defaultThreshold(kind, price, fng, market = null, ctx = {}) {
  const alt = metricValue(market, 'altseason') ?? 50;
  const dom = metricValue(market, 'btc_dom') ?? 55;
  switch (kind) {
    case 'ath_drawdown': // the next round 5% further under the high than today
      return ctx.below == null ? 50 : Math.min(95, Math.ceil((ctx.below + 5) / 5) * 5);
    case 'visited_top': {
      const pos = ctx.position ?? UNLISTED;
      return pos > 10 ? 10 : Math.max(1, pos - 1);
    }
    case 'coin_liq_above': // a flush: two and a half times the last 24 hours
      return ctx.liq ? roundNice(ctx.liq * 2.5) : 5e8;
    case 'sector_drop_pct':
      return 15;
    case 'sector_rise_pct':
      return 25;
    case 'cmc100_drop_pct':
      return 20;
    case 'cmc100_rise_pct':
      return 25;
    case 'liq_above': {
      // Capitulation days run into billions; start at $1B, or above today's reading.
      const liq = metricValue(market, 'liq_24h') ?? 0;
      return liq < 5e8 ? 1e9 : roundNice(liq * 2);
    }
    case 'drop_pct':
      return 20;
    case 'rise_pct':
      return 50;
    case 'price_below':
      return roundNice(price * 0.85);
    case 'price_above':
      return roundNice(price * 1.3);
    case 'fng_at_most':
      return Math.max(1, Math.min(20, fng - 4));
    case 'fng_at_least':
      return Math.min(100, Math.max(75, fng + 10));
    case 'alt_at_least': // CMC calls 75 and above "Altcoin Season"
      return alt < 75 ? 75 : Math.min(100, alt + 5);
    case 'alt_at_most': // and 25 and below "Bitcoin Season"
      return alt > 25 ? 25 : Math.max(1, alt - 5);
    case 'dom_above':
      return Math.min(99, Math.round(dom + 3));
    case 'dom_below':
      return Math.max(1, Math.round(dom - 3));
    default:
      return 10;
  }
}

function randomTopic() {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789';
  return 'mast-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => a[b % a.length]).join('');
}

/** Starting points for a letter. Lines are computed from today's CoinMarketCap reading. */
const TEMPLATES = {
  panic: {
    label: 'Panic letter',
    hint: 'For the day the market falls apart: a deep drop, and Fear & Greed near the floor.',
    rules: ({ btc, fng, market }) => [
      { asset_id: btc.id, kind: 'drop_pct', threshold: 25, action: 'hold', action_note: 'Re-read why I own it first.' },
      { asset_id: btc.id, kind: 'fng_at_most', threshold: defaultThreshold('fng_at_most', 0, fng, market), action: 'buy', action_note: 'Once, $100, from savings.' },
    ],
    placeholders: {
      why: 'I own BTC for the next cycle, not the next month. I sized it so a 50% fall would hurt but not change my life…',
      wrong: 'If I need this money within two years. Not the price, and not a headline.',
      note: 'You will feel like this time is different. You felt that last time too.',
    },
  },
  euphoria: {
    label: 'Euphoria letter',
    hint: 'For the day everything is up: a big rise, Fear & Greed in greed, and altcoins running.',
    rules: ({ btc, fng, market }) => [
      { asset_id: btc.id, kind: 'rise_pct', threshold: 40, action: 'sell', action_note: 'Sell 10%. Not more, not less.' },
      { asset_id: btc.id, kind: 'fng_at_least', threshold: Math.max(80, defaultThreshold('fng_at_least', 0, fng, market)), action: 'wait', action_note: 'No new buys for 72 hours.' },
      { asset_id: btc.id, kind: 'alt_at_least', threshold: defaultThreshold('alt_at_least', 0, fng, market), action: 'review', action_note: 'List what I bought this month and why.' },
    ],
    placeholders: {
      why: 'I set a target when I bought: take some profit on the way up, so I never have to guess at the top…',
      wrong: 'If I catch myself buying something because it went up, not because I understand it.',
      note: 'Everyone around you is a genius right now. You decided this when you were calm.',
    },
  },
  testdrive: {
    label: 'Test drive',
    hint: 'Lines a hair above and below BTC and ETH, measured from the price at the moment you seal, so the market opens this letter soon, usually within the hour. Bookmark the link it gives you.',
    // Percentage rules are anchored to the sealing price, so a line this close can
    // never be crossed already, however much the price moves while you read this.
    rules: ({ btc, eth }) => [
      { asset_id: btc.id, kind: 'rise_pct', threshold: 0.15, action: 'review', action_note: 'Test drive.' },
      { asset_id: btc.id, kind: 'drop_pct', threshold: 0.15, action: 'review', action_note: 'Test drive.' },
      ...(eth
        ? [
            { asset_id: eth.id, kind: 'rise_pct', threshold: 0.2, action: 'review', action_note: 'Test drive.' },
            { asset_id: eth.id, kind: 'drop_pct', threshold: 0.2, action: 'review', action_note: 'Test drive.' },
          ]
        : []),
    ],
    values: {
      signer: 'A test driver',
      why: 'I am trying Mast. I drew lines a hair above and below today’s prices so this letter opens within the hour.',
      note: 'If you are reading this, a live CoinMarketCap price crossed one of your lines and Mast opened the letter for you. The two columns above are the market you wrote in and the market you are reading in.',
      cooling: '10',
    },
  },
};

async function viewWrite() {
  app.innerHTML = '<div class="skeleton">Fetching today\'s market from CoinMarketCap…</div>';
  let assets, market;
  try {
    [assets, market] = [await loadAssets(), await api('/api/market')];
  } catch (err) {
    app.innerHTML = errorBox(err);
    return;
  }
  // Sector rules need CMC's categories; the page still works without them.
  const sectors = await api('/api/sectors').catch(() => []);
  const sectorById = new Map(sectors.map((x) => [x.id, x]));
  const sectorLabel = (x) => `${x.name} · ${x.num_tokens} coins`;
  const resolveSector = (text) => {
    const t = String(text || '').trim().toLowerCase();
    return sectors.find((x) => sectorLabel(x).toLowerCase() === t) ?? sectors.find((x) => x.name.toLowerCase() === t) ?? null;
  };
  const defaultSector = () => FAMILIAR_SECTORS.map((n) => sectors.find((x) => x.name === n)).find(Boolean) ?? sectors[0];

  // All-time highs and 24h liquidations: BTC and ETH arrive with the market
  // reading; other coins on demand from /api/asset. A liquidation entry of null
  // means the coin has no derivatives market; no entry means not read yet.
  const athById = new Map(Object.entries(market.assets || {}).filter(([, a]) => a.ath).map(([id, a]) => [Number(id), a.ath]));
  const liqById = new Map(Object.entries(market.assets || {}).filter(([, a]) => 'liq' in a).map(([id, a]) => [Number(id), a.liq]));
  const detailPending = new Map();
  const needsDetail = (r) => (r.kind === 'ath_drawdown' && !athById.has(r.asset_id)) || (r.kind === 'coin_liq_above' && !liqById.has(r.asset_id));
  const ensureDetail = (id) => {
    if (!detailPending.has(id)) {
      detailPending.set(
        id,
        api(`/api/asset?id=${id}`)
          .then((d) => {
            if (d.ath) athById.set(id, d.ath);
            if ('liq' in d) liqById.set(id, d.liq);
          })
          .catch(() => null)
          .finally(() => detailPending.delete(id)),
      );
    }
    return detailPending.get(id);
  };
  const position = (id) => (market.attention ? (market.attention.positions?.[id] ?? UNLISTED) : null);
  const ctxFor = (r) => {
    const a = byId.get(r.asset_id);
    return { below: belowAth(a?.price, athById.get(r.asset_id)), position: position(r.asset_id), liq: liqById.get(r.asset_id)?.total_24h ?? null };
  };
  // The asset list is cached for 15 minutes; the market reading for one. Prefer
  // the fresher price wherever both exist, so lines are drawn from today's number.
  assets = assets.map((a) => (market.assets?.[a.id]?.price ? { ...a, price: market.assets[a.id].price } : a));
  const byId = new Map(assets.map((a) => [a.id, a]));
  const params = new URLSearchParams(location.search);
  const fng = market.fng.value;
  const firstKind = KINDS[params.get('kind')] ? params.get('kind') : 'drop_pct';
  const firstAsset = byId.get(Number(params.get('asset'))) ?? byId.get(1) ?? assets[0];
  const templateCtx = { btc: byId.get(1) ?? assets[0], eth: byId.get(1027), fng, market };

  const rules = [
    {
      asset_id: firstAsset.id,
      kind: firstKind,
      threshold: Number(params.get('threshold')) || defaultThreshold(firstKind, firstAsset.price, fng, market, ctxFor({ asset_id: firstAsset.id, kind: firstKind })),
      action: ACTIONS[params.get('action')] ? params.get('action') : 'hold',
      action_note: '',
    },
  ];

  app.innerHTML = `
    ${assetDatalist(assets)}
    <datalist id="sector-list">${sectors.map((x) => `<option value="${esc(sectorLabel(x))}">${esc(compactUsd(x.market_cap))}</option>`).join('')}</datalist>
    <div class="page-head">
      <p class="eyebrow">New letter</p>
      <h1>Draw the lines. Then tell yourself why.</h1>
      <p class="lede">Fear &amp; Greed reads <b style="color:${fngColor(fng)}">${fng}</b> today (${esc(market.fng.classification)}). That reading gets sealed into the letter with your words.</p>
    </div>
    <div class="write-grid">
      <div class="stack">

        <form id="write" class="stack" novalidate>
          <section class="paper stack">
            <h2>Your rules</h2>
            <div class="presets" id="templates" role="group" aria-label="Start from a template">
              <span class="muted" style="font-size:14px">Start from</span>
              ${Object.entries(TEMPLATES).map(([k, t]) => `<button type="button" class="chip" data-t="${k}" aria-pressed="false">${esc(t.label)}</button>`).join('')}
            </div>
            <p class="hint" id="template-hint" hidden></p>
            <div id="rules" class="stack"></div>
            <button type="button" class="btn ghost" id="add-rule">+ Add another rule</button>
          </section>

          <section class="paper prompts">
            <h2>Your letter</h2>
            <label class="field"><span>Why do you own this?</span><textarea name="why" maxlength="2000" placeholder="I'm holding BTC for the next halving cycle, not for this month…"></textarea></label>
            <label class="field"><span>What would actually prove you wrong? <span class="muted" style="font-size:15px">(not the price)</span></span><textarea name="wrong" maxlength="2000" placeholder="If the ETF outflows go on for three months, or if…"></textarea></label>
            <label class="field"><span>Anything else future-you needs to hear?</span><textarea name="note" maxlength="4000" placeholder="You will feel like this time is different. You felt that last time too."></textarea></label>
          </section>

          <section class="paper stack">
            <h2>Delivery</h2>
            <label class="field"><span>Sign it</span><input name="signer" maxlength="60" placeholder="Your name or a nickname" autocomplete="nickname" /></label>
            <label class="field"><span>Cooling-off before you act</span>
              <select name="cooling">
                <option value="0">None</option>
                <option value="10">10 minutes</option>
                <option value="30" selected>30 minutes</option>
                <option value="60">1 hour</option>
                <option value="1440">24 hours</option>
              </select>
              <div class="hint">When the letter opens it shows a countdown before it asks what you did.</div>
            </label>
            <label class="field" style="display:flex;gap:10px;align-items:center"><input type="checkbox" name="push" checked style="width:auto;min-height:0" /> <span style="margin:0">Push it to my phone with <a href="https://ntfy.sh" rel="noopener">ntfy</a> (free, no account)</span></label>
            ${market.telegram ? '<p class="hint" style="margin:0">Prefer Telegram? After sealing, the letter’s page has a “Get it on Telegram” button.</p>' : ''}
            <label class="field" id="topic-field"><span>Your private ntfy topic</span><input name="topic" class="mono" value="${randomTopic()}" maxlength="64" />
              <div class="hint">Install the ntfy app and subscribe to this exact topic. Topics are public by name, so keep the random one. The push only carries the trigger and a link, never your letter.</div>
            </label>
          </section>

          <div id="write-error"></div>
          <button class="btn seal" type="submit" id="seal-btn">Seal it with today's market</button>
        </form>
      </div>

      <aside class="paper stack">
        <p class="eyebrow" style="margin:0">How it reads when it opens</p>
        <div id="preview" class="rule-preview"></div>
        <div class="notice">Percent rules are measured from today's price. Mast won't seal a line the market has already crossed: a letter needs a moment that hasn't happened yet.</div>
      </aside>
    </div>`;

  const form = document.getElementById('write');
  const rulesEl = document.getElementById('rules');
  const reading = () => ({
    prices: Object.fromEntries(assets.map((a) => [a.id, a.price])),
    ath: Object.fromEntries(athById),
    coin_liq: Object.fromEntries([...liqById].map(([id, l]) => [id, l?.total_24h ?? null])),
    fng: { value: fng },
    altseason: market.altseason,
    global: market.global,
    cmc100: market.cmc100,
    liquidations: market.liquidations,
    attention: market.attention,
    sectors: Object.fromEntries(sectors.map((x) => [x.id, x])),
  });
  const place = (p) => (p == null ? 'unknown' : p >= UNLISTED ? `not in the top ${VISITS_LIST_SIZE}` : `#${p}`);

  function ruleText(r) {
    const a = byId.get(r.asset_id);
    const k = KINDS[r.kind];
    if (!k) return '';
    const sector = sectorById.get(r.target_id);
    const sealedFrom = k.sector ? sector?.market_cap : k.metric ? metricValue(reading(), k.metric) : a?.price;
    const sealed = { ...r, sealed_price: sealedFrom, asset_symbol: k.sector ? sector?.name : a?.symbol };
    const t = Number(r.threshold);
    let when;
    if (k.metric && k.unit === 'pct') when = `${esc(k.label)} <b>${esc(r.threshold)}%</b>${sealedFrom != null ? ` (to ${esc(formatMetric(k.metric, lineOf(sealed)))})` : ''}`;
    else if (k.metric) when = `${esc(k.label)} <b>${esc(formatMetric(k.metric, t))}</b>`;
    else if (k.sector) {
      when = sector
        ? `the ${esc(sector.name)} sector’s market cap ${esc(k.label)} <b>${esc(r.threshold)}%</b> (to ${compactUsd(lineOf(sealed))})`
        : 'a sector (pick one)';
    } else if (k.per === 'from_ath') {
      const ath = athById.get(r.asset_id);
      when = `${esc(a?.symbol)} ${esc(k.label)} <b>${esc(r.threshold)}%</b> under its all-time high${ath ? ` (to ${usd(ath * (1 - t / 100))})` : ''}`;
    } else if (k.per === 'visits') {
      when = t === 1 ? `${esc(a?.symbol)} becomes CoinMarketCap’s <b>most-visited</b> coin` : `${esc(a?.symbol)} enters CoinMarketCap’s <b>top ${esc(r.threshold)}</b> most-visited coins`;
    } else if (k.per === 'coin_liq') {
      when = `<b>${compactUsd(t)}</b> of ${esc(a?.symbol)} positions get liquidated within 24 hours`;
    }
    else if (k.unit === 'pct') when = `${esc(a?.symbol)} ${esc(k.label)} <b>${esc(r.threshold)}%</b> (to ${usd(lineOf(sealed))})`;
    else when = `${esc(a?.symbol)} ${esc(k.label)} <b>${usd(t)}</b>`;
    let dist = '';
    if (k.per === 'from_ath' && a) {
      const ath = athById.get(r.asset_id);
      const below = belowAth(a.price, ath);
      dist =
        ath == null
          ? `<span class="dist">Reading ${esc(a.symbol)}’s all-time high from CoinMarketCap…</span>`
          : below >= t
            ? `<span class="dist down">Already there: ${esc(a.symbol)} is ${below.toFixed(1)}% under its high of ${usd(ath)}.</span>`
            : `<span class="dist">${esc(a.symbol)} is ${below.toFixed(1)}% under its high of ${usd(ath)} now · ${(t - below).toFixed(1)} points away</span>`;
    } else if (k.per === 'visits' && a) {
      const p = position(r.asset_id);
      dist =
        p == null
          ? '<span class="dist down">CoinMarketCap’s most-visited list is not available right now.</span>'
          : p <= t
            ? `<span class="dist down">Already there: ${esc(a.symbol)} is ${place(p)} on CoinMarketCap’s most-visited list today.</span>`
            : `<span class="dist">${esc(a.symbol)} is ${place(p)} on the most-visited list (24h)</span>`;
    } else if (k.per === 'coin_liq' && a) {
      const l = liqById.get(r.asset_id);
      const longs = l?.long_24h != null && l.total_24h ? ` (${Math.round((l.long_24h / l.total_24h) * 100)}% longs)` : '';
      dist = !liqById.has(r.asset_id)
        ? `<span class="dist">Reading ${esc(a.symbol)}’s liquidations from CoinMarketCap…</span>`
        : l == null
          ? `<span class="dist down">CoinMarketCap has no liquidation data for ${esc(a.symbol)}: only coins traded as perpetual futures have it.</span>`
          : l.total_24h >= t
            ? `<span class="dist down">Already there: ${compactUsd(l.total_24h)} of ${esc(a.symbol)} positions were liquidated in the last 24 hours.</span>`
            : `<span class="dist">${esc(a.symbol)}: ${compactUsd(l.total_24h)} liquidated in the last 24h${longs} · ${(Math.abs(t / l.total_24h - 1) * 100).toFixed(0)}% away</span>`;
    } else if (k.sector) {
      dist = !sector
        ? `<span class="dist down">${sectors.length ? 'Pick a sector from the list.' : 'CoinMarketCap’s sector list is not available right now.'}</span>`
        : isCrossed(sealed, reading())
          ? '<span class="dist down">That line is already crossed.</span>'
          : `<span class="dist">${esc(sector.name)}: ${compactUsd(sector.market_cap)} across ${sector.num_tokens} coins now${sector.market_cap_change != null ? ` · ${pct(sector.market_cap_change)} 24h` : ''}</span>`;
    } else if (k.asset && a) {
      const line = lineOf(sealed);
      const crossed = isCrossed(sealed, reading());
      const away = Math.abs(line / a.price - 1) * 100;
      dist = crossed
        ? `<span class="dist down">Already crossed: ${esc(a.symbol)} is ${usd(a.price)}. Pick a line it hasn't reached.</span>`
        : `<span class="dist">${esc(a.symbol)} is ${usd(a.price)} now · ${away.toFixed(away < 1 ? 2 : 1)}% away</span>`;
    } else if (k.metric) {
      const m = METRICS[k.metric];
      const v = metricValue(reading(), k.metric);
      const crossed = isCrossed(sealed, reading());
      let away = '';
      if (v !== null) {
        if (k.unit === 'pct') away = `${esc(r.threshold)}% away`;
        else if (m.money) away = `${(Math.abs(t / v - 1) * 100).toFixed(0)}% away`;
        else away = `${m.suffix ? Math.abs(v - t).toFixed(1) : Math.round(Math.abs(v - t))} points away`;
      }
      dist =
        v === null
          ? `<span class="dist down">CoinMarketCap has no ${esc(m.name)} reading right now.</span>`
          : crossed
            ? `<span class="dist down">Already crossed: ${esc(m.name)} reads ${formatMetric(k.metric, v)}.</span>`
            : `<span class="dist">${esc(m.name)} reads ${formatMetric(k.metric, v)} now · ${away}</span>`;
    }
    return `When ${k.asset && a ? coinImg(a.id) : ''}${when}, I will: <b>${esc(ACTIONS[r.action])}</b>${r.action_note ? ` <i>${esc(r.action_note)}</i>` : ''}${dist}`;
  }

  function renderPreview() {
    document.getElementById('preview').innerHTML = rules.map((r, i) => `<p style="margin:0 0 14px"><span class="mono muted" style="font-size:12px">RULE ${i + 1}</span><br/>${ruleText(r)}</p>`).join('');
  }

  function subjectInput(r) {
    const k = KINDS[r.kind];
    if (k.sector) {
      const x = sectorById.get(r.target_id);
      return `<input aria-label="Sector" list="sector-list" data-f="sector" value="${esc(x ? sectorLabel(x) : '')}" placeholder="Search CMC sectors"/>`;
    }
    if (!k.asset) return '<input aria-label="Asset" disabled placeholder="(market-wide)"/>';
    const a = byId.get(r.asset_id);
    return `<input aria-label="Asset" list="asset-list" data-f="asset" value="${esc(a ? assetLabel(a) : '')}"/>`;
  }

  function renderRules() {
    rulesEl.innerHTML = rules
      .map((r, i) => {
        return `<div class="rule-row" data-i="${i}">
          <div class="rule-line">
            <span class="w">IF</span>
            ${subjectInput(r)}
            <select aria-label="Condition" data-f="kind">${kindOptions(r.kind)}</select>
            <input aria-label="Threshold" type="number" step="any" min="0" data-f="threshold" value="${esc(r.threshold)}" class="mono"/>
          </div>
          <div class="rule-line then-line">
            <span class="w">THEN</span>
            <select aria-label="What you will do" data-f="action">${Object.entries(ACTIONS).map(([k, v]) => `<option value="${k}" ${k === r.action ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
            <input aria-label="Details" data-f="action_note" maxlength="280" placeholder="Details, e.g. “$200 from savings, not more”" value="${esc(r.action_note)}"/>
          </div>
          ${rules.length > 1 ? `<button type="button" class="remove" data-remove="${i}">Remove rule</button>` : ''}
        </div>`;
      })
      .join('');
    renderPreview();
  }

  rulesEl.addEventListener('input', (e) => {
    const row = e.target.closest('.rule-row');
    if (!row) return;
    const r = rules[Number(row.dataset.i)];
    const f = e.target.dataset.f;
    if (f === 'asset') {
      const a = resolveAsset(assets, e.target.value);
      if (a && a.id !== r.asset_id) {
        r.asset_id = a.id;
        // A line in dollars means nothing for another coin: redraw it from that coin's own reading.
        if (['price_below', 'price_above', 'coin_liq_above'].includes(r.kind)) {
          const redraw = () => {
            r.threshold = defaultThreshold(r.kind, a.price, fng, market, ctxFor(r));
            renderRules();
          };
          if (needsDetail(r)) ensureDetail(a.id).then(redraw);
          else redraw();
          return;
        }
        if (needsDetail(r)) ensureDetail(a.id).then(renderPreview);
      }
    } else if (f === 'sector') {
      const x = resolveSector(e.target.value);
      if (x) r.target_id = x.id;
    } else if (f === 'threshold') r.threshold = e.target.value;
    else if (f === 'action' || f === 'action_note') r[f] = e.target.value;
    renderPreview();
  });
  rulesEl.addEventListener('change', (e) => {
    const row = e.target.closest('.rule-row');
    if (!row || e.target.dataset.f !== 'kind') return;
    const r = rules[Number(row.dataset.i)];
    r.kind = e.target.value;
    if (KINDS[r.kind].sector && !sectorById.has(r.target_id)) r.target_id = defaultSector()?.id ?? null;
    if (KINDS[r.kind].asset && !byId.has(r.asset_id)) r.asset_id = 1;
    const settle = () => {
      r.threshold = defaultThreshold(r.kind, byId.get(r.asset_id)?.price, fng, market, ctxFor(r));
      renderRules();
    };
    settle();
    if (needsDetail(r)) ensureDetail(r.asset_id).then(settle);
  });
  rulesEl.addEventListener('click', (e) => {
    const i = e.target.dataset?.remove;
    if (i === undefined) return;
    rules.splice(Number(i), 1);
    renderRules();
  });
  document.getElementById('add-rule').addEventListener('click', () => {
    if (rules.length >= 5) return;
    rules.push({ asset_id: 1, kind: 'fng_at_most', threshold: defaultThreshold('fng_at_most', 0, fng, market), action: 'review', action_note: '' });
    renderRules();
  });

  // Fields a template filled in, so switching templates clears them again
  // (unless the writer has since changed them).
  let filled = {};
  const defaults = { cooling: form.cooling.value };
  function applyTemplate(name) {
    const t = TEMPLATES[name];
    if (!t) return;
    rules.splice(0, rules.length, ...t.rules(templateCtx).slice(0, 5));
    for (const b of document.querySelectorAll('#templates [data-t]')) b.setAttribute('aria-pressed', String(b.dataset.t === name));
    const hint = document.getElementById('template-hint');
    hint.textContent = t.hint;
    hint.hidden = false;
    for (const [f, v] of Object.entries(filled)) if (form[f].value === v) form[f].value = defaults[f] ?? '';
    filled = {};
    for (const f of ['why', 'wrong', 'note']) if (t.placeholders?.[f]) form[f].placeholder = t.placeholders[f];
    for (const [f, v] of Object.entries(t.values ?? {})) {
      form[f].value = v;
      filled[f] = v;
    }
    renderRules();
  }
  document.getElementById('templates').addEventListener('click', (e) => {
    const name = e.target.closest('[data-t]')?.dataset.t;
    if (name) applyTemplate(name);
  });
  form.push.addEventListener('change', () => {
    document.getElementById('topic-field').hidden = !form.push.checked;
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('seal-btn');
    const errEl = document.getElementById('write-error');
    errEl.innerHTML = '';
    btn.disabled = true;
    btn.textContent = 'Postmarking with CoinMarketCap…';
    try {
      const res = await api('/api/pacts', {
        method: 'POST',
        body: {
          signer: form.signer.value,
          letter: { why: form.why.value, wrong: form.wrong.value, note: form.note.value },
          cooling_minutes: Number(form.cooling.value),
          ntfy_topic: form.push.checked ? form.topic.value.trim() : null,
          clauses: rules.map((r) => ({ ...r, threshold: Number(r.threshold) })),
        },
      });
      remember(res.id, form.push.checked ? form.topic.value.trim() : null);
      navigate(`/p/${res.id}?sealed=1`);
    } catch (err) {
      errEl.innerHTML = errorBox(err);
      btn.disabled = false;
      btn.textContent = "Seal it with today's market";
    }
  });

  renderRules();
  if (TEMPLATES[params.get('template')]) applyTemplate(params.get('template'));
}

// Letters this browser wrote, so the author can find them again.
function remember(id, topic) {
  try {
    const list = JSON.parse(localStorage.getItem('mast:letters') || '[]');
    list.unshift({ id, topic, at: new Date().toISOString() });
    localStorage.setItem('mast:letters', JSON.stringify(list.slice(0, 50)));
  } catch {
    /* storage can be unavailable; the link is the real key */
  }
}
function rememberedLetters() {
  try {
    return JSON.parse(localStorage.getItem('mast:letters') || '[]');
  } catch {
    return [];
  }
}
const rememberedTopic = (id) => rememberedLetters().find((l) => l.id === id)?.topic ?? null;

// ----- letter

/** The value a rule watches, read from a stored snapshot (sealed, opened or live). */
function watched(c, snap) {
  const k = KINDS[c.kind];
  if (!k || !snap) return null;
  if (k.metric) return metricValue(snap, k.metric);
  if (k.sector) return snap.sectors?.[c.target_id]?.market_cap ?? null;
  const a = snap.assets?.[c.asset_id];
  if (k.per === 'from_ath') return belowAth(a?.price, a?.ath);
  if (k.per === 'visits') return snap.attention ? (snap.attention.positions?.[c.asset_id] ?? UNLISTED) : null;
  if (k.per === 'coin_liq') return a?.liq?.total_24h ?? null;
  return a?.price ?? null;
}
const placeText = (p) => (p == null ? '—' : p >= UNLISTED ? `outside the top ${VISITS_LIST_SIZE}` : `#${p}`);
function showWatched(c, v) {
  const k = KINDS[c.kind];
  if (v == null) return '—';
  if (k?.metric) return formatMetric(k.metric, v);
  if (k?.sector) return compactUsd(v);
  if (k?.per === 'from_ath') return `${v.toFixed(1)}% under`;
  if (k?.per === 'visits') return placeText(v);
  if (k?.per === 'coin_liq') return compactUsd(v);
  return usd(v);
}
/** "BTC", "Fear & Greed", "the Memes sector", "BTC on the most-visited list". */
function watchedName(c) {
  const k = KINDS[c.kind];
  if (k?.metric) return METRICS[k.metric].name;
  if (k?.sector) return `${c.asset_symbol} market cap`;
  if (k?.per === 'from_ath') return `${c.asset_symbol} vs its all-time high`;
  if (k?.per === 'visits') return `${c.asset_symbol} on CMC’s most-visited list`;
  if (k?.per === 'coin_liq') return `${c.asset_symbol} liquidated in 24h`;
  return c.asset_symbol;
}

function travelled(c, pact) {
  // How much of the way from the sealed reading to the line the market has already moved.
  const k = KINDS[c.kind];
  const capPlace = (v) => (k?.per === 'visits' && v != null ? Math.min(v, VISITS_LIST_SIZE + 1) : v);
  const from = capPlace(k?.metric || k?.per ? watched(c, pact.sealed) : c.sealed_price);
  const now = capPlace(watched(c, pact.live));
  if (from == null || now == null) return null;
  const total = c.line - from;
  if (!total) return 1;
  return Math.max(0, Math.min(1, (now - from) / total));
}

function awayText(c) {
  const d = c.distance;
  if (d == null) return '';
  const k = KINDS[c.kind];
  if (k?.per === 'visits') return d >= UNLISTED - VISITS_LIST_SIZE ? 'not on the list yet' : `${Math.round(d)} place${Math.round(d) === 1 ? '' : 's'} away`;
  if (k?.per === 'from_ath') return `${d.toFixed(1)} points away`;
  if (k?.metric && k.unit !== 'pct' && k.unit !== 'usd') return `${METRICS[k.metric].suffix ? d.toFixed(1) : Math.round(d)} points away`;
  return `${(d * 100).toFixed(d < 0.01 ? 2 : 1)}% away`;
}

function ruleCard(c, pact) {
  const fired = Boolean(c.fired_at);
  const badge = c.verdict
    ? `<span class="badge ${c.verdict}">${c.verdict === 'kept' ? 'Kept' : 'Broken'}</span>`
    : fired
      ? '<span class="badge fired">Line crossed</span>'
      : '<span class="badge armed">Armed</span>';
  let meter = '';
  const k = KINDS[c.kind];
  if (!fired) {
    const t = travelled(c, pact);
    const nowV = watched(c, pact.live);
    meter =
      t === null
        ? ''
        : `<div class="meter" aria-hidden="true"><i style="width:${(t * 100).toFixed(1)}%"></i></div>
           <div class="meter-label">${esc(watchedName(c))} now ${showWatched(c, nowV)} · line ${showWatched(c, c.line)} · ${awayText(c)}</div>`;
  } else {
    const nowP = k?.price ? pact.live?.assets?.[c.asset_id]?.price : null;
    const since = nowP ? ` · ${usd(nowP)} now, <span class="${signClass(nowP - c.fired_value)}">${pct((nowP / c.fired_value - 1) * 100)}</span> since` : '';
    const wick = pact.opened?.wicks?.[c.id];
    const wickNote = wick
      ? `<div class="meter-label">Touched between two five-minute checks${wick.at ? ` at ${esc(when(wick.at, { timeStyle: 'short' }))}` : ''}: caught from the day’s ${directionOf(c.kind) === 'down' ? 'low' : 'high'} in CoinMarketCap’s <span class="mono">ohlcv/latest</span>.</div>`
      : '';
    meter = `<div class="meter-label">Crossed ${esc(when(c.fired_at))} at ${showWatched(c, c.fired_value)}${since}</div>${wickNote}`;
  }
  const canJudge = fired && pact.status === 'opened' && !c.verdict && !pact.sample;
  return `<li>
    <div style="display:flex;justify-content:space-between;gap:10px;align-items:start"><div class="when">When ${KINDS[c.kind]?.asset ? coinImg(c.asset_id) : ''}${esc(c.text)}</div>${badge}</div>
    <div class="then">You said: <b>${esc(c.action_label)}</b>${c.action_note ? ` <i>${esc(c.action_note)}</i>` : ''}</div>
    ${meter}
    ${canJudge ? `<div class="verdict-row" data-judge="${c.id}"><button class="btn" data-v="kept">I kept my word</button><button class="btn ghost" data-v="broke">I broke it</button></div>` : ''}
  </li>`;
}

async function viewLetter(id) {
  app.innerHTML = '<div class="skeleton">Fetching your letter…</div>';
  let pact;
  try {
    [pact] = await Promise.all([api(`/api/pacts/${id}`), loadAssets().catch(() => null)]);
  } catch (err) {
    app.innerHTML = errorBox(err);
    return;
  }
  const justSealed = new URLSearchParams(location.search).get('sealed') === '1';
  if (pact.status === 'sealed') renderSealed(pact, justSealed);
  else renderOpened(pact);
}

function renderSealed(pact, justSealed) {
  const link = `${location.origin}/p/${pact.id}`;
  const fng = pact.sealed.fng;
  const topic = rememberedTopic(pact.id);
  app.innerHTML = `
    <div class="stack" style="max-width:780px;margin:clamp(24px,6vw,72px) auto 0">
      <section class="paper envelope ${justSealed ? 'sealing' : ''}">
        <div class="flap" aria-hidden="true"></div>
        <p class="eyebrow">${justSealed ? 'Sealed' : 'Still sealed'}${pact.sealed.backdated ? ' · demo letter, backdated from CMC history' : ''}</p>
        <div class="wax" title="Fear & Greed when sealed"><div><b>${fng?.value ?? '—'}</b><small>${esc(fng?.classification ?? '')}</small></div></div>
        <h1 style="font-size:clamp(28px,4.5vw,42px)">A letter from ${esc(pact.signer || 'you')}, sealed ${esc(when(pact.created_at, { dateStyle: 'long' }))}</h1>
        <p class="lede" style="margin:0 auto">It opens itself when one of the lines below is crossed. ${pact.has_push || pact.telegram?.linked ? 'Your phone will get a message the moment it does.' : 'Check back here, or bookmark this page.'}</p>
        <div class="link-box"><input readonly value="${esc(link)}" aria-label="Private link to this letter" id="link"/><button class="btn ghost" id="copy">Copy</button></div>
        <p class="hint" style="text-align:center">This link is the only key. Anyone who has it can read the letter once it opens.</p>
        ${topic ? `<p class="hint" style="text-align:center">ntfy topic: <span class="mono">${esc(topic)}</span></p>` : ''}
        ${
          pact.telegram?.linked
            ? '<p class="hint tg-state" style="text-align:center">Telegram is linked: the bot will message you when this opens. Send it /stop to unlink.</p>'
            : pact.telegram?.link
              ? `<div class="tg-row"><a class="btn ghost" href="${esc(pact.telegram.link)}" target="_blank" rel="noopener">Get it on Telegram</a><span class="hint">Tap Start in Telegram. The bot sends the trigger and a link, never your letter.</span></div>`
              : ''
        }
      </section>

      <section class="paper stack">
        <h2>The lines you drew</h2>
        <ul class="rules-list">${pact.clauses.map((c) => ruleCard(c, pact)).join('')}</ul>
      </section>

      <section class="paper">
        <h3>Break the seal early?</h3>
        <p class="muted" style="margin-top:0">You can, but the letter will say so when you read it.</p>
        <button class="btn ghost" id="open-early">Open it now</button>
      </section>

      <details class="receipts"><summary>Postmark: ${pact.sealed.postmarks?.length ?? 0} CoinMarketCap calls sealed into this letter</summary>${postmarksTable(pact.sealed.postmarks)}</details>
    </div>`;
  document.getElementById('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(link);
      document.getElementById('copy').textContent = 'Copied';
    } catch {
      document.getElementById('link').select();
    }
  });
  document.getElementById('open-early').addEventListener('click', async (e) => {
    if (!confirm('Open the letter before the market crosses your line? This is recorded on the letter.')) return;
    e.target.disabled = true;
    try {
      await api(`/api/pacts/${pact.id}/open`, { method: 'POST' });
      viewLetter(pact.id);
    } catch (err) {
      e.target.insertAdjacentHTML('afterend', errorBox(err));
    }
  });
}

/** Past tense, for the moment a letter opens: "BTC fell 20% from where you wrote this". */
function crossedText(c) {
  const sym = esc(c.asset_symbol);
  switch (c.kind) {
    case 'price_below':
      return `${sym} fell below ${usd(c.threshold)}`;
    case 'price_above':
      return `${sym} rose above ${usd(c.threshold)}`;
    case 'drop_pct':
      return `${sym} fell ${c.threshold}% from where you wrote this`;
    case 'rise_pct':
      return `${sym} rose ${c.threshold}% from where you wrote this`;
    case 'fng_at_most':
      return `Fear &amp; Greed fell to ${c.fired_value}`;
    case 'fng_at_least':
      return `Fear &amp; Greed climbed to ${c.fired_value}`;
    case 'alt_at_least':
      return `The Altcoin Season Index climbed to ${c.fired_value}`;
    case 'alt_at_most':
      return `The Altcoin Season Index fell to ${c.fired_value}`;
    case 'dom_above':
      return `Bitcoin dominance rose to ${formatMetric('btc_dom', c.fired_value)}`;
    case 'dom_below':
      return `Bitcoin dominance fell to ${formatMetric('btc_dom', c.fired_value)}`;
    case 'ath_drawdown':
      return `${sym} fell to ${Number(c.fired_value).toFixed(1)}% under its all-time high`;
    case 'visited_top':
      return `${sym} became the #${c.fired_value} most-visited coin on CoinMarketCap`;
    case 'sector_drop_pct':
      return `The ${sym} sector fell ${c.threshold}% from where you wrote this`;
    case 'sector_rise_pct':
      return `The ${sym} sector rose ${c.threshold}% from where you wrote this`;
    case 'cmc100_drop_pct':
      return `The CMC 100 index fell ${c.threshold}% from where you wrote this`;
    case 'cmc100_rise_pct':
      return `The CMC 100 index rose ${c.threshold}% from where you wrote this`;
    case 'liq_above':
      return `${compactUsd(c.fired_value)} of positions were liquidated in 24 hours`;
    case 'coin_liq_above':
      return `${compactUsd(c.fired_value)} of ${sym} positions were liquidated in 24 hours`;
    default:
      return 'Your line was crossed';
  }
}
const ago = (n) => (n <= 0 ? 'earlier the same day' : `${n} day${n === 1 ? '' : 's'} before`);

function renderOpened(pact) {
  const fired = pact.clauses.filter((c) => c.fired_at);
  const first = [...fired].sort((a, b) => a.fired_at.localeCompare(b.fired_at))[0];
  const early = pact.opened_reason === 'early';
  const sealedDays = daysBetween(pact.created_at, pact.opened_at);
  const headline = early ? 'You broke the seal early.' : `${first ? crossedText(first) : 'Your line was crossed'}.`;
  const coolingEnds = Date.parse(pact.opened_at) + pact.cooling_minutes * 60000;
  const now = pact.live ?? pact.opened;
  const letter = pact.letter || {};

  app.innerHTML = `
    <div class="stack">
      <section class="opened-banner">
        <p class="eyebrow">${pact.sample ? 'Public sample · ' : ''}Opened ${esc(when(pact.opened_at))} · sealed ${ago(sealedDays)}${pact.sealed.backdated ? ' · demo letter, backdated from CMC history' : ''}</p>
        <h1>${headline}</h1>
        <p class="lede">${early ? 'You opened this before any of your lines were reached.' : `You wrote this letter for exactly this moment. Read it before you do anything.`}</p>
      </section>

      <div id="cooling"></div>

      ${thenNow(pact.sealed, now, {
        thenTitle: 'When you wrote it',
        nowTitle: 'Now',
        thenWhen: when(pact.sealed.taken_at),
        nowWhen: `${when(now.taken_at)} · live from CoinMarketCap`,
      })}

      <article class="letter">
        ${letter.why ? `<h4>Why I own this</h4><p>${esc(letter.why)}</p>` : ''}
        ${letter.wrong ? `<h4>What would actually prove me wrong</h4><p>${esc(letter.wrong)}</p>` : ''}
        ${letter.note ? `<h4>And</h4><p>${esc(letter.note)}</p>` : ''}
        <p class="sign">— ${esc(pact.signer || 'you')}, ${esc(when(pact.created_at, { dateStyle: 'long' }))}</p>
      </article>

      <section class="paper stack">
        <h2>What you told yourself to do</h2>
        <div id="judge-note">${
          pact.sample
            ? `<p class="notice" style="margin:0">This is the public sample, so the buttons that record whether you kept your word are switched off here. <a href="/write?template=testdrive" data-link>Take a test drive</a> to get a letter of your own that opens within the hour.</p>`
            : ''
        }</div>
        <ul class="rules-list">${pact.clauses.map((c) => ruleCard(c, pact)).join('')}</ul>
      </section>

      <details class="receipts"><summary>Postmarks: CoinMarketCap calls behind “then” (${pact.sealed.postmarks?.length ?? 0}) and “now” (${now.postmarks?.length ?? 0})</summary>
        <h4 class="mono muted">Sealed</h4>${postmarksTable(pact.sealed.postmarks)}
        <h4 class="mono muted">Now</h4>${postmarksTable(now.postmarks)}
      </details>
    </div>`;

  // Cooling-off: keep the verdict buttons hidden until the wait is over.
  const coolingEl = document.getElementById('cooling');
  const judgeRows = [...document.querySelectorAll('[data-judge]')];
  let timer = null;
  const tickCooling = () => {
    const left = coolingEnds - Date.now();
    if (left <= 0) {
      coolingEl.innerHTML = '';
      judgeRows.forEach((r) => (r.hidden = false));
      clearInterval(timer);
      return;
    }
    judgeRows.forEach((r) => (r.hidden = true));
    const m = Math.floor(left / 60000);
    const s = Math.floor((left % 60000) / 1000);
    const h = Math.floor(m / 60);
    coolingEl.innerHTML = `<div class="cooling"><span class="clock">${h ? `${h}:` : ''}${String(m % 60).padStart(2, '0')}:${String(s).padStart(2, '0')}</span><span>You asked yourself to wait ${pact.cooling_minutes >= 60 ? `${pact.cooling_minutes / 60} hour${pact.cooling_minutes === 60 ? '' : 's'}` : `${pact.cooling_minutes} minutes`} before acting. Read the letter. The buttons come back when the clock runs out.</span></div>`;
  };
  if (pact.cooling_minutes && judgeRows.length) {
    tickCooling();
    timer = setInterval(tickCooling, 1000);
  }

  app.querySelectorAll('[data-judge]').forEach((row) =>
    row.addEventListener('click', async (e) => {
      const v = e.target.dataset.v;
      if (!v) return;
      row.querySelectorAll('button').forEach((b) => (b.disabled = true));
      try {
        await api(`/api/pacts/${pact.id}/clauses/${row.dataset.judge}/verdict`, { method: 'POST', body: { verdict: v } });
        clearInterval(timer);
        viewLetter(pact.id);
      } catch (err) {
        row.insertAdjacentHTML('afterend', errorBox(err));
      }
    }),
  );
}

// ----- rehearse

function chartSvg(r, clause) {
  const W = 900;
  const H = 330;
  const pad = { l: 64, r: 16, t: 18, b: 70 };
  const s = r.series;
  const metric = KINDS[clause.kind]?.metric ?? null;
  const isF = metric === 'fng';
  // Index rules (Altcoin Season, dominance, CMC 100) draw the index itself.
  const plotsMetric = Boolean(metric) && !isF;
  const val = (p) => (plotsMetric ? p.watched : p.price);
  const fmt = (v) => (plotsMetric ? formatMetric(metric, v) : usd(v).replace(/\.\d+$/, ''));
  const ys = s.map(val).filter((v) => v != null);
  if (!isF) ys.push(r.line);
  let lo = Math.min(...ys);
  let hi = Math.max(...ys);
  const span = hi - lo || hi * 0.1;
  lo -= span * 0.06;
  hi += span * 0.06;
  const plotH = H - pad.t - pad.b;
  const x = (i) => pad.l + (i / Math.max(1, s.length - 1)) * (W - pad.l - pad.r);
  const y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * plotH;
  let pen = 'M';
  const path = s
    .map((p, i) => {
      const v = val(p);
      if (v == null) return ((pen = 'M'), '');
      const seg = `${pen}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
      pen = 'L';
      return seg;
    })
    .join('');
  const ticks = Array.from({ length: 4 }, (_, i) => lo + ((hi - lo) * (i + 0.5)) / 4);
  const idx = (d) => s.findIndex((p) => p.day === d);
  const iSealed = idx(r.sealed.day);
  const iOpened = r.opened ? idx(r.opened.day) : -1;
  const stripY = H - pad.b + 22;
  const bw = (W - pad.l - pad.r) / s.length;
  const months = [];
  s.forEach((p, i) => {
    if (p.day.endsWith('-01')) months.push(i);
  });

  const mark = (i, cls, label, above) => {
    if (i < 0) return '';
    const cx = x(i);
    const cy = y(val(s[i]) ?? (lo + hi) / 2);
    const ty = above ? cy - 14 : cy + 22;
    const anchor = cx > W - 140 ? 'end' : cx < pad.l + 80 ? 'start' : 'middle';
    return `<line x1="${cx}" x2="${cx}" y1="${pad.t}" y2="${H - pad.b}" class="grid" stroke-dasharray="2 4"/>
      <circle cx="${cx}" cy="${cy}" r="6" class="${cls}" stroke="var(--night)" stroke-width="2"/>
      <text x="${cx}" y="${ty}" text-anchor="${anchor}" class="mark-label" fill="var(--foam)">${esc(label)}</text>`;
  };

  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${plotsMetric ? esc(METRICS[metric].name) : 'Price'} history with the day the letter was sealed and the day it would have opened">
    ${ticks.map((t) => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}" class="grid"/><text x="${pad.l - 8}" y="${y(t) + 4}" text-anchor="end" class="axis">${fmt(t)}</text>`).join('')}
    ${months.map((i) => `<text x="${x(i)}" y="${H - pad.b + 14}" text-anchor="middle" class="axis">${new Date(s[i].day + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' })}</text>`).join('')}
    ${!isF ? `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(r.line)}" y2="${y(r.line)}" class="line-rule"/><text x="${W - pad.r}" y="${y(r.line) - 6}" text-anchor="end" class="rule-label">your line ${plotsMetric ? `${esc(METRICS[metric].name)} ${fmt(r.line)}` : usd(r.line)}</text>` : ''}
    <defs><linearGradient id="area-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--dusk)" stop-opacity="0.22"/><stop offset="1" stop-color="var(--dusk)" stop-opacity="0"/></linearGradient></defs>
    ${plotsMetric ? '' : `<path d="${path}L${x(s.length - 1).toFixed(1)} ${H - pad.b}L${x(0).toFixed(1)} ${H - pad.b}Z" class="area"/>`}
    <path d="${path}" class="price"/>
    ${mark(iSealed, 'mark-then', `Sealed ${day(r.sealed.day)}`, true)}
    ${mark(iOpened, 'mark-now', `Opened ${day(r.opened?.day)}`, false)}
    <text x="${pad.l - 8}" y="${stripY + 12}" text-anchor="end" class="axis">F&amp;G</text>
    ${s.map((p, i) => (p.fng == null ? '' : `<rect x="${(x(i) - bw / 2).toFixed(1)}" y="${stripY}" width="${(bw + 0.4).toFixed(1)}" height="16" fill="${fngColor(p.fng)}" opacity="${i === iOpened ? 1 : 0.8}"><title>${p.day}: ${p.fng}</title></rect>`)).join('')}
    ${iOpened >= 0 ? `<rect x="${x(iOpened) - 3}" y="${stripY - 3}" width="6" height="22" fill="none" stroke="var(--foam)" stroke-width="1.5"/>` : ''}
    ${isF ? `<text x="${W - pad.r}" y="${stripY + 34}" text-anchor="end" class="rule-label">your line: Fear &amp; Greed ${clause.kind === 'fng_at_most' ? '≤' : '≥'} ${clause.threshold}</text>` : ''}
  </svg>`;
}

async function viewRehearse() {
  app.innerHTML = '<div class="skeleton">Loading assets from CoinMarketCap…</div>';
  let assets;
  try {
    assets = await loadAssets();
  } catch (err) {
    app.innerHTML = errorBox(err);
    return;
  }
  const byId = new Map(assets.map((a) => [a.id, a]));
  const state = { asset_id: 1, sealed_on: 'peak', kind: 'drop_pct', threshold: 20, action: 'hold' };

  app.innerHTML = `
    ${assetDatalist(assets)}
    <div class="stack">
      <div class="page-head">
        <p class="eyebrow">Rehearsal</p>
        <h1>Would a letter have saved you last time?</h1>
        <p class="lede">Pick a day you could have written a letter. Mast replays the past year of CoinMarketCap prices, Fear &amp; Greed and market indexes to show when it would have opened, how that day felt, and what happened next. Sometimes keeping your word costs money. Mast will say so.</p>
      </div>
      <form class="paper" id="rh">
        <div class="controls">
          <label class="field"><span>Asset</span><input list="asset-list" name="asset" value="${esc(assetLabel(byId.get(1) ?? assets[0]))}"/></label>
          <label class="field"><span>Sealed on</span><input type="date" name="sealed_on" min="${isoDay(-350)}" max="${isoDay(-14)}"/></label>
          <label class="field"><span>Opens when</span><select name="kind">${kindOptions(state.kind, REHEARSE_KINDS)}</select></label>
          <label class="field"><span>Line</span><input type="number" step="any" min="0" name="threshold" value="${state.threshold}" class="mono"/></label>
          <label class="field"><span>Your rule</span><select name="action">${Object.entries(ACTIONS).filter(([k]) => k !== 'review').map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
          <button class="btn seal" type="submit">Replay</button>
        </div>
        <div class="presets">
          <button type="button" class="chip" data-p="peak">Sealed at the year's high, −20%</button>
          <button type="button" class="chip" data-p="fng">Sealed 6 months ago, Fear &amp; Greed ≤ 20</button>
          <button type="button" class="chip" data-p="sell">Sealed 90 days ago, sell at −15%</button>
          <button type="button" class="chip" data-p="eth">ETH, sealed at its high, −30%</button>
        </div>
      </form>
      <div id="rh-out"></div>
      <section class="paper stack" id="study" hidden></section>
    </div>`;

  const form = document.getElementById('rh');
  const out = document.getElementById('rh-out');

  function syncForm() {
    form.asset.value = assetLabel(byId.get(state.asset_id) ?? assets[0]);
    form.kind.value = state.kind;
    form.threshold.value = state.threshold;
    form.action.value = state.action;
    if (state.sealed_on !== 'peak') form.sealed_on.value = state.sealed_on;
  }

  async function run() {
    out.innerHTML = '<div class="skeleton">Replaying a year of CoinMarketCap history…</div>';
    try {
      const r = await api('/api/rehearse', { method: 'POST', body: { ...state, asset_symbol: byId.get(state.asset_id)?.symbol } });
      state.sealed_on = r.sealed_on;
      form.sealed_on.value = r.sealed_on;
      render(r);
    } catch (err) {
      out.innerHTML = errorBox(err);
    }
  }

  function render(r) {
    const a = byId.get(r.asset_id);
    const sym = a?.symbol ?? '';
    const af = r.after;
    const stat = (k, v, s = '', cls = '') => `<div class="stat"><div class="k">${k}</div><div class="v ${cls}">${v}</div><div class="s">${s}</div></div>`;
    const write = `/write?asset=${r.asset_id}&kind=${r.kind}&threshold=${r.threshold}&action=${r.action}`;
    out.innerHTML = `
      <div class="stack">
        <section class="verdict">
          <h2>${esc(r.verdict.headline)}</h2>
          <p>${esc(r.verdict.detail)}</p>
        </section>
        <section class="paper">
          <div class="chart-scroll" tabindex="0" aria-label="Chart, scroll sideways on small screens">${chartSvg(r, { kind: r.kind, threshold: r.threshold })}</div>
          <div class="legend"><span><i style="background:var(--then)"></i>sealed</span><span><i style="background:var(--now)"></i>opened</span><span><i style="background:linear-gradient(90deg,var(--fear),var(--neutral),var(--greed))"></i>Fear &amp; Greed, daily</span></div>
        </section>
        ${
          r.opened
            ? `<section class="stats">
                ${stat('Days it stayed sealed', r.opened.days_waited, `${day(r.sealed.day)} → ${day(r.opened.day)}${r.opened.intraday ? `<br/>touched intraday at ${usd(r.opened.price)}, closed ${usd(r.opened.close)}` : ''}`)}
                ${stat('Fear & Greed that day', r.opened.fng ?? '—', esc(r.opened.fng_label ?? ''), '')}
                ${stat('Worst after opening', pct(af.worst.change * 100), `${usd(af.worst.price)} on ${day(af.worst.day)}`, signClass(af.worst.change))}
                ${stat(af.d30 ? '30 days after opening' : 'Since opening', pct((af.d30 ?? af.now).change * 100), usd((af.d30 ?? af.now).price), signClass((af.d30 ?? af.now).change))}
                ${stat('90 days after', af.d90 ? pct(af.d90.change * 100) : '—', af.d90 ? usd(af.d90.price) : 'not yet', af.d90 ? signClass(af.d90.change) : '')}
                ${stat('Today vs opening', pct(af.now.change * 100), `${usd(af.now.price)} on ${day(af.now.day)}`, signClass(af.now.change))}
                ${stat('Back to the sealed price', af.recovered ? `${af.recovered.days} days` : 'not yet', af.recovered ? day(af.recovered.day) : `needs ${usd(r.sealed.price)}`)}
                ${stat('Price when sealed', usd(r.sealed.price), r.sealed.fng != null ? `F&G ${r.sealed.fng} · ${esc(r.sealed.fng_label)}` : '')}
                ${r.metric && r.metric !== 'fng' ? stat(`${esc(METRICS[r.metric].name)}`, `${formatMetric(r.metric, r.sealed.watched)} → ${formatMetric(r.metric, r.opened.watched)}`, 'when sealed → when it opened') : ''}
              </section>
              ${thenNow(
                { fng: r.sealed.fng != null ? { value: r.sealed.fng } : null, assets: { [r.asset_id]: { symbol: sym, price: r.sealed.price, pct_30d: r.sealed.pct_30d } } },
                { fng: r.opened.fng != null ? { value: r.opened.fng } : null, assets: { [r.asset_id]: { symbol: sym, price: r.opened.price } } },
                { thenTitle: 'The day you sealed it', nowTitle: 'The day it opened', thenWhen: day(r.sealed.day), nowWhen: day(r.opened.day) },
              )}`
            : ''
        }
        <div class="btn-row"><a class="btn seal" href="${write}" data-link>Seal this rule for real, from today's price</a><span class="muted" style="font-size:14px">${r.candles ? 'Daily highs, lows and closes from <span class="mono">/v2/cryptocurrency/ohlcv/historical</span>' : 'Daily closes from <span class="mono">/v2/cryptocurrency/quotes/historical</span>'}${HISTORY_SOURCE[r.metric] ? `, ${HISTORY_SOURCE[r.metric]}` : ''} and <span class="mono">/v3/fear-and-greed/historical</span>.</span></div>
      </div>`;
    // On a phone the chart scrolls sideways: start it at the day the letter was sealed.
    const scroller = out.querySelector('.chart-scroll');
    const sealedMark = scroller?.querySelector('.mark-then');
    if (scroller && sealedMark && scroller.scrollWidth > scroller.clientWidth) {
      const scale = scroller.scrollWidth / 900;
      scroller.scrollLeft = Math.max(0, Number(sealedMark.getAttribute('cx')) * scale - 48);
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const a = resolveAsset(assets, form.asset.value);
    if (a) state.asset_id = a.id;
    state.sealed_on = form.sealed_on.value || 'peak';
    state.kind = form.kind.value;
    state.threshold = Number(form.threshold.value);
    state.action = form.action.value;
    run();
  });
  form.kind.addEventListener('change', () => {
    const k = form.kind.value;
    form.threshold.value = REHEARSE_DEFAULTS[k] ?? Math.round((byId.get(state.asset_id)?.price ?? 100) * (k === 'price_above' ? 1.2 : 0.8));
    // CMC keeps 90 days of Altcoin Season history: seal inside that window.
    if (KINDS[k].metric === 'altseason' && (!form.sealed_on.value || form.sealed_on.value < isoDay(-88))) form.sealed_on.value = isoDay(-80);
  });
  form.querySelector('.presets').addEventListener('click', (e) => {
    const p = e.target.dataset?.p;
    if (!p) return;
    const presets = {
      peak: { asset_id: 1, sealed_on: 'peak', kind: 'drop_pct', threshold: 20, action: 'hold' },
      fng: { asset_id: 1, sealed_on: isoDay(-182), kind: 'fng_at_most', threshold: 20, action: 'buy' },
      sell: { asset_id: 1, sealed_on: isoDay(-90), kind: 'drop_pct', threshold: 15, action: 'sell' },
      eth: { asset_id: 1027, sealed_on: 'peak', kind: 'drop_pct', threshold: 30, action: 'hold' },
    };
    Object.assign(state, presets[p]);
    syncForm();
    run();
  });

  syncForm();
  const fromStudy = Number(new URLSearchParams(location.search).get('asset'));
  if (fromStudy) state.asset_id = fromStudy;
  syncForm();
  run();

  // The study: the same rehearsal, run on every top coin.
  const study = await loadStudy();
  const box = document.getElementById('study');
  if (!study || !box) return;
  const S = study.summary;
  box.hidden = false;
  box.innerHTML = `
    <p class="eyebrow" style="margin:0">The study</p>
    <h2 style="margin:0">One letter on each of the ${S.coins} largest coins, sealed at its highest close of the year: “if it drops 20%, hold.”</h2>
    <p class="muted" style="margin:0">${S.opened} would have opened, a median ${S.median_days_waited} days after sealing; ${S.fng.fearful_at_open} of ${S.fng.with_reading} on a day Fear &amp; Greed read fear. Of the ${S.after.with_d90} with 90 days of data since, ${S.after.lower_d90} were lower still. Left out: ${esc(study.skipped.join(', ')) || 'nothing'} (pegged, wrapped or staked). Tap a coin to replay it above.</p>
    <div class="table-scroll"><table class="pm-table study-table">
      <thead><tr><th>Coin</th><th>Sealed</th><th>F&amp;G</th><th>Opened</th><th>Waited</th><th>F&amp;G</th><th>Worst after</th><th>90 days after</th></tr></thead>
      <tbody>${study.rows
        .map((r) => {
          const o = r.opened;
          const a = r.after;
          return `<tr><td>${coinImg(r.id)}<button type="button" class="linkish" data-replay="${r.id}">${esc(r.symbol)}</button></td><td>${day(r.sealed.day)}</td><td style="color:${r.sealed.fng != null ? fngColor(r.sealed.fng) : 'inherit'}">${r.sealed.fng ?? '—'}</td>${
            o
              ? `<td>${day(o.day)}</td><td>${o.days_waited}d</td><td style="color:${o.fng != null ? fngColor(o.fng) : 'inherit'}">${o.fng ?? '—'}</td><td class="down">${pct(a.worst * 100)}</td><td class="${a.d90 == null ? '' : signClass(a.d90)}">${a.d90 == null ? 'not yet' : pct(a.d90 * 100)}</td>`
              : '<td colspan="5" class="muted">never reached the line</td>'
          }</tr>`;
        })
        .join('')}</tbody></table></div>
    <p class="postmark-line" style="margin:0">${study.postmarks.length} CoinMarketCap calls (${creditsOf(study)} credits), ${day(study.window.start)} to ${day(study.window.end)} · <span class="mono">npm run study</span> · <a href="/data/study.json">study.json</a></p>`;
  box.addEventListener('click', (e) => {
    const id = Number(e.target.closest('[data-replay]')?.dataset.replay);
    if (!id) return;
    Object.assign(state, { asset_id: id, sealed_on: 'peak', kind: 'drop_pct', threshold: 20, action: 'hold' });
    syncForm();
    run();
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  if (location.hash === '#study') box.scrollIntoView({ block: 'start' });
}

// ----- for judges

const minutesAgo = (iso) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? 'just now' : `${m} minute${m === 1 ? '' : 's'} ago`;
};

async function viewJudges() {
  app.innerHTML = '<div class="skeleton">Loading the walkthrough…</div>';
  const [info, study] = await Promise.all([api('/api/judges').catch(() => ({})), loadStudy()]);
  const S = study?.summary;
  const href = (h) => (h === 'sample' ? (info.sample ? `/p/${info.sample}` : '/') : h);
  const link = (h, text) =>
    /^https?:/.test(h) ? `<a class="btn ghost" href="${esc(h)}" target="_blank" rel="noopener">${esc(text)} ↗</a>` : `<a class="btn ghost" href="${esc(h)}" data-link>${esc(text)}</a>`;
  const steps = [
    [
      'I · 30 seconds',
      'A letter the market opened',
      'Sealed with real CoinMarketCap history on a Greed day, then opened by the live cron when BTC crossed its line. On the left, the market it was written in. On the right, today’s market, read live.',
      href('sample'),
      'Open the sample letter',
    ],
    [
      'II · 1 minute',
      'Seal one yourself',
      `The test drive draws lines 0.15% above and below BTC and ETH, so the market usually opens it within the hour. Keep the link it gives you.${info.bot ? ` Tap “Get it on Telegram” on its page and @${esc(info.bot)} messages you the moment it opens.` : ''}`,
      '/write?template=testdrive',
      'Take a test drive',
    ],
    [
      'III · 1 minute',
      'Would a letter have saved you?',
      'Replay a rule over the past year: daily candles for prices, and the history of Fear &amp; Greed, the CMC 100, Bitcoin dominance and Altcoin Season. The verdict says so when keeping your word cost money.',
      '/rehearse',
      'Rehearse',
    ],
    [
      'IV · 30 seconds',
      'The study',
      S
        ? `One letter on each of the ${S.coins} largest coins, sealed at its year high with “if it drops 20%, hold”: ${S.opened} opened, a median ${S.median_days_waited} days later, ${S.fng.fearful_at_open} of them on a fear day.`
        : 'One letter on each of the 50 largest coins, sealed at its year high, replayed over the past year.',
      '/rehearse#study',
      'See every coin',
    ],
    ['V · 30 seconds', 'Receipts', 'This deployment’s credit use from <span class="mono">/v1/key/info</span>, and the start of the raw response for recent CoinMarketCap calls.', '/receipts', 'Open receipts'],
    [
      'VI · Code',
      'Tested on real responses',
      'The tests replay one captured response per endpoint (<span class="mono">docs/evidence</span>) against a real SQLite database with Mast’s schema. CI runs them on every push.',
      info.repo || 'https://github.com/ashank-crazy/mast',
      'GitHub',
    ],
  ];

  app.innerHTML = `
    <div class="stack">
      <div class="page-head">
        <p class="eyebrow">For judges</p>
        <h1>Mast in three minutes.</h1>
        <p class="lede">You write your rules while you are calm. Mast seals them with a CoinMarketCap snapshot of that day, watches live data every five minutes, and hands the letter back the moment the market crosses one of your lines. Everything below runs live on the Pro API, with no sign-up and no wallet.</p>
      </div>
      <section class="steps judge-steps">
        ${steps.map(([n, h, p, to, cta]) => `<div class="paper step"><span class="n">${n}</span><h3>${h}</h3><p>${p}</p><p class="cta">${link(to, cta)}</p></div>`).join('')}
      </section>
      <div class="section-title"><p class="eyebrow">The API, checked live</p><h2>All ${ENDPOINTS.length} CoinMarketCap endpoints Mast uses, <em>and what each one powers.</em></h2></div>
      <div class="paper">
        <p id="ep-status" class="muted" style="margin:0">Calling each endpoint now, through the same client the features use…</p>
        <div class="table-scroll"><table class="pm-table ep-table">
          <thead><tr><th>Endpoint</th><th>What it powers</th><th>Live check</th></tr></thead>
          <tbody>${ENDPOINTS.map(
            (e) => `<tr data-path="${esc(e.path)}"><td class="ep-path">${esc(e.path)}</td><td class="ep-powers">${esc(e.powers)} · <a href="${esc(href(e.see.href))}" data-link>${esc(e.see.text)}</a></td><td class="ep-live muted">checking…</td></tr>`,
          ).join('')}</tbody>
        </table></div>
        <p class="muted" style="font-size:13px;margin:14px 0 0">The check calls every endpoint once and is reused for 30 minutes, so it costs about ${ENDPOINTS.length} credits however many people open this page. One real response per endpoint is also saved in <span class="mono">docs/evidence</span>.</p>
      </div>
    </div>`;

  try {
    const r = await api('/api/endpoints');
    const byPath = new Map(r.results.map((x) => [x.path, x]));
    let ok = 0;
    for (const row of app.querySelectorAll('tr[data-path]')) {
      const x = byPath.get(row.dataset.path);
      const cell = row.querySelector('.ep-live');
      cell.classList.remove('muted');
      if (!x) {
        cell.innerHTML = '<span class="muted">not checked</span>';
        continue;
      }
      if (x.http === 200 && !x.error) ok++;
      cell.innerHTML =
        x.http === 200 && !x.error
          ? `<span class="up">HTTP 200</span> · ${esc(x.credits ?? '?')} credit${x.credits === 1 ? '' : 's'}${x.ms != null ? ` · ${esc(x.ms)} ms` : ''}`
          : `<span class="down">HTTP ${esc(x.http || '—')}</span> · ${esc(x.error || 'failed')}`;
    }
    document.getElementById('ep-status').innerHTML = `<b class="${ok === ENDPOINTS.length ? 'up' : 'down'}">${ok} of ${ENDPOINTS.length} answered</b> · checked ${esc(minutesAgo(r.checked_at))} · ${r.keyless ? 'keyless public API' : 'Pro API key'}`;
  } catch (err) {
    document.getElementById('ep-status').innerHTML = `<span class="down">${esc(err.message || 'The live check did not finish.')}</span>`;
  }
}

// ----- receipts

async function viewReceipts() {
  app.innerHTML = '<div class="skeleton">Loading receipts…</div>';
  try {
    const r = await api('/api/receipts');
    const u = await api('/api/usage').catch(() => null);
    const usagePanel =
      u && !u.keyless
        ? `<section class="stats">
            ${statTile('Credits used today', (u.used_today ?? 0).toLocaleString())}
            ${statTile('This month', (u.used_month ?? 0).toLocaleString(), `of ${(u.monthly_limit ?? 0).toLocaleString()} · ${u.monthly_limit ? ((u.used_month / u.monthly_limit) * 100).toFixed(2) : '—'}%`)}
            ${statTile('Rate limit', `${u.rate_limit_minute ?? '—'}/min`, 'calls are batched and cached')}
            ${statTile('Checked', esc(when(u.checked_at, { timeStyle: 'short' })), '<span class="mono">/v1/key/info</span>, free to call')}
          </section>`
        : '';
    app.innerHTML = `
      <div class="stack">
        <div class="page-head">
          <p class="eyebrow">Receipts</p>
          <h1>Every number is a live CoinMarketCap call.</h1>
          <p class="lede">The most recent calls this server made, with CoinMarketCap's own status timestamp, the credits it charged and the start of the raw response. Access: <b>${r.keyless ? 'keyless public API' : 'Pro API key'}</b>.</p>
        </div>
        ${usagePanel}
        ${
          r.calls.length
            ? r.calls
                .map(
                  (c) => `<details class="receipts"><summary>${esc(when(c.at, { timeStyle: 'medium' }))} · ${esc(c.endpoint)} · HTTP ${esc(c.http)} · ${esc(c.credit_count ?? '?')} credit${c.credit_count === 1 ? '' : 's'} · ${esc(c.roundtrip_ms)} ms</summary>
                  <p class="mono" style="font-size:12px;margin:8px 0 0">params ${esc(JSON.stringify(c.params))}<br/>CMC status.timestamp ${esc(c.cmc_timestamp ?? '—')}${c.error ? `<br/><span class="down">${esc(c.error)}</span>` : ''}</p>
                  <pre class="sample">${esc(c.sample)}${c.sample?.length >= 1500 ? '\n…' : ''}</pre></details>`,
                )
                .join('')
            : '<p class="muted">No calls yet on this server instance. Open the home page or run a rehearsal, then come back.</p>'
        }
      </div>`;
  } catch (err) {
    app.innerHTML = errorBox(err);
  }
}

// ---------------------------------------------------------------- router

const routes = [
  [/^\/$/, viewHome],
  [/^\/write$/, viewWrite],
  [/^\/rehearse$/, viewRehearse],
  [/^\/receipts$/, viewReceipts],
  [/^\/judges$/, viewJudges],
  [/^\/p\/([a-z0-9]{22})$/, viewLetter],
];

function render() {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  document.querySelectorAll('.top nav a').forEach((a) => a.toggleAttribute('aria-current', a.getAttribute('href') === path));
  document.querySelectorAll('.top nav a[aria-current]').forEach((a) => a.setAttribute('aria-current', 'page'));
  for (const [re, view] of routes) {
    const m = path.match(re);
    if (m) {
      window.scrollTo(0, 0);
      document.body.dataset.route = view === viewHome ? 'home' : view === viewLetter ? 'letter' : path.slice(1);
      return view(...m.slice(1));
    }
  }
  document.body.dataset.route = 'none';
  app.innerHTML = '<h1>Nothing here.</h1><p><a href="/" data-link>Back to Mast</a></p>';
}

function navigate(to) {
  history.pushState(null, '', to);
  render();
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target) return;
  e.preventDefault();
  navigate(a.getAttribute('href'));
});
window.addEventListener('popstate', render);
render();
