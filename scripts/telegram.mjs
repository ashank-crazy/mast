// Registers Mast's Telegram webhook, commands and description.
//
//   1. Create a bot with @BotFather and copy its token.
//   2. npx wrangler secret put TELEGRAM_BOT_TOKEN      (and/or TELEGRAM_BOT_TOKEN=... in .dev.vars)
//   3. npm run telegram -- https://your-mast.workers.dev
//
// The token is read from the environment or .dev.vars and is never printed.

import { readFileSync } from 'node:fs';
import { telegramCall, webhookSecret } from '../src/telegram.js';

function fromDevVars(name) {
  try {
    const line = readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8')
      .split('\n')
      .find((l) => l.startsWith(`${name}=`));
    return line?.slice(name.length + 1).trim() || undefined;
  } catch {
    return undefined;
  }
}

const token = process.env.TELEGRAM_BOT_TOKEN || fromDevVars('TELEGRAM_BOT_TOKEN');
if (!token) {
  console.error('Set TELEGRAM_BOT_TOKEN in the environment or .dev.vars first.');
  process.exit(1);
}
const origin = (process.argv[2] || 'https://mast.tameimpala.workers.dev').replace(/\/+$/, '');
if (!origin.startsWith('https://')) {
  console.error('Telegram only calls https webhooks. Pass your deployed origin, e.g. https://mast.example.workers.dev');
  process.exit(1);
}

const me = await telegramCall(token, 'getMe');
if (!me.ok) {
  console.error(`getMe failed: ${me.description || me.status}. Is the token right?`);
  process.exit(1);
}
const steps = [
  ['setWebhook', { url: `${origin}/api/telegram/webhook`, secret_token: await webhookSecret(token), allowed_updates: ['message'], drop_pending_updates: true }],
  ['setMyCommands', { commands: [{ command: 'start', description: 'What Mast is' }, { command: 'stop', description: 'Unlink this chat from your letters' }] }],
  ['setMyShortDescription', { short_description: 'Letters to your future self, opened by the market. Powered by CoinMarketCap.' }],
  ['setMyDescription', { description: 'Mast messages you the moment the market crosses a line you drew in a letter to yourself. It sends the trigger and a link, never the letter. Write one at ' + origin + '/write' }],
];
for (const [method, body] of steps) {
  const r = await telegramCall(token, method, body);
  console.log(`${method}: ${r.ok ? 'ok' : `failed (${r.description || r.status})`}`);
}
console.log(`Bot @${me.result.username} now delivers for ${origin}. Restart \`wrangler dev\` or redeploy if you just added the secret.`);
