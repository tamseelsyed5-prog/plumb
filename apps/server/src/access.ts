import { type AccessSnapshot, type FlagRule, type Role, resolveAccess } from '@plumb/access';
import { eq } from 'drizzle-orm';
import { type Db, tables } from './db/index.ts';
import type { Env } from './env.ts';

const FLAGS_FOR_MS = 10_000;

/** Answers what someone may do. Every guard on the server and every gate in the app gets its answer from here. */
export class Access {
  private flags: { at: number; rules: Promise<FlagRule[]> } | null = null;
  private readonly db: Db;
  private readonly env: Pick<Env, 'BILLING_MODE'>;

  constructor(db: Db, env: Pick<Env, 'BILLING_MODE'>) {
    this.db = db;
    this.env = env;
  }

  async of(user: { id: string; role: Role } | null, now = Date.now()): Promise<AccessSnapshot> {
    const [flagRules, subscription] = await Promise.all([
      this.flagRules(),
      user ? this.subscriptionOf(user.id) : null,
    ]);
    return resolveAccess({ billingMode: this.env.BILLING_MODE, user, subscription, flagRules, now });
  }

  /** For work done without a request, such as alerts. */
  async ofId(userId: string): Promise<AccessSnapshot> {
    const { user } = tables;
    const [row] = await this.db.select({ role: user.role }).from(user).where(eq(user.id, userId));
    return this.of(row ? { id: userId, role: row.role } : null);
  }

  async subscriptionOf(userId: string) {
    const { subscription } = tables;
    const [s] = await this.db.select().from(subscription).where(eq(subscription.userId, userId));
    return s ? { ...s, currentPeriodEnd: s.currentPeriodEnd?.getTime() ?? null } : null;
  }

  flagRules(): Promise<FlagRule[]> {
    if (!this.flags || Date.now() - this.flags.at > FLAGS_FOR_MS) {
      const { featureFlag } = tables;
      const rules = this.db.select().from(featureFlag);
      this.flags = { at: Date.now(), rules: rules.then((r) => r) };
      this.flags.rules.catch(() => this.forgetFlags());
    }
    return this.flags.rules;
  }

  /** A flag changed: read them again next time. Other processes notice within seconds. */
  forgetFlags(): void {
    this.flags = null;
  }
}
