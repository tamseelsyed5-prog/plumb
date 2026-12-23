/**
 * Every outside address market data comes from. The server's relay and the content security policy are built
 * from these lists, so a new source has to be added here before a browser may use it.
 */
export const REST_HOSTS = [
  'api.binance.com',
  'data-api.binance.vision',
  'fapi.binance.com',
  'api.bybit.com',
  'www.okx.com',
  'api.hyperliquid.xyz',
  'api.exchange.coinbase.com',
  'www.deribit.com',
  'api.coingecko.com',
  'api.alternative.me',
] as const;

/** Where these hosts answer, but never let a browser read the answer. */
export const CLOSED_TO_BROWSERS = ['www.okx.com/api/v5/rubik/'] as const;

export const SOCKET_ORIGINS = [
  'wss://data-stream.binance.vision',
  'wss://fstream.binance.com',
  'wss://stream.bybit.com',
  'wss://ws.okx.com',
  'wss://api.hyperliquid.xyz',
  'wss://ws-feed.exchange.coinbase.com',
] as const;

/** Asset logos. */
export const IMAGE_ORIGINS = ['https://coin-images.coingecko.com', 'https://assets.coingecko.com'] as const;
