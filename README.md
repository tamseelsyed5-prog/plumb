# Plumb

**Charts, markets, derivatives and your portfolio in one place. Open source, and yours to run.**

Traders keep four sites open: one for charts, one for the market, one for what leveraged traders are doing, one for their holdings. Plumb is one application for all of it, on a wide screen and on a phone.

![A price chart with estimated liquidation levels behind the candles, open interest below, and the order book and a practice order beside it](docs/images/chart.webp)

*All pictures show simulated data.*

## What it does

- **Markets.** Every asset in one table you can filter, sort and save, with a map of the day above it.
- **Chart.** More than 100 indicators, 79 drawing tools, up to 16 charts at once, replay. Liquidation levels, open interest and funding as layers behind the price. Order book and trades of one exchange or all of them merged.
- **Derivatives.** Funding, open interest, liquidations, long and short accounts and options, compared across exchanges.
- **Sentiment.** Fear and greed, altcoin season, relative strength and long-term readings, each next to its own history.
- **Portfolio.** What you own and how it did, from transactions you type in or import. Next to it an account with made-up money for practice.
- **Alerts.** On price, RSI, funding, open interest or liquidations. In the app, as a notification or as a webhook.
- **Pulse.** Large liquidations, fast moves and headlines in one stream.

It needs no account and no API keys. What you make stays on your device. If you sign in, it follows you to your other devices.

![The market as a map and as a table](docs/images/markets.webp)

![Markets, chart, derivatives and sentiment on a phone](docs/images/phone.webp)

## Try it

You need [Node](https://nodejs.org) 22.18 or newer and [pnpm](https://pnpm.io/installation) 10 or newer.

```bash
pnpm install
```

```bash
pnpm dev
```

Then open <http://localhost:5173>. There is nothing to configure. If no exchange can be reached, Plumb shows a simulated market and says so.

To run it for others, with Docker, with Node or as plain files, see [docs/deployment.md](docs/deployment.md).

## Documentation

| | |
| --- | --- |
| [Features](docs/features.md) | What TradingView, Vela, CoinMarketCap and CoinGlass offer, how Plumb merges it, and what it leaves out |
| [Architecture](docs/architecture.md) | The tools and why, the parts, and the way of a price from the exchange to the screen |
| [Design system](docs/design-system.md) | Colors, type, charts and shared parts |
| [Performance](docs/performance.md) | Measurements, and what keeps it fast |
| [Deployment](docs/deployment.md) | Three ways to run it, with accounts, mail, backups and updates |
| [Monetization](docs/monetization.md) | Roles, plans and feature flags, and how to connect Stripe |
| [Contributing](CONTRIBUTING.md) | Set-up, tests and conventions |

## Good to know

- **Most of it was tried with real data, not all.** In December 2026, prices, order books, trades, candles and futures figures from OKX, Hyperliquid, Coinbase and Binance's spot market passed every check, and so did Deribit, CoinGecko and the fear and greed index. Binance's futures and Bybit do not answer in the country this was built in. They, the headlines and notifications on a real phone have only been tested with stand-ins. `pnpm check:live` shows what works from where you are.
- **Liquidation levels are estimates.** No exchange publishes where its customers would be liquidated.
- **Plumb places no real orders** and never asks for keys to an exchange.
- **Exchanges and data sources have terms of their own.** CoinGecko, for example, asks to be named and limits free use. Check them before you run Plumb for many people or sell access.
- **This is not financial advice.** Figures can be late, incomplete or wrong.

## License

[AGPL-3.0](LICENSE). You may use, change and share Plumb. If you run a changed version for others, you have to offer them its source code.

The price chart is drawn by [Vela](https://github.com/LuxAlgo/Vela), made by LuxAlgo, under the Apache License 2.0. [NOTICE](NOTICE) lists what else asks to be named.
