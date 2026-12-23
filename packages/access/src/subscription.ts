import type { PlanId } from './plans.ts';

/** The states Stripe uses. Other billing providers map onto them in their adapter. */
export const SUBSCRIPTION_STATUSES = [
  'trialing',
  'active',
  'past_due',
  'canceled',
  'unpaid',
  'paused',
  'incomplete',
  'incomplete_expired',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export interface Subscription {
  plan: PlanId;
  status: SubscriptionStatus;
  /** When what has been paid for ends, epoch ms. While a payment is open, that is the day it was due. */
  currentPeriodEnd: number | null;
  cancelAtPeriodEnd: boolean;
}

/**
 * Whether the payment company still keeps this subscription going, even if a payment is missing. Someone who has one
 * changes it there: buying a plan again would make them pay twice.
 */
export const isRunning = (s: Pick<Subscription, 'status'>): boolean =>
  !['canceled', 'incomplete', 'incomplete_expired'].includes(s.status);

/** Time to fix a failed payment before access is reduced. */
export const PAST_DUE_GRACE_MS = 7 * 86_400_000;

/** The plan someone is entitled to right now. A failed renewal keeps access for a week; a cancellation keeps what was paid for. */
export function effectivePlan(s: Subscription | null | undefined, now: number): PlanId {
  if (!s) return 'free';
  const end = s.currentPeriodEnd ?? 0;
  switch (s.status) {
    case 'active':
    case 'trialing':
      return s.plan;
    case 'past_due':
      return now < end + PAST_DUE_GRACE_MS ? s.plan : 'free';
    case 'canceled':
      return now < end ? s.plan : 'free';
    default:
      return 'free';
  }
}
