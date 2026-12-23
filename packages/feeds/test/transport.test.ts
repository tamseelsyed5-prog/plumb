import { describe, expect, it } from 'vitest';
import { workerTransport } from '../src/worker/client.ts';
import type { FromHost, ToHost } from '../src/worker/protocol.ts';

const nudge: ToHost = { t: 'nudge' };
const slower: ToHost = { t: 'interval', ms: 500 };
const status: FromHost = { t: 'status', venues: [] };

function fakeWorker() {
  const w = {
    got: [] as ToHost[],
    ended: false,
    onmessage: null as ((e: { data: FromHost }) => void) | null,
    onerror: null as (() => void) | null,
    postMessage: (m: ToHost) => w.got.push(m),
    terminate: () => {
      w.ended = true;
    },
  };
  return w;
}
function inlineHost() {
  const h = { got: [] as ToHost[], post: (_: FromHost) => {}, loads: 0 };
  const load = async () => {
    h.loads++;
    return (post: (m: FromHost) => void) => {
      h.post = post;
      return { receive: (m: ToHost) => void h.got.push(m), close: () => {} };
    };
  };
  return { h, load };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('worker transport', () => {
  it('uses the worker and never loads the rest', async () => {
    const w = fakeWorker();
    const { h, load } = inlineHost();
    const t = workerTransport(() => w as never, load);
    const heard: FromHost[] = [];
    t.listen((m) => heard.push(m));
    t.post(nudge);
    w.onmessage!({ data: status });
    // An error later on is a bug to see, not a reason to start over.
    w.onerror!();
    await settle();
    expect([w.got, heard, h.loads, w.ended]).toEqual([[nudge], [status], 0, false]);
  });
  it.each([
    ['at once', true],
    ['a moment later', false],
  ])('moves to this thread when the browser refuses workers %s', async (_, atOnce) => {
    const w = fakeWorker();
    const { h, load } = inlineHost();
    const t = workerTransport(() => {
      if (atOnce) throw new Error('SecurityError');
      return w as never;
    }, load);
    const heard: FromHost[] = [];
    t.listen((m) => heard.push(m));
    t.post(nudge);
    w.onerror?.();
    t.post(slower);
    await settle();
    h.post(status);
    t.post(nudge);
    await settle();
    expect(h.got).toEqual([nudge, slower, nudge]);
    expect(heard).toEqual([status]);
  });
});
