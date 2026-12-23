import { effectivePlan, isRunning, type Subscription } from '@plumb/access';
import { eq } from 'drizzle-orm';
import { type Db, tables } from '../db/index.ts';
import type { BillingEvent } from './provider.ts';

const { billingEvent, subscription, user } = tables;

/** What a subscription still does. Giving its plan counts for more than going on, and both for most. */
const worth = (s: Subscription): number =>
  (effectivePlan(s, Date.now()) === 'free' ? 0 : 2) + (isRunning(s) ? 1 : 0);

/** Whether news about one subscription should replace what is stored for the account. */
function replaces(
  e: BillingEvent,
  stored: Subscription & { externalId: string | null; asOf: Date },
): boolean {
  if (e.at < stored.asOf.getTime()) return false;
  // Someone who left and came back has had two. News about the first must not take away the second.
  return e.externalId === stored.externalId || worth(e.subscription) >= worth(stored);
}

/**
 * Stores what a billing event says. Providers repeat events and send them out of order, so each counts once and
 * an older one never overwrites a newer one. Returns whether anything changed.
 */
export async function applyBillingEvent(db: Db, provider: string, e: BillingEvent): Promise<boolean> {
  return db.transaction(async (tx) => {
    const isNew = await tx
      .insert(billingEvent)
      .values({ id: `${provider}:${e.id}` })
      .onConflictDoNothing()
      .returning();
    if (!isNew.length) return false;
    // Holding the account's row puts two events for the same person in line. It may also have been deleted since.
    const [known] = await tx.select({ id: user.id }).from(user).where(eq(user.id, e.userId)).for('update');
    if (!known) return false;
    const [row] = await tx.select().from(subscription).where(eq(subscription.userId, e.userId));
    const stored = row && { ...row, currentPeriodEnd: row.currentPeriodEnd?.getTime() ?? null };
    if (stored && !replaces(e, stored)) return false;

    const { plan, status, currentPeriodEnd, cancelAtPeriodEnd } = e.subscription;
    const values = {
      plan,
      status,
      currentPeriodEnd: currentPeriodEnd === null ? null : new Date(currentPeriodEnd),
      cancelAtPeriodEnd,
      provider,
      customerId: e.customerId,
      externalId: e.externalId,
      asOf: new Date(e.at),
    };
    await tx
      .insert(subscription)
      .values({ userId: e.userId, ...values })
      .onConflictDoUpdate({ target: subscription.userId, set: values });
    return true;
  });
}
