# Selling subscriptions

Plumb starts out open: everyone has every feature, and nothing is sold. Accounts, roles, plans, limits and feature flags are already in place, though, so turning on paid plans takes one new file, two settings and a price list.

This page explains how access works, how to change what a plan includes, and how to connect a payment company.

## How access is decided

Four questions are kept apart on purpose:

| Question | Decided by | Lives in |
| --- | --- | --- |
| May this person manage the site? | Their **role**: user, support or admin | `packages/access/src/roles.ts` |
| What have they paid for? | Their **plan**: free, plus or pro | `packages/access/src/plans.ts` and `subscription.ts` |
| Is this feature switched on at all? | A **feature flag** | `packages/access/src/flags.ts`, changed under Admin → Features |
| Is anything sold here? | `BILLING_MODE` | `.env` |

`resolveAccess()` answers all four at once. The result is an `AccessSnapshot`, a small piece of JSON with every permission, feature, limit and flag spelled out. The server works it out for each request. The web app gets the same snapshot from `GET /api/me`, so both sides follow the same rules.

Three habits keep this easy to change:

- Code asks for a **feature or a limit by name**, never for a plan. `plans.ts` is the only file that knows which plan includes what.
- **Roles and plans never mix.** An administrator does not get paid features for free, and paying never gives staff rights.
- **Flags are for releases and emergencies**, not for selling. A flag that is off hides the feature from everyone.

### In the web app

```tsx
// Shows the strategy tester, or a short note about the plan that includes it.
<Gate feature="backtest">
  <Tester />
</Gate>

// For single buttons and menu items.
const canExport = useFeature('export.csv');

// Before adding one more. Explains the limit when there is no room.
if (!hasRoom('alerts', active, navigate)) return;
```

### On the server

```ts
// Answers 402 when the plan does not include it.
.post('/webhook/test', requireEntitlement('alerts.webhook'), handler)

// Answers 403 when the role may not do it.
.get('/users', requirePermission('users:read'), handler)
```

### What is locked where

| Feature or limit | In the interface | On the server |
| --- | --- | --- |
| Alerts, watchlists, portfolios, saved screens | yes | yes, when they are saved to the account |
| Funding, open interest and liquidation alerts | yes | yes, they do not fire |
| Webhook alerts | yes | yes, they are not sent |
| Charts per layout | yes | no |
| Liquidation levels, order book heatmap, funding arbitrage, strategy tester, CSV export | yes | no |

The last two rows run entirely in the browser, on data the browser gets straight from the exchanges. That makes them fast and costs you nothing to run, but it also means that someone who edits the code in their own browser can unlock them. For most products that is fine: people pay for convenience, sync and alerts that run around the clock. If you need a hard lock on one of them, move its calculation or its data behind a server route with `requireEntitlement()`.

## Change what a plan includes

Edit `packages/access/src/plans.ts`. The Plans page, the locks in the interface and the checks on the server all read this one table.

- **Move a feature to another plan:** move its name from one `features` list to another.
- **Change a limit:** change the number. `null` means no limit.
- **Add a feature:** add it to `FEATURES`, list it in the plans that include it, and put a `<Gate>` around it.
- **Set the prices to show:** replace `price: null` with whole dollars, such as `{ month: 12, year: 120 }`. The payment company decides what is really charged, so keep the two the same.

To see the app the way someone on a plan would, open Plans and use "Try the split". In open mode the page is not in the navigation, but `/plans` works.

## Give someone a plan by hand

Under Admin → People, "Give a plan" gives any account a plan, for a number of days or without an end. This works without a payment company, which is handy for testers and partners. It leaves accounts that pay for themselves alone.

## Connect Stripe

Everything a payment company has to do is described by `BillingProvider` in `apps/server/src/billing/provider.ts`: open a checkout page, open a page to manage the subscription, and translate its messages. Nothing else in the code knows which company it is.

The code below was compiled and run against `stripe` 23.4.0 in December 2026, with signed test events and a stand-in for Stripe's servers. It has not been used with a real Stripe account yet, so go through a purchase in a Stripe sandbox before you go live.

### 1. Add the package

```bash
pnpm --filter @plumb/server add --save-exact stripe
```

### 2. Add the provider

Save this as `apps/server/src/billing/stripe.ts`:

```ts
import { isPlan, SUBSCRIPTION_STATUSES } from '@plumb/access';
import Stripe from 'stripe';
import type { BillingProvider } from './provider.ts';

export function stripeBilling(secretKey: string, webhookSecret: string): BillingProvider {
  const stripe = new Stripe(secretKey);
  return {
    id: 'stripe',

    async checkout({ user, plan, interval, successUrl, cancelUrl }) {
      // Prices are found by name, so a new price needs no change here.
      const { data } = await stripe.prices.list({ lookup_keys: [`${plan}_${interval}`], limit: 1 });
      if (!data[0]) throw new Error(`Stripe has no price with the lookup key ${plan}_${interval}`);
      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        line_items: [{ price: data[0].id, quantity: 1 }],
        customer_email: user.email,
        // This is how a payment finds its way back to an account.
        subscription_data: { metadata: { userId: user.id } },
        success_url: successUrl,
        cancel_url: cancelUrl,
      });
      return { url: session.url! };
    },

    async portal({ customerId, returnTo }) {
      const { url } = await stripe.billingPortal.sessions.create({
        customer: customerId,
        return_url: returnTo,
      });
      return { url };
    },

    async readWebhook(request) {
      const event = await stripe.webhooks.constructEventAsync(
        await request.text(),
        request.headers.get('stripe-signature') ?? '',
        webhookSecret,
      );
      if (!event.type.startsWith('customer.subscription.')) return null;
      // Events can arrive in any order, so what counts is what Stripe says now.
      const at = Date.now();
      const { id } = event.data.object as Stripe.Subscription;
      const s = await stripe.subscriptions.retrieve(id, { expand: ['latest_invoice'] });
      const { userId } = s.metadata;
      const item = s.items.data[0];
      // Sold some other way, not through this app.
      if (!userId || !item) return null;
      const { plan } = item.price.metadata;
      if (!isPlan(plan)) throw new Error(`The price ${item.price.id} does not say which plan it is for`);
      // Stripe starts the next period even when its payment fails. What was paid for ended with that invoice.
      const invoice = typeof s.latest_invoice === 'object' ? s.latest_invoice : null;
      const paidUntil = s.status === 'past_due' && invoice ? invoice.created : item.current_period_end;
      return {
        id: event.id,
        at,
        userId,
        customerId: typeof s.customer === 'string' ? s.customer : s.customer.id,
        externalId: s.id,
        subscription: {
          plan,
          status: SUBSCRIPTION_STATUSES.find((known) => known === s.status) ?? 'incomplete',
          currentPeriodEnd: (s.ended_at ?? paidUntil) * 1000,
          cancelAtPeriodEnd: s.cancel_at_period_end || s.cancel_at !== null,
        },
      };
    },
  };
}
```

### 3. Add two settings

In `apps/server/src/env.ts`, next to `BILLING_MODE`:

```ts
STRIPE_SECRET_KEY: z.string().optional(),
STRIPE_WEBHOOK_SECRET: z.string().optional(),
```

Describe both in `.env.example` too. A test fails if a setting is missing there:

```ini
# From Stripe, under Developers. The second one belongs to the webhook address.
#STRIPE_SECRET_KEY=
#STRIPE_WEBHOOK_SECRET=
```

### 4. Hand it to the server

In `apps/server/src/main.ts`, replace `billing: null` with:

```ts
billing:
  env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET
    ? stripeBilling(env.STRIPE_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET)
    : null,
```

### 5. Set up Stripe

1. **Create a product for each paid plan, with a monthly and a yearly price.** Give each price a [lookup key](https://docs.stripe.com/products-prices/manage-prices): `plus_month`, `plus_year`, `pro_month` and `pro_year`. Add the metadata `plan` with the value `plus` or `pro` to each price.
2. **Turn on the [customer portal](https://docs.stripe.com/customer-management)** so people can change their card, switch plans, see invoices and cancel. Test mode and live mode have separate settings.
3. **[Limit customers to one subscription](https://docs.stripe.com/payments/checkout/limit-subscriptions).** Plumb refuses to open a second checkout for someone who already pays, but it cannot see two checkout tabs that were opened at the same time.
4. **Decide what happens when a payment keeps failing.** In the [billing settings](https://docs.stripe.com/billing/revenue-recovery/smart-retries), let the subscription be canceled or marked as unpaid after the last retry. If it stayed past due, every new invoice would start another week of access.
5. **Add a webhook** that points to `https://your-address/api/billing/webhook`, with the events `customer.subscription.created`, `customer.subscription.updated` and `customer.subscription.deleted`.

### 6. Try it on your own computer

Set `BILLING_MODE=subscription`, a test key and the secret that this command prints:

```bash
stripe listen --forward-to localhost:8787/api/billing/webhook
```

Then buy a plan on `/plans` with one of Stripe's [test cards](https://docs.stripe.com/testing).

To offer a trial, add `trial_period_days: 14` to `subscription_data` in the file above. A trial counts as a paid plan until it ends.

### Another payment company

Write a file that implements the same three functions. Three things matter:

- `readWebhook` must check the signature and throw when it is wrong. The server then answers 400.
- `at` says when the state became true. Messages can arrive [in any order](https://docs.stripe.com/webhooks), so the example asks Stripe for the current state instead of trusting the message.
- `currentPeriodEnd` is the end of what has been **paid for**. Many companies already report the next period while its payment is still open.

The server takes care of the rest. It applies each message only once, never replaces newer news with older news, and does not let news about an old subscription take away a new one.

## What people see

| Subscription | Plan | What the app says |
| --- | --- | --- |
| Active or in a trial | Paid | When it renews |
| Payment failed (`past_due`) | Paid, for 7 more days | To update the payment details |
| Still unpaid after that, or paused | Free | That the plan is on hold, and why |
| Canceled | Paid, until the end of the period | When it ends |
| Ended | Free | Nothing special |

When a plan shrinks, nothing is deleted. Lists and portfolios beyond the new limit stay as they are, but new ones no longer fit. The oldest alerts keep running up to the new limit, and the rest wait.

Someone with a running subscription cannot delete their account until they cancel it. Otherwise the payment company would go on charging a person who can no longer sign in.

## Before you charge money

- **Data.** Read the terms of every data source you use. That an exchange or CoinGecko offers a free public interface does not mean a paid product may use it. The list is in `packages/feeds/src/hosts.ts`.
- **License.** The AGPL allows selling access to a running copy. It also asks you to offer its users the source of the version you run, so set `REPOSITORY_URL` in `apps/web/src/config.ts`. As the owner of the code you can offer it under other terms as well. If others contribute, get their agreement to that early on.
- **Legal pages.** Paid plans need terms, a refund policy and a privacy policy. Plumb does not come with any.
- **Taxes.** Your payment company can usually work these out, but it has to be told to.
- **Mail.** Set `SMTP_URL` so people can confirm their address and reset a password. See [deployment.md](deployment.md).
