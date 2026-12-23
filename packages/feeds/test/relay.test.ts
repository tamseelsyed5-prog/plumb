import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REST_HOSTS, SOCKET_ORIGINS } from '../src/hosts.ts';
import { fetchJson, setRelay } from '../src/http.ts';

afterEach(() => {
  setRelay(null);
  vi.unstubAllGlobals();
});

const outside = (answer: (url: string) => Response | Error) => {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(url);
    const r = answer(url);
    if (r instanceof Error) throw r;
    return r;
  });
  return calls;
};
const cors = new TypeError('Failed to fetch');
const relayed = (body = '{"ok":1}', status = 200) =>
  new Response(body, { status, headers: { 'x-relay': '1' } });
const OKX = 'https://www.okx.com/api/v5/public/time?x=1';
const STATISTICS = 'https://www.okx.com/api/v5/rubik/stat/x';
const through = (url: string) => url.replace('https://', '/api/upstream/');

describe('relay', () => {
  it('steps in when a browser may not read the answer, and is remembered', async () => {
    setRelay('/api/upstream');
    const calls = outside((u) => (u.startsWith('https:') ? cors : relayed()));
    expect(await fetchJson(OKX, { retries: 0 })).toEqual({ ok: 1 });
    await fetchJson(OKX, { retries: 0 });
    expect(calls).toEqual([OKX, through(OKX), through(OKX)]);
    // Other addresses of the same exchange may be open, and one refusal says nothing about them.
    const other = 'https://www.okx.com/api/v5/market/tickers';
    await fetchJson(other, { retries: 0 });
    expect(calls.slice(3)).toEqual([other, through(other)]);
  });
  it('is asked at once where no browser may read the answer', async () => {
    setRelay('/api/upstream');
    const calls = outside(() => relayed());
    await fetchJson(STATISTICS, { retries: 0 });
    expect(calls).toEqual([through(STATISTICS)]);
    setRelay(null);
    // A program that is no browser needs no detour.
    await fetchJson(STATISTICS, { retries: 0 });
    expect(calls.slice(1)).toEqual([STATISTICS]);
  });
  it('is asked again after a server that only stumbled', async () => {
    setRelay('/api/upstream');
    let down = true;
    const calls = outside((u) =>
      u.startsWith('https:') ? cors : down ? new Response('', { status: 503 }) : relayed(),
    );
    await expect(fetchJson(OKX, { retries: 0 })).rejects.toMatchObject({ kind: 'network' });
    down = false;
    expect(await fetchJson(OKX, { retries: 0 })).toEqual({ ok: 1 });
    expect(calls).toHaveLength(4);
  });
  it('stays out of the way when the exchange answers, whatever it says', async () => {
    setRelay('/api/upstream');
    const calls = outside(() => new Response('', { status: 451 }));
    await expect(fetchJson(OKX, { retries: 0 })).rejects.toMatchObject({ kind: 'blocked' });
    expect(calls).toEqual([OKX]);
  });
  it('gives up on a server without one', async () => {
    setRelay('/api/upstream');
    // A static host answers every address with the app's page.
    const calls = outside((u) => (u.startsWith('https:') ? cors : new Response('<html>')));
    await expect(fetchJson(OKX, { retries: 0 })).rejects.toMatchObject({ kind: 'network' });
    await expect(fetchJson(OKX, { retries: 0 })).rejects.toMatchObject({ kind: 'network' });
    expect(calls).toHaveLength(3);
  });
  it('is not used for other hosts, or without a server', async () => {
    const calls = outside(() => cors);
    await expect(fetchJson(OKX, { retries: 0 })).rejects.toThrow();
    setRelay('/api/upstream');
    await expect(fetchJson('https://other.example/x', { retries: 0 })).rejects.toThrow();
    expect(calls).toEqual([OKX, 'https://other.example/x']);
  });
});

it('lists every host the sources use', () => {
  const src = join(import.meta.dirname, '../src');
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(
    (f) => f.endsWith('.ts') && !f.endsWith('hosts.ts'),
  );
  const used = new Set<string>();
  for (const f of files)
    for (const m of readFileSync(join(src, f), 'utf8').matchAll(/['"`]((?:https|wss):\/\/[^/'"`?$]+)/g))
      used.add(m[1]!);
  const listed = [...REST_HOSTS.map((h) => `https://${h}`), ...SOCKET_ORIGINS];
  expect([...used].sort()).toEqual([...listed].sort());
});
