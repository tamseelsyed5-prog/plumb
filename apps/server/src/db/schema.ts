import type { FlagRule, PlanId, Role, SubscriptionStatus } from '@plumb/access';
import type { DocData, DocKind } from '@plumb/core';
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

const at = (name: string) => timestamp(name, { withTimezone: true });
/** Moments that came from a device, in epoch milliseconds. */
const ms = (name: string) => bigint(name, { mode: 'number' });

// ── Accounts. Better Auth owns the shape of these. ─────────────────────

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  role: text('role').$type<Role>().notNull().default('user'),
  createdAt: at('created_at').notNull().defaultNow(),
  updatedAt: at('updated_at').notNull().defaultNow(),
});
const owner = () =>
  text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' });

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: at('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: owner(),
  },
  (t) => [index('session_user').on(t.userId)],
);

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: owner(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: at('access_token_expires_at'),
    refreshTokenExpiresAt: at('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [index('account_user').on(t.userId)],
);

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: at('expires_at').notNull(),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [index('verification_identifier').on(t.identifier)],
);

export const rateLimit = pgTable('rate_limit', {
  id: text('id').primaryKey(),
  key: text('key').notNull().unique(),
  count: integer('count').notNull(),
  lastRequest: ms('last_request').notNull(),
});

// ── What people make ───────────────────────────────────────────────────

/** Counts each account's syncs. Its row lock also puts two devices syncing at once in line. */
export const userSync = pgTable('user_sync', {
  userId: owner().primaryKey(),
  version: integer('version').notNull(),
});

export const userDocument = pgTable(
  'user_document',
  {
    userId: owner(),
    kind: text('kind').$type<DocKind>().notNull(),
    id: text('id').notNull(),
    /** `null` once removed, so other devices hear about it. */
    data: jsonb('data').$type<DocData[DocKind]>(),
    /** The sync that last wrote this. */
    version: integer('version').notNull(),
    createdAt: ms('created_at').notNull(),
    updatedAt: ms('updated_at').notNull(),
    writtenAt: at('written_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.kind, t.id] }),
    index('user_document_version').on(t.userId, t.version),
    index('user_document_written').on(t.kind, t.writtenAt),
  ],
);

// ── Alerts ─────────────────────────────────────────────────────────────

export const alertFiring = pgTable(
  'alert_firing',
  {
    id: text('id').primaryKey(),
    userId: owner(),
    alertId: text('alert_id').notNull(),
    base: text('base').notNull(),
    text: text('text').notNull(),
    value: doublePrecision('value').notNull(),
    time: ms('time').notNull(),
    /** How the webhook went: `null` when there is none, `ok`, or what went wrong. */
    webhook: text('webhook'),
  },
  (t) => [index('alert_firing_user').on(t.userId, t.time), index('alert_firing_alert').on(t.alertId, t.time)],
);

export const pushSubscription = pgTable(
  'push_subscription',
  {
    endpoint: text('endpoint').primaryKey(),
    userId: owner(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (t) => [index('push_subscription_user').on(t.userId)],
);

// ── Access ─────────────────────────────────────────────────────────────

export const subscription = pgTable(
  'subscription',
  {
    userId: owner().primaryKey(),
    plan: text('plan').$type<PlanId>().notNull(),
    status: text('status').$type<SubscriptionStatus>().notNull(),
    currentPeriodEnd: at('current_period_end'),
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    /** The billing provider's id, or `manual` for a plan given by an administrator. */
    provider: text('provider').notNull(),
    customerId: text('customer_id'),
    externalId: text('external_id'),
    /** When the provider says this became true. Events can arrive out of order. */
    asOf: at('as_of').notNull(),
  },
  (t) => [uniqueIndex('subscription_customer').on(t.provider, t.customerId)],
);

/** Billing events already handled. Providers send the same one more than once. */
export const billingEvent = pgTable('billing_event', {
  id: text('id').primaryKey(),
  receivedAt: at('received_at').notNull().defaultNow(),
});

export const featureFlag = pgTable('feature_flag', {
  key: text('key').$type<FlagRule['key']>().primaryKey(),
  enabled: boolean('enabled').notNull(),
  rolloutPct: doublePrecision('rollout_pct').notNull(),
  roles: jsonb('roles').$type<FlagRule['roles']>().notNull(),
  plans: jsonb('plans').$type<FlagRule['plans']>().notNull(),
  userIds: jsonb('user_ids').$type<FlagRule['userIds']>().notNull(),
  updatedAt: at('updated_at').notNull().defaultNow(),
});

/** What administrators changed, and when. */
export const auditLog = pgTable(
  'audit_log',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    /** Kept as text: the entry outlives the account. */
    actor: text('actor').notNull(),
    action: text('action').notNull(),
    target: text('target').notNull(),
    detail: jsonb('detail').$type<Record<string, unknown>>().notNull(),
    time: at('time').notNull().defaultNow(),
  },
  (t) => [index('audit_log_time').on(t.time)],
);

// ── Market and server ──────────────────────────────────────────────────

/**
 * Five-minute totals. Exchanges offer no history of liquidations, so the server records its own. Rows without a
 * name for the asset say that someone was listening at that time, see `LiquidationLog`.
 */
export const liquidationBucket = pgTable(
  'liquidation_bucket',
  {
    base: text('base').notNull(),
    time: ms('time').notNull(),
    long: doublePrecision('long').notNull(),
    short: doublePrecision('short').notNull(),
  },
  (t) => [primaryKey({ columns: [t.base, t.time] }), index('liquidation_bucket_time').on(t.time)],
);

/** Keys the server made for itself on first start. */
export const serverSecret = pgTable('server_secret', {
  name: text('name').primaryKey(),
  value: text('value').notNull(),
});
