import type { PlanId, Subscription } from '@plumb/access';

/**
 * What Plumb needs from a payment company. Stripe, Paddle or any other fits behind this in one file; nothing
 * else in the code knows which one is in use. `docs/monetization.md` walks through adding one.
 */
export interface BillingProvider {
  readonly id: string;
  /** Where to send someone who wants to pay. */
  checkout(o: {
    user: { id: string; email: string };
    plan: PlanId;
    interval: 'month' | 'year';
    /** Pages to come back to after paying, and after changing their mind. */
    successUrl: string;
    cancelUrl: string;
  }): Promise<{ url: string }>;
  /** Where to change a card, download invoices or cancel. */
  portal(o: { customerId: string; returnTo: string }): Promise<{ url: string }>;
  /** Checks the signature and translates the event. `null` when it does not concern a subscription. Throws when the signature is wrong. */
  readWebhook(request: Request): Promise<BillingEvent | null>;
}

export interface BillingEvent {
  /** The provider's id for this event, to recognize one that is sent twice. */
  id: string;
  /** When it became true. */
  at: number;
  userId: string;
  customerId: string;
  /** The provider's id for the subscription. */
  externalId: string;
  subscription: Subscription;
}
