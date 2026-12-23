import { defineConfig } from 'drizzle-kit';

/** `pnpm --filter @plumb/server db:generate` writes a migration after `schema.ts` has changed. */
export default defineConfig({ dialect: 'postgresql', schema: './src/db/schema.ts', out: './drizzle' });
