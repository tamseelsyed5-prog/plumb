import { type AssetProfile, type GlobalStats, sparklineOf } from '@plumb/core';
import { assetOf, catalogById, catalogEntry, tokenClass } from '../catalog.ts';
import { type FetchOptions, fetchJson, RequestGate } from '../http.ts';

const API = 'https://api.coingecko.com/api/v3';
const PAGE = 250;
/** Without an account, only a few requests per minute are allowed. What nobody waits for can be patient. */
const patient = new RequestGate(1, 3_000);
type Json = Record<string, unknown>;

const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** Without the noise of the division: 5.9733 is 0.059733, not 0.05973300000000001. */
const pct = (v: unknown): number | null => (n(v) === null ? null : Number(((v as number) / 100).toFixed(8)));
const when = (v: unknown): number | null => (typeof v === 'string' ? Date.parse(v) || null : null);

export function parseCoinGeckoMarkets(rows: Json[]): AssetProfile[] {
  const seen = new Set<string>();
  const out: AssetProfile[] = [];
  for (const r of rows) {
    const price = n(r.current_price);
    if (price === null) continue;
    const id = String(r.id);
    const known = catalogById(id);
    const { base } = known ?? assetOf(String(r.symbol).toUpperCase());
    // Symbols are not unique. One that belongs to a coin in the catalog would get that coin's prices.
    // Among the others, rows arrive by market cap, so the larger asset keeps the ticker.
    if (seen.has(base) || (!known && catalogEntry(base))) continue;
    seen.add(base);
    const assetClass = tokenClass(id);
    out.push({
      base,
      name: known?.name ?? String(r.name).replace(/ Tokenized (Stock|ETF)\)/, ')'),
      assetClass,
      // Tokens of a share have a place among the coins, but shares themselves have none to compare it with.
      rank: assetClass === 'crypto' ? n(r.market_cap_rank) : null,
      sectors: known?.sectors ?? [],
      price,
      marketCap: n(r.market_cap) ?? 0,
      fullyDilutedValue: n(r.fully_diluted_valuation),
      volume24h: n(r.total_volume) ?? 0,
      circulatingSupply: n(r.circulating_supply),
      totalSupply: n(r.total_supply),
      maxSupply: n(r.max_supply),
      change1h: pct(r.price_change_percentage_1h_in_currency),
      change24h: pct(r.price_change_percentage_24h_in_currency) ?? pct(r.price_change_percentage_24h),
      change7d: pct(r.price_change_percentage_7d_in_currency),
      change30d: pct(r.price_change_percentage_30d_in_currency),
      change90d: null,
      change1y: pct(r.price_change_percentage_1y_in_currency),
      allTimeHigh: n(r.ath),
      allTimeHighTime: when(r.ath_date),
      sparkline: sparklineOf(((r.sparkline_in_7d as Json | undefined)?.price as number[] | undefined) ?? []),
      imageUrl: typeof r.image === 'string' ? r.image.replace('/large/', '/small/') : undefined,
    });
  }
  return out;
}

export function parseCoinGeckoGlobal(r: { data: Json }): GlobalStats {
  const d = r.data;
  const usd = (v: unknown) => n((v as Json | undefined)?.usd) ?? 0;
  const share = (d.market_cap_percentage ?? {}) as Record<string, number>;
  return {
    marketCap: usd(d.total_market_cap),
    marketCapChange24h: pct(d.market_cap_change_percentage_24h_usd) ?? 0,
    volume24h: usd(d.total_volume),
    btcDominance: (share.btc ?? 0) / 100,
    ethDominance: (share.eth ?? 0) / 100,
    activeAssets: n(d.active_cryptocurrencies) ?? 0,
    time: (n(d.updated_at) ?? Date.now() / 1000) * 1000,
  };
}

const markets = async (which: string, sparkline: boolean, o?: FetchOptions): Promise<Json[]> =>
  fetchJson(
    `${API}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=${PAGE}${which}&sparkline=${sparkline}&price_change_percentage=1h,24h,7d,30d,1y`,
    { timeoutMs: 15_000, ...o },
  );

/** The largest coins. */
export const coinGeckoMarkets = async (): Promise<AssetProfile[]> =>
  parseCoinGeckoMarkets(await markets('&page=1', true));

/** Any other coins, by their ids. Takes its time when there are many. */
export async function coinGeckoCoins(ids: readonly string[], sparkline: boolean): Promise<AssetProfile[]> {
  const rows: Json[] = [];
  for (let i = 0; i < ids.length; i += PAGE)
    rows.push(...(await markets(`&ids=${ids.slice(i, i + PAGE).join(',')}`, sparkline, { gate: patient })));
  return parseCoinGeckoMarkets(rows);
}

export const coinGeckoGlobal = async (): Promise<GlobalStats> =>
  parseCoinGeckoGlobal(await fetchJson(`${API}/global`));
