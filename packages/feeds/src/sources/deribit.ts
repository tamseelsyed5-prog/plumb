import { num, type OptionQuote, parseOptionName } from '@plumb/core';
import { fetchJson } from '../http.ts';

const API = 'https://www.deribit.com/api/v2/public';

export function parseDeribitOptions(rows: Record<string, unknown>[]): OptionQuote[] {
  return rows.flatMap((r) => {
    const o = parseOptionName(String(r.instrument_name));
    if (!o) return [];
    const iv = num(r.mark_iv);
    return [
      {
        expiry: o.expiry,
        strike: o.strike,
        type: o.type,
        openInterest: num(r.open_interest) || 0,
        volume24h: num(r.volume) || 0,
        markIv: iv > 0 ? iv : null,
      },
    ];
  });
}

export async function deribitOptions(base: string, signal?: AbortSignal): Promise<OptionQuote[]> {
  const r = await fetchJson(`${API}/get_book_summary_by_currency?currency=${base}&kind=option`, {
    signal,
    timeoutMs: 15_000,
  });
  return parseDeribitOptions(r.result);
}
