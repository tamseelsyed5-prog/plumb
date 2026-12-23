import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { generateVAPIDKeys } from 'web-push';
import { type Db, tables } from '../db/index.ts';
import type { Env } from '../env.ts';

const { serverSecret } = tables;

/** Reads a stored secret, making it on first use. Safe when several processes start together. */
async function keep(db: Db, name: string, make: () => string): Promise<string> {
  await db.insert(serverSecret).values({ name, value: make() }).onConflictDoNothing();
  const [row] = await db.select().from(serverSecret).where(eq(serverSecret.name, name));
  return row!.value;
}

export interface Secrets {
  auth: string;
  push: { publicKey: string; privateKey: string };
}

/** Keys from the environment, or ones the server makes for itself so that nothing has to be set up to try it. */
export async function loadSecrets(db: Db, env: Env): Promise<Secrets> {
  const auth = env.AUTH_SECRET ?? (await keep(db, 'auth', () => randomBytes(32).toString('hex')));
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY)
    return { auth, push: { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY } };
  const push = JSON.parse(await keep(db, 'push', () => JSON.stringify(generateVAPIDKeys())));
  return { auth, push };
}
