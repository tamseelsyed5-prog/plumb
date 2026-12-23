import type { TimeValue } from '@plumb/core';
import { fetchJson } from '../http.ts';

export const parseFearGreed = (r: { data: { value: string; timestamp: string }[] }): TimeValue[] =>
  r.data
    .map((d) => ({ time: Number(d.timestamp) * 1000, value: Number(d.value) }))
    .filter((p) => Number.isFinite(p.time) && Number.isFinite(p.value))
    .sort((a, b) => a.time - b.time);

/** alternative.me's Crypto Fear & Greed Index, published once a day. */
export const fearGreedIndex = async (days: number, signal?: AbortSignal): Promise<TimeValue[]> =>
  parseFearGreed(await fetchJson(`https://api.alternative.me/fng/?limit=${days}`, { signal }));
