import type { DataSource } from '@plumb/feeds';
import type { Access } from './access.ts';
import type { AlertRunner } from './alerts/runner.ts';
import type { Auth } from './auth.ts';
import type { BillingProvider } from './billing/provider.ts';
import type { Db } from './db/index.ts';
import type { Env } from './env.ts';
import type { Mailer } from './lib/mail.ts';
import type { Post } from './lib/outbound.ts';
import type { Pusher } from './lib/push.ts';

/** Everything a request handler may use. Tests pass their own. */
export interface Services {
  env: Env;
  db: Db;
  auth: Auth;
  access: Access;
  source: DataSource;
  runner: AlertRunner;
  mailer: Mailer;
  pusher: Pusher;
  post: Post;
  /** `null` until a payment company has been connected. */
  billing: BillingProvider | null;
  startedAt: number;
}
