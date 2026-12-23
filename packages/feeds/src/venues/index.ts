import type { VenueId } from '@plumb/core';
import { BinanceAdapter } from './binance.ts';
import { BybitAdapter } from './bybit.ts';
import { CoinbaseAdapter } from './coinbase.ts';
import { HyperliquidAdapter } from './hyperliquid.ts';
import { OkxAdapter } from './okx.ts';
import type { VenueAdapter } from './types.ts';

/** Adding an exchange: implement `VenueAdapter`, add its id to `VENUES` in @plumb/core, and list it here. */
export const createAdapters = (): Record<VenueId, VenueAdapter> => ({
  binance: new BinanceAdapter(),
  bybit: new BybitAdapter(),
  okx: new OkxAdapter(),
  hyperliquid: new HyperliquidAdapter(),
  coinbase: new CoinbaseAdapter(),
});

export * from './types.ts';
