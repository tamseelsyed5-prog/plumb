import { type AlertFiring, type AlertRule, describeAlert, formatMetric } from '@plumb/core';
import type { Post } from '../lib/outbound.ts';

const RETRY_AFTER_MS = [2_000, 15_000];

export interface WebhookMessage {
  rule: AlertRule;
  firing: AlertFiring;
  text: string;
}
export const firingText = (rule: AlertRule, value: number): string =>
  `${describeAlert(rule)}. Now ${formatMetric(rule.metric, value)}`;

/** Slack and Discord each accept one fixed shape. Everyone else gets the figures. */
export function webhookBody(url: string, { rule, firing, text }: WebhookMessage): string {
  const { hostname } = new URL(url);
  const said = rule.note ? `${text}. ${rule.note}` : text;
  if (hostname === 'hooks.slack.com') return JSON.stringify({ text: said });
  if (hostname === 'discord.com' || hostname === 'discordapp.com') return JSON.stringify({ content: said });
  return JSON.stringify({
    text: said,
    alert: {
      id: rule.id,
      base: rule.base,
      metric: rule.metric,
      condition: rule.condition,
      threshold: rule.value,
      note: rule.note ?? null,
    },
    value: firing.value,
    time: new Date(firing.time).toISOString(),
  });
}

/** Tries up to three times. Returns `ok`, or what went wrong in words for the person who set the alert. */
export async function deliverWebhook(
  url: string,
  message: WebhookMessage,
  o: { post: Post; allowPrivate: boolean; retryAfterMs?: readonly number[] },
): Promise<string> {
  const waits = o.retryAfterMs ?? RETRY_AFTER_MS;
  for (let i = 0; ; i++) {
    let problem: string;
    let final = false;
    try {
      const { status } = await o.post(url, {
        headers: { 'content-type': 'application/json', 'user-agent': 'Plumb' },
        body: webhookBody(url, message),
        allowPrivate: o.allowPrivate,
      });
      if (status >= 200 && status < 300) return 'ok';
      problem = `Answered ${status}`;
      // The address itself is wrong. Trying again will not change that.
      final = status < 500 && status !== 429 && status !== 408;
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
      final = e instanceof Error && e.name === 'BlockedAddress';
    }
    if (final || i >= waits.length) return problem;
    await new Promise((r) => setTimeout(r, waits[i]));
  }
}
