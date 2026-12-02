// Delivery over Telegram, next to ntfy. A sealed letter carries a random
// tg_code; its page links to t.me/<bot>?start=<tg_code>. When the writer taps
// Start, Telegram calls our webhook with "/start <tg_code>" and the chat is
// linked to that letter. When the market opens the letter, the cron sends the
// same message as the ntfy push: the trigger and a link, never the letter.
//
// Needs one secret, TELEGRAM_BOT_TOKEN. The webhook's secret token is derived
// from it, and `npm run telegram -- <origin>` registers the webhook.

const API = 'https://api.telegram.org';

/** The secret Telegram sends back in X-Telegram-Bot-Api-Secret-Token, derived from the bot token. */
export async function webhookSecret(token) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`mast-telegram-webhook:${token}`)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 48);
}

export async function telegramCall(token, method, body, fetchImpl = fetch) {
  const res = await fetchImpl(`${API}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: Boolean(res.ok && data.ok), status: res.status, result: data.result, description: data.description };
}

const isPublicHttps = (url) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !/^(localhost|127\.|\[::1\])/.test(u.hostname);
  } catch {
    return false;
  }
};

/** Send one message; the link becomes a button where Telegram allows it (public https only). */
export async function sendTelegram(token, chatId, { title, body, click }, fetchImpl = fetch) {
  if (!token || !chatId) return { sent: false, reason: 'not linked' };
  const button = isPublicHttps(click);
  const res = await telegramCall(
    token,
    'sendMessage',
    {
      chat_id: chatId,
      text: `${title}\n\n${body}${button ? '' : `\n\n${click}`}`,
      disable_web_page_preview: true,
      ...(button ? { reply_markup: { inline_keyboard: [[{ text: 'Read your letter', url: click }]] } } : {}),
    },
    fetchImpl,
  );
  return { sent: res.ok, status: res.status };
}

export const TG_CODE_RE = /^[a-z0-9]{16,32}$/;

/**
 * Handle one webhook update. Returns what to reply (or null). Commands:
 *   /start <code>  link this chat to the letter with that code
 *   /start         what Mast is
 *   /stop          unlink this chat from every letter
 */
export async function handleUpdate(env, update, origin) {
  const msg = update?.message;
  const chatId = msg?.chat?.id;
  const text = String(msg?.text || '').trim();
  if (!chatId || !text) return null;

  const [command, arg] = text.split(/\s+/, 2);
  const cmd = command.replace(/@\w+$/, '').toLowerCase();

  if (cmd === '/start' && arg && TG_CODE_RE.test(arg)) {
    const pact = await env.DB.prepare('SELECT id, created_at, status, origin FROM pacts WHERE tg_code = ?').bind(arg).first();
    if (!pact) return 'I could not find that letter. Open it in Mast and tap “Get it on Telegram” again.';
    const link = `${pact.origin}/p/${pact.id}`;
    if (pact.status !== 'sealed') return `That letter has already opened. Read it here: ${link}`;
    await env.DB.prepare('UPDATE pacts SET tg_chat_id = ? WHERE id = ?').bind(String(chatId), pact.id).run();
    const sealed = new Date(pact.created_at).toUTCString().slice(0, 16);
    return `Linked to the letter you sealed on ${sealed}. When the market crosses one of its lines, I will message you here with a link. I never see or send the letter itself. Send /stop to unlink.`;
  }
  if (cmd === '/stop') {
    const r = await env.DB.prepare('UPDATE pacts SET tg_chat_id = NULL WHERE tg_chat_id = ?').bind(String(chatId)).run();
    const n = r.meta?.changes ?? 0;
    return n ? `Unlinked from ${n} letter${n === 1 ? '' : 's'}. You will get no more messages from me.` : 'This chat is not linked to any letter.';
  }
  return `Mast hands you back the rules you wrote while you were calm, the moment the market crosses one of your lines. Write a letter at ${origin}/write, then tap “Get it on Telegram” on its page.`;
}

/** The bot's @username, from getMe, cached by the caller. */
export async function botUsername(token, fetchImpl = fetch) {
  const res = await telegramCall(token, 'getMe', {}, fetchImpl);
  return res.ok ? res.result?.username ?? null : null;
}
