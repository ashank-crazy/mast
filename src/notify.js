// Delivery over ntfy.sh: a free, account-less push service with iOS/Android
// apps. Topics are public by name, so Mast suggests a long random one and the
// push itself carries no letter text, only the trigger and a link.

import { describe, usd } from './rules.js';

export const TOPIC_RE = /^[A-Za-z0-9_-]{8,64}$/;

export function pushMessage(pact, clause, snapshot) {
  const sealedDays = Math.max(0, Math.round((Date.now() - Date.parse(pact.created_at)) / 86400000));
  const then = JSON.parse(pact.sealed_snapshot);
  const fngThen = then.fng?.value;
  const fngNow = snapshot.fng?.value;
  const asset = clause.asset_id ? snapshot.assets?.[clause.asset_id] : null;
  const lines = [
    `You sealed this ${sealedDays === 0 ? 'today' : `${sealedDays} day${sealedDays === 1 ? '' : 's'} ago`}. Now: ${describe(clause)}.`,
    asset ? `${asset.symbol} is ${usd(asset.price)}.` : null,
    snapshot.wicks?.[clause.id] ? `It touched ${usd(snapshot.wicks[clause.id].value)} between two checks.` : null,
    fngThen != null && fngNow != null ? `Fear & Greed: ${fngThen} when you wrote it, ${fngNow} now.` : null,
    'Read what you told yourself before you do anything.',
  ];
  return {
    title: 'A letter from you just opened',
    body: lines.filter(Boolean).join(' '),
    click: `${pact.origin}/p/${pact.id}`,
  };
}

export async function sendPush(topic, { title, body, click }, fetchImpl = fetch) {
  if (!topic || !TOPIC_RE.test(topic)) return { sent: false, reason: 'no topic' };
  const res = await fetchImpl(`https://ntfy.sh/${topic}`, {
    method: 'POST',
    headers: { Title: title, Click: click, Tags: 'envelope_with_arrow', Priority: 'high' },
    body,
  });
  return { sent: res.ok, status: res.status };
}
