import { existsSync } from 'node:fs';

/*
 * What `pnpm dev` starts. It reads .env itself, because on Linux `node --watch --env-file-if-exists` stops with an
 * error when there is no such file, and trying Plumb out needs none.
 */
const file = new URL('../../../.env', import.meta.url);
if (existsSync(file)) process.loadEnvFile(file);

// Only now, because some packages look at the environment while they load.
await import('./main.ts');
