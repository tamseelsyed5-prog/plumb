import { eq } from 'drizzle-orm';
import { generateRequestDetails } from 'web-push';
import { type Db, tables } from '../db/index.ts';
import { logger } from './log.ts';
import type { Post } from './outbound.ts';

const { pushSubscription } = tables;
/** An alert from an hour ago is history, not news. */
const TTL_SECONDS = 3_600;

export interface PushMessage {
  title: string;
  body: string;
  /** Path to open. */
  url: string;
  /** A later message with the same tag replaces the earlier one. */
  tag: string;
}
export interface Pusher {
  readonly publicKey: string;
  send(userId: string, message: PushMessage): Promise<number>;
}

/** Delivers to every device an account has allowed notifications on. Returns how many accepted. */
export function createPusher(o: {
  db: Db;
  keys: { publicKey: string; privateKey: string };
  /** Push services want a way to reach whoever sends. */
  contact: string;
  post: Post;
}): Pusher {
  return {
    publicKey: o.keys.publicKey,
    async send(userId, message) {
      const devices = await o.db.select().from(pushSubscription).where(eq(pushSubscription.userId, userId));
      const results = await Promise.all(
        devices.map(async (d) => {
          try {
            const r = generateRequestDetails(
              { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } },
              JSON.stringify(message),
              { TTL: TTL_SECONDS, urgency: 'high', vapidDetails: { subject: o.contact, ...o.keys } },
            );
            const { status } = await o.post(d.endpoint, {
              headers: r.headers as Record<string, string | number>,
              body: r.body!,
            });
            // The browser withdrew this address, for example because the person blocked notifications.
            if (status === 404 || status === 410)
              await o.db.delete(pushSubscription).where(eq(pushSubscription.endpoint, d.endpoint));
            return status >= 200 && status < 300;
          } catch (e) {
            logger.warn('Push message not delivered', { error: String(e) });
            return false;
          }
        }),
      );
      return results.filter(Boolean).length;
    },
  };
}
