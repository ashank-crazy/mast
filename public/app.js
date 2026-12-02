// Mast front end. No framework: a small router, template strings and
// hand-drawn SVG. Every user-written string goes through esc().

import { KINDS, ACTIONS, METRICS, lineOf, isCrossed, directionOf, fngLabel, formatMetric, metricValue, usd } from '/shared/rules.js';

const app = document.getElementById('app');

// ---------------------------------------------------------------- helpers

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const pct = (x, digits = 1) => (x === null || x === undefined || Number.isNaN(x) ? '—' : `${x >= 0 ? '+' : ''}${x.toFixed(digits)}%`);
const signClass = (x) => (x > 0 ? 'up' : x < 0 ? 'down' : '');
const big = (n) => {
  if (n === null || n === undefined) return '—';
  const abs = Math.abs(n);
  if (abs >= 1e12) return `$${(n / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  return usd(n);
};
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

let assetsPromise = null;
const loadAssets = () => (assetsPromise ??= api('/api/assets').catch((e) => ((assetsPromise = null), Promise.reject(e))));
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

function thenNowRow(label, thenHtml, nowHtml) {
  return { label, thenHtml, nowHtml };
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
        `<div class="v">${now.global.btc_dominance?.toFixed(1)}%<small>${dd >= 0 ? '+' : ''}${dd.toFixed(1)} pts</small></div>`,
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
      ${rows.map((r) => `<div class="tn-row"><div class="k">${esc(r.label)}</div>${r[key]}</div>`).join('')}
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
          <p class="hero-links" id="hero-links"><a href="/write?template=testdrive" data-link>Take a test drive: a letter that opens within the hour</a></p>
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
    const m = await api('/api/market');
    const btc = m.assets?.[1];
    const eth = m.assets?.[1027];
    document.getElementById('today').innerHTML = `
      <div class="stamp-head"><span class="eyebrow" style="margin:0">The sea right now</span><span class="mono muted" style="font-size:12px">${esc(when(m.taken_at))}</span></div>
      <div class="gauge-wrap">${gauge(m.fng.value, m.fng.classification || m.fng_label)}<p class="mood-line">${esc(moodLine(m.fng.value))}</p></div>
      <dl class="kv">
        ${btc ? `<div><dt>BTC</dt><dd>${usd(btc.price)}<small class="${signClass(btc.pct_30d)}">${pct(btc.pct_30d)} 30d</small></dd></div>` : ''}
        ${eth ? `<div><dt>ETH</dt><dd>${usd(eth.price)}<small class="${signClass(eth.pct_30d)}">${pct(eth.pct_30d)} 30d</small></dd></div>` : ''}
        ${m.global ? `<div><dt>Total market cap</dt><dd>${big(m.global.total_market_cap)}</dd></div><div><dt>BTC dominance</dt><dd>${m.global.btc_dominance?.toFixed(1)}%</dd></div>` : ''}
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
}

// ----- write

// Rehearsals can only replay what has daily history: prices and Fear & Greed.
const REHEARSE_KINDS = ['drop_pct', 'price_below', 'rise_pct', 'price_above', 'fng_at_most', 'fng_at_least'];
const KIND_ORDER = [...REHEARSE_KINDS, 'alt_at_least', 'alt_at_most', 'dom_above', 'dom_below'];
const KIND_TEXT = {
  drop_pct: 'drops by (%)',
  price_below: 'falls below ($)',
  rise_pct: 'rises by (%)',
  price_above: 'rises above ($)',
  fng_at_most: 'Fear & Greed ≤',
  fng_at_least: 'Fear & Greed ≥',
  alt_at_least: 'Altcoin Season ≥',
  alt_at_most: 'Altcoin Season ≤',
  dom_above: 'BTC dominance above (%)',
  dom_below: 'BTC dominance below (%)',
};

function roundNice(n) {
  if (!n) return n;
  const mag = 10 ** Math.floor(Math.log10(n) - 1);
  return Math.round(n / mag) * mag;
}

function defaultThreshold(kind, price, fng, market = null) {
  const alt = metricValue(market, 'altseason') ?? 50;
  const dom = metricValue(market, 'btc_dom') ?? 55;
  switch (kind) {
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
      threshold: Number(params.get('threshold')) || defaultThreshold(firstKind, firstAsset.price, fng, market),
      action: ACTIONS[params.get('action')] ? params.get('action') : 'hold',
      action_note: '',
    },
  ];

  app.innerHTML = `
    ${assetDatalist(assets)}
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
    fng: { value: fng },
    altseason: market.altseason,
    global: market.global,
  });

  function ruleText(r) {
    const a = byId.get(r.asset_id);
    const k = KINDS[r.kind];
    if (!k) return '';
    const sealed = { ...r, sealed_price: a?.price, asset_symbol: a?.symbol };
    let when;
    if (k.metric) when = `${esc(k.label)} <b>${esc(formatMetric(k.metric, Number(r.threshold)))}</b>`;
    else if (k.unit === 'pct') when = `${esc(a?.symbol)} ${esc(k.label)} <b>${esc(r.threshold)}%</b> (to ${usd(lineOf(sealed))})`;
    else when = `${esc(a?.symbol)} ${esc(k.label)} <b>${usd(Number(r.threshold))}</b>`;
    let dist = '';
    if (k.asset && a) {
      const line = lineOf(sealed);
      const crossed = isCrossed(sealed, reading());
      const away = Math.abs(line / a.price - 1) * 100;
      dist = crossed
        ? `<span class="dist down">Already crossed: ${esc(a.symbol)} is ${usd(a.price)}. Pick a line it hasn't reached.</span>`
        : `<span class="dist">${esc(a.symbol)} is ${usd(a.price)} now · ${away.toFixed(away < 1 ? 2 : 1)}% away</span>`;
    } else if (k.metric) {
      const m = METRICS[k.metric];
      const v = metricValue(reading(), k.metric);
      const crossed = isCrossed(r, reading());
      const gap = v === null ? null : Math.abs(v - Number(r.threshold));
      dist =
        v === null
          ? `<span class="dist down">CoinMarketCap has no ${esc(m.name)} reading right now.</span>`
          : crossed
            ? `<span class="dist down">Already crossed: ${esc(m.name)} reads ${formatMetric(k.metric, v)}.</span>`
            : `<span class="dist">${esc(m.name)} reads ${formatMetric(k.metric, v)} now · ${m.suffix ? gap.toFixed(1) : Math.round(gap)} points away</span>`;
    }
    return `When ${when}, I will: <b>${esc(ACTIONS[r.action])}</b>${r.action_note ? ` <i>${esc(r.action_note)}</i>` : ''}${dist}`;
  }

  function renderPreview() {
    document.getElementById('preview').innerHTML = rules.map((r, i) => `<p style="margin:0 0 14px"><span class="mono muted" style="font-size:12px">RULE ${i + 1}</span><br/>${ruleText(r)}</p>`).join('');
  }

  function renderRules() {
    rulesEl.innerHTML = rules
      .map((r, i) => {
        const a = byId.get(r.asset_id);
        const isFng = !KINDS[r.kind].asset;
        return `<div class="rule-row" data-i="${i}">
          <div class="rule-line">
            <span class="w">IF</span>
            <input aria-label="Asset" list="asset-list" data-f="asset" value="${esc(a && !isFng ? assetLabel(a) : '')}" ${isFng ? 'disabled placeholder="(market-wide)"' : ''}/>
            <select aria-label="Condition" data-f="kind">${KIND_ORDER.map((k) => `<option value="${k}" ${k === r.kind ? 'selected' : ''}>${esc(KIND_TEXT[k])}</option>`).join('')}</select>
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
      if (a) r.asset_id = a.id;
    } else if (f === 'threshold') r.threshold = e.target.value;
    else if (f === 'action' || f === 'action_note') r[f] = e.target.value;
    renderPreview();
  });
  rulesEl.addEventListener('change', (e) => {
    const row = e.target.closest('.rule-row');
    if (!row || e.target.dataset.f !== 'kind') return;
    const r = rules[Number(row.dataset.i)];
    r.kind = e.target.value;
    r.threshold = defaultThreshold(r.kind, byId.get(r.asset_id)?.price, fng, market);
    renderRules();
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
  const metric = KINDS[c.kind]?.metric;
  return metric ? metricValue(snap, metric) : snap?.assets?.[c.asset_id]?.price ?? null;
}
const showWatched = (c, v) => (KINDS[c.kind]?.metric ? formatMetric(KINDS[c.kind].metric, v) : usd(v));

function travelled(c, pact) {
  // How much of the way from the sealed reading to the line the market has already moved.
  const metric = KINDS[c.kind]?.metric;
  const from = metric ? watched(c, pact.sealed) : c.sealed_price;
  const now = watched(c, pact.live);
  if (from == null || now == null) return null;
  const total = c.line - from;
  if (!total) return 1;
  return Math.max(0, Math.min(1, (now - from) / total));
}

function ruleCard(c, pact) {
  const fired = Boolean(c.fired_at);
  const badge = c.verdict
    ? `<span class="badge ${c.verdict}">${c.verdict === 'kept' ? 'Kept' : 'Broken'}</span>`
    : fired
      ? '<span class="badge fired">Line crossed</span>'
      : '<span class="badge armed">Armed</span>';
  let meter = '';
  const metric = KINDS[c.kind]?.metric;
  if (!fired) {
    const t = travelled(c, pact);
    const nowV = watched(c, pact.live);
    const away =
      c.distance == null ? '' : metric ? `${METRICS[metric].suffix ? c.distance.toFixed(1) : Math.round(c.distance)} points away` : `${(c.distance * 100).toFixed(c.distance < 0.01 ? 2 : 1)}% away`;
    meter =
      t === null
        ? ''
        : `<div class="meter" aria-hidden="true"><i style="width:${(t * 100).toFixed(1)}%"></i></div>
           <div class="meter-label">${metric ? `${esc(METRICS[metric].name)} now ${showWatched(c, nowV)}` : `${esc(c.asset_symbol)} now ${usd(nowV)}`} · line ${showWatched(c, c.line)} · ${away}</div>`;
  } else {
    const nowP = metric ? null : pact.live?.assets?.[c.asset_id]?.price;
    const since = nowP ? ` · ${usd(nowP)} now, <span class="${signClass(nowP - c.fired_value)}">${pct((nowP / c.fired_value - 1) * 100)}</span> since` : '';
    meter = `<div class="meter-label">Crossed ${esc(when(c.fired_at))} at ${showWatched(c, c.fired_value)}${since}</div>`;
  }
  const canJudge = fired && pact.status === 'opened' && !c.verdict && !pact.sample;
  return `<li>
    <div style="display:flex;justify-content:space-between;gap:10px;align-items:start"><div class="when">When ${esc(c.text)}</div>${badge}</div>
    <div class="then">You said: <b>${esc(c.action_label)}</b>${c.action_note ? ` <i>${esc(c.action_note)}</i>` : ''}</div>
    ${meter}
    ${canJudge ? `<div class="verdict-row" data-judge="${c.id}"><button class="btn" data-v="kept">I kept my word</button><button class="btn ghost" data-v="broke">I broke it</button></div>` : ''}
  </li>`;
}

async function viewLetter(id) {
  app.innerHTML = '<div class="skeleton">Fetching your letter…</div>';
  let pact;
  try {
    pact = await api(`/api/pacts/${id}`);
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
        <p class="lede" style="margin:0 auto">It opens itself when one of the lines below is crossed. ${pact.has_push ? 'Your phone will get a push the moment it does.' : 'Check back here, or bookmark this page.'}</p>
        <div class="link-box"><input readonly value="${esc(link)}" aria-label="Private link to this letter" id="link"/><button class="btn ghost" id="copy">Copy</button></div>
        <p class="hint" style="text-align:center">This link is the only key. Anyone who has it can read the letter once it opens.</p>
        ${topic ? `<p class="hint" style="text-align:center">ntfy topic: <span class="mono">${esc(topic)}</span></p>` : ''}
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
  const isF = clause.kind.startsWith('fng_');
  const ys = s.map((p) => p.price);
  if (!isF) ys.push(r.line);
  let lo = Math.min(...ys);
  let hi = Math.max(...ys);
  const span = hi - lo || hi * 0.1;
  lo -= span * 0.06;
  hi += span * 0.06;
  const plotH = H - pad.t - pad.b;
  const x = (i) => pad.l + (i / Math.max(1, s.length - 1)) * (W - pad.l - pad.r);
  const y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * plotH;
  const path = s.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.price).toFixed(1)}`).join('');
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
    const cy = y(s[i].price);
    const ty = above ? cy - 14 : cy + 22;
    const anchor = cx > W - 140 ? 'end' : cx < pad.l + 80 ? 'start' : 'middle';
    return `<line x1="${cx}" x2="${cx}" y1="${pad.t}" y2="${H - pad.b}" class="grid" stroke-dasharray="2 4"/>
      <circle cx="${cx}" cy="${cy}" r="6" class="${cls}" stroke="var(--night)" stroke-width="2"/>
      <text x="${cx}" y="${ty}" text-anchor="${anchor}" class="mark-label" fill="var(--foam)">${esc(label)}</text>`;
  };

  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Price history with the day the letter was sealed and the day it would have opened">
    ${ticks.map((t) => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}" class="grid"/><text x="${pad.l - 8}" y="${y(t) + 4}" text-anchor="end" class="axis">${usd(t).replace(/\.\d+$/, '')}</text>`).join('')}
    ${months.map((i) => `<text x="${x(i)}" y="${H - pad.b + 14}" text-anchor="middle" class="axis">${new Date(s[i].day + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' })}</text>`).join('')}
    ${!isF ? `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(r.line)}" y2="${y(r.line)}" class="line-rule"/><text x="${W - pad.r}" y="${y(r.line) - 6}" text-anchor="end" class="rule-label">your line ${usd(r.line)}</text>` : ''}
    <defs><linearGradient id="area-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--dusk)" stop-opacity="0.22"/><stop offset="1" stop-color="var(--dusk)" stop-opacity="0"/></linearGradient></defs>
    <path d="${path}L${x(s.length - 1).toFixed(1)} ${H - pad.b}L${x(0).toFixed(1)} ${H - pad.b}Z" class="area"/>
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
        <p class="lede">Pick a day you could have written a letter. Mast replays the past year of CoinMarketCap prices and Fear &amp; Greed readings to show when it would have opened, how that day felt, and what happened next. Sometimes keeping your word costs money. Mast will say so.</p>
      </div>
      <form class="paper" id="rh">
        <div class="controls">
          <label class="field"><span>Asset</span><input list="asset-list" name="asset" value="${esc(assetLabel(byId.get(1) ?? assets[0]))}"/></label>
          <label class="field"><span>Sealed on</span><input type="date" name="sealed_on" min="${isoDay(-350)}" max="${isoDay(-14)}"/></label>
          <label class="field"><span>Opens when</span><select name="kind">${REHEARSE_KINDS.map((k) => `<option value="${k}" ${k === state.kind ? 'selected' : ''}>${esc(KIND_TEXT[k])}</option>`).join('')}</select></label>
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
      const r = await api('/api/rehearse', { method: 'POST', body: state });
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
                ${stat('Days it stayed sealed', r.opened.days_waited, `${day(r.sealed.day)} → ${day(r.opened.day)}`)}
                ${stat('Fear & Greed that day', r.opened.fng ?? '—', esc(r.opened.fng_label ?? ''), '')}
                ${stat('Worst after opening', pct(af.worst.change * 100), `${usd(af.worst.price)} on ${day(af.worst.day)}`, signClass(af.worst.change))}
                ${stat(af.d30 ? '30 days after opening' : 'Since opening', pct((af.d30 ?? af.now).change * 100), usd((af.d30 ?? af.now).price), signClass((af.d30 ?? af.now).change))}
                ${stat('90 days after', af.d90 ? pct(af.d90.change * 100) : '—', af.d90 ? usd(af.d90.price) : 'not yet', af.d90 ? signClass(af.d90.change) : '')}
                ${stat('Today vs opening', pct(af.now.change * 100), `${usd(af.now.price)} on ${day(af.now.day)}`, signClass(af.now.change))}
                ${stat('Back to the sealed price', af.recovered ? `${af.recovered.days} days` : 'not yet', af.recovered ? day(af.recovered.day) : `needs ${usd(r.sealed.price)}`)}
                ${stat('Price when sealed', usd(r.sealed.price), r.sealed.fng != null ? `F&G ${r.sealed.fng} · ${esc(r.sealed.fng_label)}` : '')}
              </section>
              ${thenNow(
                { fng: r.sealed.fng != null ? { value: r.sealed.fng } : null, assets: { [r.asset_id]: { symbol: sym, price: r.sealed.price, pct_30d: r.sealed.pct_30d } } },
                { fng: r.opened.fng != null ? { value: r.opened.fng } : null, assets: { [r.asset_id]: { symbol: sym, price: r.opened.price } } },
                { thenTitle: 'The day you sealed it', nowTitle: 'The day it opened', thenWhen: day(r.sealed.day), nowWhen: day(r.opened.day) },
              )}`
            : ''
        }
        <div class="btn-row"><a class="btn seal" href="${write}" data-link>Seal this rule for real, from today's price</a><span class="muted" style="font-size:14px">Daily closes from <span class="mono">/v2/cryptocurrency/quotes/historical</span> and <span class="mono">/v3/fear-and-greed/historical</span>.</span></div>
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
    form.threshold.value = { drop_pct: 20, rise_pct: 30, fng_at_most: 20, fng_at_least: 75 }[form.kind.value] ?? Math.round((byId.get(state.asset_id)?.price ?? 100) * 0.8);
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
  run();
}

// ----- receipts

async function viewReceipts() {
  app.innerHTML = '<div class="skeleton">Loading receipts…</div>';
  try {
    const r = await api('/api/receipts');
    app.innerHTML = `
      <div class="stack">
        <div class="page-head">
          <p class="eyebrow">Receipts</p>
          <h1>Every number is a live CoinMarketCap call.</h1>
          <p class="lede">The most recent calls this server made, with CoinMarketCap's own status timestamp, the credits it charged and the start of the raw response. Access: <b>${r.keyless ? 'keyless public API' : 'Pro API key'}</b>.</p>
        </div>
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
