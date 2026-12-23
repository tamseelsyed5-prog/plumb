import { join } from 'node:path';
import { isRole, ROLES } from '@plumb/access';
import { eq } from 'drizzle-orm';
import { openDatabase, tables } from './db/index.ts';
import { readEnv } from './env.ts';

/**
 * `pnpm role someone@example.com admin` makes the first administrator. After that, use the Admin page.
 * The built-in database belongs to one process at a time, so stop the server first unless it uses PostgreSQL.
 */
const [command, email, role] = process.argv.slice(2);
if (command !== 'role' || !email || !isRole(role)) {
  console.error(`Usage: pnpm role <email> <${ROLES.join('|')}>`);
  process.exit(1);
}

const env = readEnv(process.env);
const { db, close } = await openDatabase({ url: env.DATABASE_URL, dir: join(env.DATA_DIR, 'db') });
const { user } = tables;
const changed = await db
  .update(user)
  .set({ role })
  .where(eq(user.email, email.toLowerCase()))
  .returning({ email: user.email });
await close();
if (!changed.length) {
  console.error(`No account uses ${email}. Sign up in the app first.`);
  process.exit(1);
}
console.log(`${changed[0]!.email} is now ${role}.`);
