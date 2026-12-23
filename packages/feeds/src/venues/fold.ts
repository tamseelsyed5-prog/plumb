import { type Bar, barOpen, type Instrument, nextBarOpen, resample, type Timeframe } from '@plumb/core';
import type { BarRange, ChannelRequest, StreamSink } from './types.ts';

type Load = (tf: Timeframe, range: BarRange) => Promise<Bar[]>;

/** A stream that starts again right after its candles were loaded has missed nothing. */
const FRESH_MS = 10_000;

/**
 * Builds the candles a venue does not serve, or starts at other times than everyone else, from finer ones.
 * Remembers what the last candle is made of, so the stream of the finer timeframe can keep it up to date.
 */
export class Folder {
  /** The timeframe to read instead, for those that have to be built. */
  private readonly from: Partial<Record<Timeframe, Timeframe>>;
  private readonly forming = new Map<string, { at: number; parts: Map<number, Bar> }>();

  constructor(from: Partial<Record<Timeframe, Timeframe>>) {
    this.from = from;
  }

  async bars(inst: Instrument, tf: Timeframe, range: BarRange, load: Load): Promise<Bar[]> {
    const source = this.from[tf];
    if (!source) return load(tf, range);
    // Ask for whole candles, or the first and the last would lack some of their parts.
    const to = range.to === undefined ? undefined : nextBarOpen(range.to, tf) - 1;
    let from = barOpen(range.from ?? to ?? Date.now(), tf);
    if (range.from === undefined) for (let i = range.limit ?? 500; i > 1; i--) from = barOpen(from - 1, tf);
    const parts = await load(source, { from, to });
    const bars = resample(parts, tf);
    const last = bars[bars.length - 1];
    if (last && range.to === undefined) {
      const own = parts.filter((b) => b.time >= last.time);
      this.forming.set(`${inst.key}:${tf}`, { at: Date.now(), parts: new Map(own.map((b) => [b.time, b])) });
    }
    return range.limit ? bars.slice(-range.limit) : bars;
  }

  // ── Streams ──────────────────────────────────────────────────────────

  /** Names the stream of a built timeframe after its source, so that both share one subscription. */
  topic(tf: Timeframe, name: (tf: Timeframe) => string): string {
    const source = this.from[tf];
    return source ? `${name(source)}>${tf}` : name(tf);
  }
  readonly wireKey = (topic: string): string => topic.split('>')[0]!;

  /** Hands a candle from the stream to whoever watches its timeframe, or one that is built from it. */
  emit(
    topic: string,
    read: (inst: Instrument) => Bar,
    sink: StreamSink,
    find: (topic: string) => ChannelRequest | undefined,
  ): void {
    const own = find(topic);
    if (own?.type === 'bar') sink.bar(own.inst, own.tf, read(own.inst));
    for (const tf of Object.keys(this.from) as Timeframe[]) {
      const req = find(`${topic}>${tf}`);
      if (req?.type !== 'bar') continue;
      const bar = this.add(req.inst, tf, read(req.inst));
      if (bar) sink.bar(req.inst, tf, bar);
    }
  }

  private add(inst: Instrument, tf: Timeframe, part: Bar): Bar | undefined {
    const parts = this.forming.get(`${inst.key}:${tf}`)?.parts;
    // Without the start of the candle there is nothing to add to.
    if (!parts) return undefined;
    const open = barOpen(part.time, tf);
    for (const t of parts.keys()) if (t < open) parts.delete(t);
    parts.set(part.time, part);
    return resample(
      [...parts.values()].sort((a, b) => a.time - b.time),
      tf,
    )[0];
  }

  /** The stream was interrupted, so parts of the last candle may be missing. Reads them again. */
  restart(req: ChannelRequest, load: (inst: Instrument) => Load): void {
    if (req.type !== 'bar' || !this.from[req.tf]) return;
    const cur = this.forming.get(`${req.inst.key}:${req.tf}`);
    if (!cur || Date.now() - cur.at < FRESH_MS) return;
    this.bars(req.inst, req.tf, { limit: 1 }, load(req.inst)).catch(() => {});
  }
}
