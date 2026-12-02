-- Mast storage (Cloudflare D1 / SQLite).
-- A pact is one sealed letter. Its id is a 128-bit random capability: whoever
-- holds the link can read it, and nobody else can find it.

CREATE TABLE IF NOT EXISTS pacts (
  id               TEXT PRIMARY KEY,
  created_at       TEXT NOT NULL,
  origin           TEXT NOT NULL,           -- site origin, used to build links in notifications
  signer           TEXT,                    -- optional name the letter is signed with
  letter           TEXT NOT NULL,           -- JSON: { why, wrong, note }
  cooling_minutes  INTEGER NOT NULL DEFAULT 0,
  ntfy_topic       TEXT,                    -- optional push channel (ntfy.sh)
  status           TEXT NOT NULL DEFAULT 'sealed',  -- sealed | opened
  sealed_snapshot  TEXT NOT NULL,           -- JSON snapshot at writing time
  opened_at        TEXT,
  opened_reason    TEXT,                    -- trigger | early
  opened_snapshot  TEXT,                    -- JSON snapshot at opening time
  tg_code          TEXT,                    -- random code for t.me/<bot>?start=<code>
  tg_chat_id       TEXT                     -- Telegram chat linked to this letter, if any
);

CREATE TABLE IF NOT EXISTS clauses (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  pact_id       TEXT NOT NULL REFERENCES pacts(id) ON DELETE CASCADE,
  position      INTEGER NOT NULL,
  kind          TEXT NOT NULL,              -- price_below | price_above | drop_pct | rise_pct | fng_at_most | fng_at_least
                                            -- | ath_drawdown | visited_top | sector_rise_pct | sector_drop_pct
                                            -- | alt_at_least | alt_at_most | dom_above | dom_below (see public/shared/rules.js)
  asset_id      INTEGER,                    -- CoinMarketCap id (null for market-wide and sector rules)
  asset_symbol  TEXT,                       -- coin symbol, or the sector's name
  target_id     TEXT,                       -- CMC category id for sector rules
  threshold     REAL NOT NULL,
  sealed_price  REAL,                       -- price (or sector market cap) when sealed; anchors % rules
  action        TEXT NOT NULL,              -- hold | buy | sell | wait | review
  action_note   TEXT,
  fired_at      TEXT,
  fired_value   REAL,                       -- the reading that crossed the line (a wick's low or high when caught by OHLCV)
  verdict       TEXT,                       -- kept | broke
  verdict_at    TEXT
);

CREATE INDEX IF NOT EXISTS clauses_by_pact ON clauses(pact_id);
CREATE INDEX IF NOT EXISTS pacts_by_tg_code ON pacts(tg_code);
CREATE INDEX IF NOT EXISTS clauses_armed ON clauses(fired_at) WHERE fired_at IS NULL;
