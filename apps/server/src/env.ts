import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** `path` as seen from this file. Unlike the address's `pathname`, this is right for folders with spaces, too. */
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const onOff = (fallback: 'on' | 'off') =>
  z
    .enum(['on', 'off'])
    .default(fallback)
    .transform((v) => v === 'on');
const list = z
  .string()
  .default('')
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

/** Every setting the server reads. Each one is described in `.env.example`. */
const Env = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(8787),
    PUBLIC_URL: z
      .url({ protocol: /^https?$/ })
      .default('http://localhost:5173')
      .transform((v) => new URL(v).origin),
    TRUSTED_PROXIES: list,

    DATABASE_URL: z.string().optional(),
    DATA_DIR: z
      .string()
      .default(here('../../../.data'))
      .transform((v) => resolve(v)),
    WEB_DIR: z
      .string()
      .default(here('../../web/dist'))
      .transform((v) => resolve(v)),

    AUTH_SECRET: z.string().min(32, 'must have at least 32 characters').optional(),
    SIGN_UP: onOff('on'),
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    GITHUB_CLIENT_ID: z.string().optional(),
    GITHUB_CLIENT_SECRET: z.string().optional(),
    SMTP_URL: z.string().optional(),
    MAIL_FROM: z.string().default('Plumb <no-reply@localhost>'),

    VAPID_PUBLIC_KEY: z.string().optional(),
    VAPID_PRIVATE_KEY: z.string().optional(),
    PRIVATE_WEBHOOKS: onOff('off'),

    RELAY: onOff('on'),
    NEWS_FEEDS: z.string().optional(),

    BILLING_MODE: z.enum(['open', 'subscription']).default('open'),
  })
  .superRefine((e, ctx) => {
    if (e.NODE_ENV !== 'production') return;
    const need = (path: 'AUTH_SECRET', message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (!e.AUTH_SECRET) need('AUTH_SECRET', 'is required in production. Try: openssl rand -hex 32');
  });
export type Env = z.infer<typeof Env>;
export const SETTINGS = Object.keys(Env.shape);

/** Reads and checks the environment. A mistake stops the server at start, with every problem named at once. */
export function readEnv(source: Record<string, string | undefined>): Env {
  // `KEY=` in a file means "not set".
  const set = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ''));
  const r = Env.safeParse(set);
  if (r.success) return r.data;
  throw new Error(
    `These settings need attention:\n${r.error.issues.map((i) => `  ${i.path.join('.')} ${i.message}`).join('\n')}`,
  );
}
