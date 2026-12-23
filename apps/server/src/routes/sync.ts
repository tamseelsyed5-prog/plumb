import { type DocChange, MAX_CHANGES } from '@plumb/core';
import { Hono } from 'hono';
import { z } from 'zod';
import { syncDocuments } from '../documents.ts';
import { type AppEnv, fail, rateLimit, readJson, signedIn } from '../lib/http.ts';

const time = z.number().int().min(0).max(8.64e15);
/** The documents themselves are checked one by one, so that one bad item does not hold up the rest. */
const Body = z.object({
  cursor: z.number().int().min(0),
  changes: z
    .array(
      z.object({
        kind: z.string(),
        id: z.string(),
        base: z.number().int().min(0),
        data: z.unknown().nullable(),
        createdAt: time,
        updatedAt: time,
      }),
    )
    .max(MAX_CHANGES),
});

export const sync = new Hono<AppEnv>().post('/', rateLimit(120, 60, 'account'), async (c) => {
  const { db, runner } = c.get('services');
  const { user, access } = await signedIn(c);
  const { cursor, changes } = await readJson(c, Body);
  const now = Date.now();
  const result = await syncDocuments(db, user.id, access, {
    cursor,
    // A clock that runs ahead must not win every later conflict.
    changes: changes.map((d) => ({ ...d, updatedAt: Math.min(d.updatedAt, now) })) as DocChange[],
  });
  if (result === 'start-over')
    fail(409, 'start-over', 'This device is ahead of the server. It has to send everything again.');
  if (result.saved.some((s) => s.kind === 'alert')) void runner.refresh();
  return c.json(result);
});
