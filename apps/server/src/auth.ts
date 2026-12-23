import { isRunning } from '@plumb/access';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError } from 'better-auth/api';
import { eq } from 'drizzle-orm';
import { type Db, tables } from './db/index.ts';
import type { Env } from './env.ts';
import { logger } from './lib/log.ts';
import type { Mailer } from './lib/mail.ts';

const DAY = 86_400;
/** Set by this server on every request to the auth library, from the connection itself. Never taken from a client. */
export const CLIENT_IP_HEADER = 'x-plumb-client-ip';

export function createAuth({
  db,
  env,
  secret,
  mailer,
}: {
  db: Db;
  env: Env;
  secret: string;
  mailer: Mailer;
}) {
  const oauth = (id?: string, clientSecret?: string) =>
    id && clientSecret ? { clientId: id, clientSecret } : null;
  const google = oauth(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET);
  const github = oauth(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET);
  const closed = !env.SIGN_UP;
  return betterAuth({
    appName: 'Plumb',
    baseURL: env.PUBLIC_URL,
    basePath: '/api/auth',
    secret,
    trustedOrigins: [env.PUBLIC_URL],
    database: drizzleAdapter(db, { provider: 'pg', schema: tables, transaction: true }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: closed,
      // Without a way to send mail nobody could ever confirm an address.
      requireEmailVerification: mailer.delivers,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, url }) =>
        mailer.send({
          to: user.email,
          subject: 'Choose a new password',
          text: `Someone asked for a new password for this address. If that was you, choose one here:\n\n${url}\n\nThe link works for one hour. If it was not you, nothing has changed.`,
        }),
    },
    emailVerification: {
      autoSignInAfterVerification: true,
      sendOnSignIn: true,
      sendVerificationEmail: ({ user, url }) =>
        mailer.send({
          to: user.email,
          subject: 'Confirm your email address',
          text: `Confirm this address to finish creating your account:\n\n${url}\n\nThe link works for one hour. If you did not sign up, ignore this message.`,
        }),
    },
    socialProviders: {
      ...(google && { google: { ...google, disableSignUp: closed } }),
      ...(github && { github: { ...github, disableSignUp: closed } }),
    },
    user: {
      // `input: false` keeps the role out of reach of sign-up and profile requests.
      additionalFields: { role: { type: 'string', defaultValue: 'user', input: false } },
      deleteUser: {
        enabled: true,
        beforeDelete: async ({ id }) => {
          const { subscription } = tables;
          const [s] = await db.select().from(subscription).where(eq(subscription.userId, id));
          // The payment company would go on charging someone who can no longer sign in to stop it.
          if (s && s.provider !== 'manual' && isRunning(s) && !s.cancelAtPeriodEnd)
            throw new APIError('CONFLICT', {
              code: 'SUBSCRIPTION_RUNNING',
              message: 'Cancel your subscription first, under Payment and invoices.',
            });
        },
      },
    },
    session: { expiresIn: 30 * DAY, updateAge: DAY },
    account: { encryptOAuthTokens: true },
    rateLimit: { enabled: env.NODE_ENV === 'production', storage: 'database' },
    advanced: {
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      useSecureCookies: env.PUBLIC_URL.startsWith('https:'),
    },
    telemetry: { enabled: false },
    logger: {
      level: 'warn',
      log: (level, message, ...rest) =>
        level === 'error'
          ? logger.error(message, rest.length ? { detail: rest.map(String).join(' ') } : {})
          : logger.warn(message),
    },
  });
}
export type Auth = ReturnType<typeof createAuth>;

/** Sign-in buttons to offer besides email. */
export const providersOf = (env: Env): string[] => [
  ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? ['google'] : []),
  ...(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET ? ['github'] : []),
];
