# Four platforms, one application

Plumb brings together what people use four sites for: [TradingView](https://www.tradingview.com/), [Vela](https://vela.luxalgo.com/chart), [CoinMarketCap](https://coinmarketcap.com/) and [CoinGlass](https://www.coinglass.com/). This page shows what each one offers, where they overlap, how Plumb merges the overlaps, and what it leaves out.

**How the sites were studied.** In December 2026. Vela's source code was read and run. The other three were studied through what search engines show of their own pages: feature lists, help articles, methodology and API documentation. The sites themselves could not be opened from the environment this was built in, and nothing behind a login was seen. Treat statements about them as a good map, not as a test report.

## The four platforms

### TradingView: charts for every market

| | |
| --- | --- |
| Core | Charts, screeners, alerts, practice trading, strategy tests, portfolios, calendars, news, scripts by its community |
| Data | More than 100 stock and futures exchanges and more than 50 crypto exchanges. Crypto is in real time. Many stock and futures exchanges charge extra for that |
| Analysis | More than 20 chart types, more than 100 drawing tools, more than 400 indicators, replay of the past. For crypto also open interest, funding and liquidations, summed up over exchanges |
| How people work | Everything surrounds one chart: symbol and interval on top, drawing tools on the left, watchlist, alerts and news on the right, the strategy report below. Screeners, heatmaps and coin pages are separate |
| What Plumb takes from it | The chart as a workplace with panels around it, alerts on more than the price, practice trading, strategy tests, a screener whose results can also be seen as a map |

### Vela: an open charting engine

| | |
| --- | --- |
| Core | A chart workspace. The engine is open source. A paid version adds order flow charts and an editor for scripts |
| Data | Binance, Coinbase and Hyperliquid in the open version |
| Analysis | A library of indicators and drawing tools, volume profile, heatmaps, replay |
| How people work | Up to 16 charts in a grid that share symbol, interval, crosshair and style. Keyboard first. On phones, one bar at the bottom and sheets that slide up |
| What Plumb takes from it | The engine itself, with its drawing tools, indicators and grids |

### CoinMarketCap: the whole crypto market in a table

| | |
| --- | --- |
| Core | Assets ranked by market cap, sectors, gainers and losers, a page for each coin and exchange, portfolio, watchlists, price alerts, news |
| Data | Asks the exchanges every minute. A coin's price is an average over its markets, weighted by volume, without outliers |
| Analysis | Fear and greed, altcoin season, Bitcoin's share, a heatmap, readings about the market cycle |
| How people work | Start at the table, filter, open a coin. Each index has a page of its own |
| What Plumb takes from it | The ranked table as the start page, sectors, the asset page, the portfolio, the sentiment readings |

### CoinGlass: what traders with leverage are doing

| | |
| --- | --- |
| Core | Open interest, funding, liquidations, long and short accounts, options and ETF flows, by exchange |
| Data | More than 30 exchanges. In its paid API, liquidations arrive every second, open interest about every 10 seconds and funding about every 20 |
| Analysis | Heatmap and map of estimated liquidation levels, order book heatmap, RSI of all coins, funding gaps between exchanges, cycle readings |
| How people work | One page per figure. Its own guide suggests an order: find the cluster on the heatmap, check past liquidations, see in the open interest whether positions grew, see in the funding who pays |
| What Plumb takes from it | All of these figures, but side by side: six tabs that keep the chosen asset, and the same figures as layers on the price chart |

## Where they overlap

● a main strength, ○ offered in part or found only in some places. An empty field means that it was not found, not that it does not exist.

| What people want to do | TradingView | Vela | CoinMarketCap | CoinGlass | In Plumb |
| --- | :-: | :-: | :-: | :-: | --- |
| See how the market is doing | ● | | ● | ○ | Markets |
| Find assets by their figures | ● | | ○ | ○ | Markets |
| Look one asset up | ● | | ● | ● | Asset page |
| Read and draw on charts | ● | ● | ○ | ○ | Chart |
| Compare several charts | ● | ● | | | Chart |
| Replay the past | ● | ● | | | Chart |
| Test a strategy | ● | | | | Chart |
| See the order book and trades | ○ | | | ● | Chart |
| Practice trading | ● | | | | Chart, Portfolio |
| See where positions would be liquidated | ○ | | ○ | ● | Chart, Derivatives |
| Follow funding, open interest, liquidations | ○ | | ○ | ● | Derivatives |
| Read the options market | ○ | | | ● | Derivatives |
| Judge the mood and the cycle | | | ● | ● | Sentiment |
| Keep track of holdings | ● | | ● | | Portfolio |
| Be told when something happens | ● | | ○ | ○ | Alerts |
| Follow news and dates | ● | | ○ | ○ | Pulse |

## How the overlaps were merged

One rule decided every case: **a figure has one home, one name and one source, and every other place links to it.**

| Found as | In Plumb |
| --- | --- |
| Ranked table, gainers and losers, most active, heatmap, screener | One table with five views and any filter, with a map above it. The well-known lists are ready-made filters |
| Coin pages on three sites | One asset page: price, where it trades, futures, key figures, what you own of it |
| Liquidation heatmap on a page of its own | A layer on the price chart, where it can be compared with the candles, and a larger view under Derivatives |
| Fear and greed, altcoin season, RSI of all coins and cycle readings on separate pages | One Sentiment page. Every reading shows how it compares with its own past |
| Pages for each futures figure | One section that keeps the asset while you switch between figures |
| Three watchlists | One star. It feeds the table, the chart, Pulse and search |
| Alerts for price here, funding there | One list and one form for nine figures |
| News, calendars, alarms about unusual moves | One stream: Pulse |
| Four search fields | One, opened with ⌘K or Ctrl K from anywhere |

The way through is the same everywhere. Something catches your eye in a table, a map or Pulse. One click opens the asset, a second its chart. There you see who is leveraged and where, set an alert on a price, or try the trade with made-up money. The chosen asset stays with you.

## What each section holds

**Markets.** The state of the market in one sentence. A map sized by volume, market cap or open interest. A table with views for overview, performance, derivatives, technical readings and supply. Filters by any figure, sector or type, ready-made and saved screens, favorites, download as CSV.

**Asset.** Price over a day to its whole history, futures by exchange, markets where it trades, key figures, technical readings, others in its sector, your holdings.

**Chart.** Nine chart styles, more than 100 indicators, 79 drawing tools, up to 16 charts that move together, replay, comparison, saved layouts. Layers for estimated liquidation levels, order book heatmap, open interest, funding, liquidations, accounts long and volume delta. Beside it the watchlist, the order book of one exchange or of all merged, trades, liquidations. Practice orders with leverage, take profit and stop loss. Tests of three strategies with fees.

**Derivatives.** Overview, funding (over time, by exchange, cost of holding, gaps between exchanges), open interest, liquidations (by hour, as they happen, and estimated levels over time or now), long and short accounts, options for Bitcoin and Ethereum (open interest by strike and expiry, max pain, volatility).

**Sentiment.** Fear and greed with what happened after similar readings, altcoin season, a leverage score, how wide the move is, Bitcoin's share, relative strength of all assets, five long-term readings for Bitcoin compared with their own history.

**Portfolio.** Transactions typed in or imported from a CSV file, worth over time against money put in, open and closed profit, share of each asset. Next to it the practice account.

**Alerts.** On price, 24-hour change, volume, RSI for three periods, funding, open interest and liquidations. In the app, as a notification with the app closed, or as a webhook.

**Pulse.** Large liquidations, fast moves, funding that turns or becomes extreme, jumps in open interest, headlines from six publications. Dates that are certain: funding, option expiries, closes of the week, month and quarter.

**And around it:** light and dark, three color schemes for gains and losses, phone to wide screen, installable, works offline, accounts with sync between devices, an administration area with roles, plans and feature flags.

## What was left out, and why

| Left out | Reason |
| --- | --- |
| Stocks, currencies and futures from traditional exchanges | Real-time data needs licenses. Only perpetuals on stocks and commodities that crypto exchanges list are included. The data model is ready for more |
| ETF flows, token unlocks, economic calendar | No free source that may be used in a product. Each needs a paid provider |
| Balances of exchanges, cycle readings from the blockchain | Need a blockchain data provider |
| "Trending" and "most visited" | Only CoinMarketCap knows its visitors. "Most active" shows what is traded instead |
| "Recently added" | The free data has no listing dates |
| Pine Script | The add-on for Vela has a license (AGPL) that would decide the license of the whole product |
| Footprint, market profile, Renko and Kagi charts | Not in the open version of the engine |
| A ranking of exchanges | Shares of open interest and volume per exchange are under Derivatives, markets per asset on its page |
| Positions of large Hyperliquid traders | Useful, but a product of its own. A candidate for later |
| Ideas, comments, following people | A community needs moderation. That is a decision, not a feature |
| Real orders | Needs keys to people's money and a security review of its own |

## What the others charge for

This may help when prices are decided.

- **TradingView** sells five levels that differ mostly in amounts: charts side by side, indicators per chart, number of alerts. Volume profile and footprint charts are paid, too. Its own pages disagree on some amounts.
- **Vela** gives the chart away and sells order flow charts and the script editor.
- **CoinGlass** keeps liquidation heatmaps for the higher levels of its API.

Plumb's plans follow the same idea: amounts for everyone (alerts, watchlists, portfolios, screens, charts side by side) and a few advanced features (estimated liquidation levels, funding gaps, alerts on derivatives, strategy tests, webhooks). At the moment all of it is open to everyone. [monetization.md](monetization.md) shows how to change that.

## Sources

**TradingView:** [features](https://www.tradingview.com/features/), [pricing](https://www.tradingview.com/pricing/), [data coverage](https://www.tradingview.com/data-coverage/), [additional market data](https://www.tradingview.com/support/solutions/43000471705-how-to-purchase-additional-market-data/), [chart types](https://www.tradingview.com/support/solutions/43000703407-chart-types-available-on-tradingview/), [Supercharts](https://www.tradingview.com/support/solutions/43000746464-getting-started-with-supercharts/), [alerts](https://www.tradingview.com/support/solutions/43000520149-introduction-to-tradingview-alerts/), [bar replay](https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/), [heatmap view](https://www.tradingview.com/blog/en/heatmap-view-in-screener-60678/), [derivative figures](https://www.tradingview.com/blog/en/aggregated-derivative-metrics-hyperliquid-61135/), [portfolios](https://www.tradingview.com/support/solutions/43000760937-tradingview-portfolios-track-your-assets-know-your-trades/), [options drawings](https://www.tradingview.com/blog/en/options-drawings-on-the-chart-63706/)

**Vela:** [source code](https://github.com/LuxAlgo/Vela), [product page](https://www.luxalgo.com/vela/), [announcement of the open core](https://www.luxalgo.com/blog/introducing-vela/), [workspace](https://docs.luxalgo.com/vela/user/workspace), [paid version](https://www.luxalgo.com/vela/pro.md)

**CoinMarketCap:** [start page](https://coinmarketcap.com/), [categories](https://coinmarketcap.com/cryptocurrency-category/), [gainers and losers](https://coinmarketcap.com/gainers-losers/), [heatmap](https://coinmarketcap.com/crypto-heatmap/), [charts](https://coinmarketcap.com/charts/), [altcoin season](https://coinmarketcap.com/charts/altcoin-season-index/), [cycle indicators](https://coinmarketcap.com/charts/crypto-market-cycle-indicators/), [portfolio](https://coinmarketcap.com/portfolio-tracker/), [how it collects data](https://support.coinmarketcap.com/hc/en-us/articles/360034116491-Market-Data), [how prices are calculated](https://support.coinmarketcap.com/hc/en-us/articles/360015968632-How-are-prices-calculated-on-CoinMarketCap), [mobile app](https://support.coinmarketcap.com/hc/en-us/articles/360018692752-CoinMarketCap-iOS-and-Android-mobile-app)

**CoinGlass:** [liquidation heatmap](https://www.coinglass.com/pro/futures/LiquidationHeatMap), [liquidation map](https://www.coinglass.com/pro/futures/LiquidationMap), [Bitcoin futures](https://www.coinglass.com/currencies/BTC/futures), [Bitcoin indicators](https://www.coinglass.com/currencies/BTC/indicators), [max pain](https://www.coinglass.com/pro/options/max-pain), [funding gaps](https://www.coinglass.com/ArbitrageList), [market peak signals](https://www.coinglass.com/bull-market-peak-signals), [indicator templates](https://www.coinglass.com/legend/templates), [API with update times](https://docs.coinglass.com/reference/endpoint-overview)
