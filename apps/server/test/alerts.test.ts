import { createDecipheriv, createECDH, createHmac, hkdfSync } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { deliverWebhook, webhookBody } from '../src/alerts/webhook.ts';
import { tables } from '../src/db/index.ts';
import { isPublicAddress, post } from '../src/lib/outbound.ts';
import { alertRule, createTestServer, type TestServer, until } from './support.ts';

let s: TestServer;
beforeAll(async () => {
  s = await createTestServer();
});
afterAll(() => s.close());

type Person = Awaited<ReturnType<TestServer['person']>>;
const save = async (who: Person, rule = alertRule(), base = 0) => {
  const r = await who.post('/api/sync', {
    cursor: 0,
    changes: [
      { kind: 'alert', id: rule.id, base, data: rule, createdAt: rule.createdAt, updatedAt: rule.updatedAt },
    ],
  });
  expect(r.data.saved, JSON.stringify(r.data)).toHaveLength(1);
};
const firings = async (who: Person) => (await who.get('/api/alerts/firings')).data.firings;

describe('alert runner', () => {
  beforeEach(() => {
    s.sent.length = 0;
    s.outside.status = 200;
    s.runner.start();
  });
  afterEach(() => s.runner.stop());

  it('fires with the app closed, once, and switches the alert off everywhere', async () => {
    const who = await s.person();
    await save(who);
    await s.runner.refresh();
    s.source.price('BTC', 99);
    s.source.price('BTC', 101);
    s.source.price('BTC', 99);
    s.source.price('BTC', 102);
    await until(async () => (await firings(who)).length > 0, 'the alert to be recorded');
    expect(await firings(who)).toMatchObject([{ alertId: 'a1', base: 'BTC', value: 101, webhook: null }]);
    expect((await firings(who))[0].text).toMatch(/BTC price rises above \$100.*Now \$101/);
    const { data } = await who.post('/api/sync', { cursor: 1, changes: [] });
    expect(data.documents).toMatchObject([{ kind: 'alert', id: 'a1', version: 2, data: { enabled: false } }]);
  });

  it('keeps a repeating alert quiet until its pause is over, even across a restart', async () => {
    const who = await s.person();
    await save(who, alertRule({ base: 'ETH', condition: 'above', repeat: 'every', cooldownMs: 60_000 }));
    await s.runner.refresh();
    s.source.price('ETH', 150);
    s.source.price('ETH', 151);
    await until(async () => (await firings(who)).length === 1);
    s.runner.stop();

    const next = s.newRunner();
    next.start();
    await next.refresh();
    s.source.price('ETH', 152);
    await new Promise((r) => setTimeout(r, 50));
    expect(await firings(who)).toHaveLength(1);
    s.clock.now += 61_000;
    s.source.price('ETH', 153);
    await until(async () => (await firings(who)).length === 2, 'it to fire again');
    next.stop();
  });

  it('follows edits and removals', async () => {
    const who = await s.person();
    await save(who, alertRule({ base: 'SOL' }));
    await s.runner.refresh();
    s.source.price('SOL', 99);
    await save(who, alertRule({ base: 'SOL', value: 200, updatedAt: 2_000 }), 1);
    await s.runner.refresh();
    s.source.price('SOL', 101);
    await who.post('/api/sync', {
      cursor: 0,
      changes: [{ kind: 'alert', id: 'a1', base: 2, data: null, createdAt: 1, updatedAt: 3_000 }],
    });
    await s.runner.refresh();
    s.source.price('SOL', 250);
    await new Promise((r) => setTimeout(r, 50));
    expect(await firings(who)).toEqual([]);
  });

  it('watches funding', async () => {
    const who = await s.person();
    await save(
      who,
      alertRule({ id: 'f', base: 'XRP', metric: 'funding8h', condition: 'above', value: 0.001 }),
    );
    await s.runner.refresh();
    s.source.send('derivatives', [
      {
        base: 'XRP',
        venue: 'binance',
        fundingRate: 0.002,
        fundingIntervalHours: 8,
        openInterest: 1e6,
        volume24h: 1e6,
        markPrice: 2,
        change24h: 0,
      },
    ]);
    await until(async () => (await firings(who)).length === 1);
    expect((await firings(who))[0].value).toBeCloseTo(0.002);
  });

  it('asks for the figures that do not arrive on their own: liquidations and RSI', async () => {
    const who = await s.person();
    const bucket = { time: 0, long: 6e5, short: 6e5 };
    let rsi4h = 34;
    const technicals = vi.fn(async () => ({ data: { LINK: { rsi4h } }, via: 'test', asOf: 0 }));
    s.source.api = {
      ...s.source.api,
      liquidationHistory: async () => ({ data: [bucket, bucket], via: 'test', asOf: 0 }),
      technicals,
      assetTechnicals: async ({ base }: { base: string }) => {
        if (base !== 'NVDA') throw new Error(`No exchange has candles for ${base}`);
        return { data: { rsi1d: 71.2 }, via: 'test', asOf: 0 };
      },
    } as never;
    await s.runner.poll();
    expect(technicals, 'nobody watches an RSI yet').not.toHaveBeenCalled();
    await save(
      who,
      alertRule({ id: 'l', base: 'LINK', metric: 'liquidations1h', condition: 'above', value: 2e6 }),
    );
    // Only ten minutes of that hour were recorded, so nobody knows whether it was a calm one.
    await save(
      who,
      alertRule({ id: 'c', base: 'LINK', metric: 'liquidations1h', condition: 'below', value: 9e6 }),
    );
    await save(
      who,
      alertRule({ id: 'r', base: 'LINK', metric: 'rsi4h', condition: 'crosses-below', value: 30 }),
    );
    await s.runner.refresh();
    await s.runner.poll();
    await until(async () => (await firings(who)).length === 1);
    expect((await firings(who))[0]).toMatchObject({ alertId: 'l', value: 2.4e6 });
    rsi4h = 28.44;
    await s.runner.poll();
    await until(async () => (await firings(who)).length === 2);
    expect((await firings(who))[0].text).toBe('LINK RSI (4h) falls below 30. Now 28.4');
    // Not part of the common answer, and one of them is not listed anywhere.
    const high = { metric: 'rsi1d', condition: 'above', value: 70 } as const;
    await save(who, alertRule({ ...high, id: 'g', base: 'GONE' }));
    await save(who, alertRule({ ...high, id: 's', base: 'NVDA' }));
    await s.runner.refresh();
    await s.runner.poll();
    await until(async () => (await firings(who)).length === 3);
    expect((await firings(who))[0].text).toBe('NVDA RSI (1d) is above 70. Now 71.2');
  });

  it('sends a push message only the device can read, and forgets devices that are gone', async () => {
    const who = await s.person();
    const device = createECDH('prime256v1');
    device.generateKeys();
    const auth = Buffer.from('0123456789abcdef');
    const keys = { p256dh: device.getPublicKey().toString('base64url'), auth: auth.toString('base64url') };
    const good = 'https://push.example/one';
    const gone = 'https://push.example/gone';
    for (const endpoint of [good, gone])
      expect((await who.put('/api/alerts/devices', { endpoint, keys })).status).toBe(200);
    s.outside.status = () => (s.sent.at(-1)!.url === gone ? 410 : 201);
    await save(who, alertRule({ id: 'p', base: 'DOGE', note: 'Take profit' }));
    await s.runner.refresh();
    s.source.price('DOGE', 99);
    s.source.price('DOGE', 101);
    await until(() => s.sent.length === 2, 'both messages');
    const message = s.sent.find((m) => m.url === good)!;
    expect(String(message.headers.Authorization)).toMatch(/^vapid t=/);

    // Decrypt the way a browser does (RFC 8291).
    const body = message.body as Buffer;
    const salt = body.subarray(0, 16);
    const senderKey = body.subarray(21, 21 + body[20]!);
    const shared = device.computeSecret(senderKey);
    const info = Buffer.concat([Buffer.from('WebPush: info\0'), device.getPublicKey(), senderKey]);
    const prk = createHmac('sha256', auth).update(shared).digest();
    const ikm = createHmac('sha256', prk)
      .update(Buffer.concat([info, Buffer.from([1])]))
      .digest();
    const derive = (label: string, n: number) =>
      Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from(`Content-Encoding: ${label}\0`), n));
    const cipher = body.subarray(21 + body[20]!);
    const d = createDecipheriv('aes-128-gcm', derive('aes128gcm', 16), derive('nonce', 12));
    d.setAuthTag(cipher.subarray(-16));
    const plain = Buffer.concat([d.update(cipher.subarray(0, -16)), d.final()]).toString();
    expect(JSON.parse(plain.slice(0, plain.lastIndexOf('}') + 1))).toEqual({
      title: 'DOGE price rises above $100.00',
      body: 'Now $101.00. Take profit',
      url: '/chart/DOGE',
      tag: 'p',
    });
    await until(async () => {
      const left = await s.db
        .select()
        .from(tables.pushSubscription)
        .where(eq(tables.pushSubscription.userId, who.id));
      return left.length === 1 && left[0]!.endpoint === good;
    }, 'the withdrawn device to be forgotten');
  });

  it('gives a shared device to whoever signed in last, and only its owner can remove it', async () => {
    const [a, b] = [await s.person(), await s.person()];
    const endpoint = 'https://push.example/shared';
    const keys = { p256dh: 'x', auth: 'y' };
    await a.put('/api/alerts/devices', { endpoint, keys });
    await b.put('/api/alerts/devices', { endpoint, keys });
    await a.delete('/api/alerts/devices', { endpoint });
    const [row] = await s.db
      .select()
      .from(tables.pushSubscription)
      .where(eq(tables.pushSubscription.endpoint, endpoint));
    expect(row!.userId).toBe(b.id);
    expect((await a.put('/api/alerts/devices', { endpoint: 'http://push.example/x', keys })).status).toBe(
      400,
    );
  });

  it('calls a webhook and records how it went', async () => {
    const who = await s.person();
    await save(who, alertRule({ id: 'w', base: 'ADA', webhookUrl: 'https://hooks.example/abc' }));
    s.outside.status = 404;
    await s.runner.refresh();
    s.source.price('ADA', 99);
    s.source.price('ADA', 101);
    await until(async () => (await firings(who))[0]?.webhook != null, 'the webhook result');
    expect((await firings(who))[0].webhook).toBe('Answered 404');
    expect(JSON.parse(String(s.sent[0]!.body))).toMatchObject({
      text: 'ADA price rises above $100.00. Now $101.00',
      alert: { id: 'w', threshold: 100 },
      value: 101,
    });
  });

  it('survives an account that was deleted while it was watched', async () => {
    const who = await s.person();
    await save(who, alertRule({ base: 'LINK' }));
    await s.runner.refresh();
    const before = s.runner.size;
    s.source.price('LINK', 99);
    await who.post('/api/auth/delete-user', { password: 'correct horse' });
    s.source.price('LINK', 101);
    await until(() => s.runner.size < before, 'the alert to be dropped');
  });
});

describe('alert runner with plans', () => {
  it('keeps the oldest alerts running when a plan shrinks, and leaves paid kinds out', async () => {
    const p = await createTestServer({ env: { BILLING_MODE: 'subscription' } });
    try {
      const who = await p.person();
      const boss = await p.person('admin');
      const plan = (plan: string) => boss.put(`/api/admin/users/${who.id}/plan`, { plan, days: null });
      expect((await plan('pro')).status).toBe(200);
      const rules = Array.from({ length: 7 }, (_, i) =>
        alertRule({
          id: `r${i}`,
          createdAt: 1_000 + i,
          webhookUrl: i === 0 ? 'https://hooks.example/x' : undefined,
        }),
      );
      rules.push(alertRule({ id: 'oi', metric: 'openInterest', condition: 'above', value: 1, createdAt: 1 }));
      for (const r of rules) await save(who, r);
      expect((await plan('free')).status).toBe(200);

      p.runner.start();
      await p.runner.refresh();
      p.source.price('BTC', 99);
      p.source.price('BTC', 101);
      p.source.send('derivatives', [
        {
          base: 'BTC',
          venue: 'binance',
          fundingRate: 0,
          fundingIntervalHours: 8,
          openInterest: 1e9,
          volume24h: 1,
          markPrice: 1,
          change24h: 0,
        },
      ]);
      await until(async () => (await firings(who)).length >= 4, 'the allowed alerts');
      await new Promise((r) => setTimeout(r, 50));
      const fired = (await firings(who)).map((f: { alertId: string }) => f.alertId).sort();
      // Five places: the open interest alert is the oldest and takes one, though Free does not run it.
      expect(fired).toEqual(['r0', 'r1', 'r2', 'r3']);
      expect(p.sent).toEqual([]);
    } finally {
      await p.close();
    }
  });
});

describe('webhooks', () => {
  const message = {
    rule: alertRule({ note: 'Hi' }),
    firing: { value: 101, time: 0 } as never,
    text: 'It fired',
  };

  it('speaks Slack and Discord', () => {
    expect(JSON.parse(webhookBody('https://hooks.slack.com/services/x', message))).toEqual({
      text: 'It fired. Hi',
    });
    expect(JSON.parse(webhookBody('https://discord.com/api/webhooks/x', message))).toEqual({
      content: 'It fired. Hi',
    });
  });

  it('tries again after trouble, but not after a refusal', async () => {
    const answers = (...list: (number | Error)[]) => {
      let calls = 0;
      const send = async () => {
        const a = list[calls++]!;
        if (a instanceof Error) throw a;
        return { status: a };
      };
      return {
        run: () =>
          deliverWebhook('https://x.example', message, {
            post: send,
            allowPrivate: false,
            retryAfterMs: [1, 1],
          }),
        calls: () => calls,
      };
    };
    const recovers = answers(500, new Error('reset'), 204);
    expect([await recovers.run(), recovers.calls()]).toEqual(['ok', 3]);
    const fails = answers(503, 503, 503);
    expect([await fails.run(), fails.calls()]).toEqual(['Answered 503', 3]);
    const refused = answers(410);
    expect([await refused.run(), refused.calls()]).toEqual(['Answered 410', 1]);
  });

  it('can be tried out', async () => {
    const who = await s.person();
    s.sent.length = 0;
    s.outside.status = 200;
    expect((await who.post('/api/alerts/webhook/test', { url: 'https://hooks.example/t' })).data).toEqual({
      result: 'ok',
    });
    expect(String(s.sent[0]!.body)).toContain('This is a test');
    expect((await who.post('/api/alerts/webhook/test', { url: 'http://hooks.example/t' })).status).toBe(400);
  });
});

describe('outside requests', () => {
  it('knows which addresses are public', () => {
    const inside =
      '0.0.0.0 10.1.2.3 100.64.0.1 127.0.0.1 127.9.9.9 169.254.169.254 172.16.0.1 172.31.255.255 192.168.1.1 198.18.0.1 224.0.0.1 255.255.255.255 :: ::1 fe80::1 fc00::1 fd12:3456::1 ff02::1 ::ffff:127.0.0.1 ::ffff:8.8.8.8 64:ff9b::7f00:1 2001:db8::1 2002:7f00:1::1 nonsense';
    for (const ip of inside.split(' ')) expect(isPublicAddress(ip), ip).toBe(false);
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111', '2a00:1450:4001::1'])
      expect(isPublicAddress(ip), ip).toBe(true);
  });

  it('refuses to call inside, by address or by name', async () => {
    const o = { headers: {}, body: '' };
    for (const url of [
      'https://127.0.0.1/x',
      'https://[::1]/x',
      'https://[::ffff:127.0.0.1]/x',
      'https://169.254.169.254/latest/meta-data',
      'https://2130706433/x',
      'https://0x7f.1/x',
      'https://localhost/x',
    ])
      await expect(post(url, o), url).rejects.toThrow(/not a public address/);
    await expect(post('http://example.com', o)).rejects.toThrow(/https/);
  });
});
