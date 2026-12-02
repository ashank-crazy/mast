-- Telegram delivery: each letter gets a random code for t.me/<bot>?start=<code>,
-- and the chat that started the bot with it. Databases created before
-- December 2026 need these; new ones get them from schema.sql.
ALTER TABLE pacts ADD COLUMN tg_code TEXT;
ALTER TABLE pacts ADD COLUMN tg_chat_id TEXT;
CREATE INDEX IF NOT EXISTS pacts_by_tg_code ON pacts(tg_code);
