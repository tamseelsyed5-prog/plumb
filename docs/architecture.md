# How Plumb is built

This page covers the tools Plumb uses and why, the parts it consists of, and the way a price travels from an exchange to the screen.

Five decisions shape everything else:

1. **Browsers talk to the exchanges directly.** Prices, order books and candles do not pass through a server. That saves a hop, costs nothing to run, and scales with the number of visitors by itself.
2. **The data layer runs in its own thread.** However fast messages arrive, the page gets ten tidy batches a second (twenty if someone chooses so in Settings), and only when it has finished with the last one.
3. **The app works without an account and without a server.** What people make is saved on their device first. Signing in adds sync, not permission.
4. **Real and simulated figures never mix.** When no exchange can be reached, Plumb shows a simulated market and says so on every page.
5. **Code asks for a feature, never for a plan.** Selling subscriptions later is a change to one table and one new file. See [monetization.md](monetization.md).

## The parts

```mermaid
flowchart TB
  exchanges["Exchanges<br/>Binance, Bybit, OKX, Hyperliquid, Coinbase"]
  others["CoinGecko, Deribit,<br/>alternative.me, news feeds"]

  subgraph browser[Browser]
    worker["Feed worker<br/>adapters, engine, simulated market"]
    page["Page<br/>React, stores, charts"]
    storage[("Device storage<br/>lists, portfolios, alerts, layouts")]
    sw["Service worker<br/>offline copy, notifications"]
  end

  subgraph server[Plumb server, optional]
    runner["Alert runner and<br/>liquidation recorder"]
    api["API<br/>shared cache, accounts, sync, access"]
    db[("PostgreSQL<br/>or built in")]
  end

  exchanges -- "live prices, books,<br/>trades, candles" --> worker
  exchanges --> runner
  others --> api
  api -- "shared cache" --> worker
  worker -- "batches" --> page
  page <--> storage
  page <-- "sync" --> api
  runner -- "push" --> sw
  runner <--> db
  api <--> db
```

Without the server, the worker asks CoinGecko, Deribit and alternative.me itself.

| Folder | What it holds |
| --- | --- |
| `packages/core` | Calculations only: indicators, order books, liquidation levels, paper trading, alerts, portfolios, the strategy tester. No network, no clock of its own, no interface |
| `packages/feeds` | Market data: one adapter per exchange, reconnecting sockets, the engine that batches updates, and the simulated market |
| `packages/access` | Roles, plans, limits and feature flags |
| `apps/web` | The web app |
| `apps/server` | Accounts, sync, alerts around the clock, the record of liquidations, the shared cache |

`core` depends on nothing, `feeds` only on `core`, and `access` on nothing. Both apps use all three. This is why an alert fires at the same moment on the server and in an open tab: both run the same function.

## The tools

| Layer | Choice | Why | Considered instead |
| --- | --- | --- | --- |
| Language | TypeScript everywhere | The same types and calculations on both sides | Rust or Go for the server: faster, but the server does little work, and alerts would need a second implementation |
| Interface | React 19 with Vite 8 | A static build that any host can serve and that works offline | Next.js: rendering on a server gains little when every page shows live prices, and it would tie the app to a running server. Worth another look if asset pages should rank in search engines |
| Styling | Tailwind 4 with CSS variables as tokens | One set of [design tokens](design-system.md) that styles, SVG and canvas all read | A component library: hard to bend to a look of its own |
| Overlays | Radix | Focus, keyboard and screen readers done right, without a look | Writing them by hand |
| Chart engine | [Vela](https://github.com/LuxAlgo/Vela) 0.11 | WebGL with a canvas fallback, drawing tools, multi-chart grids and an indicator library, under the Apache license | TradingView's Lightweight Charts: small and solid, but without drawing tools or built-in indicators. Its Advanced Charts have both, but [may not be used in public repositories](https://www.tradingview.com/charting-library-docs/latest/quick-start/) |
| State | Zustand for settings and documents, TanStack Query for requests, own stores for live prices | Each kind of state changes at its own speed | One global store: every price would wake every subscriber |
| Server | Hono on Node 22 | Small and built on web standards. Node runs the TypeScript sources as they are | Fastify: just as good, with its own request and response types. NestJS: more structure than a small server needs |
| Database | PostgreSQL through Drizzle, or PGlite built in | The same SQL in both cases. Nothing to install to get started | SQLite: a second dialect to test |
| Accounts | Better Auth | Accounts stay in your own database, and self-hosting works | Hosted services such as Auth0 or Clerk: quick to start, but every copy of Plumb would need an account there |
| Installable app | Workbox through vite-plugin-pwa | Works offline and gets push notifications | Native apps: later, if ever. The web app covers phones |
| Tests | Vitest, Playwright, axe | Fast unit tests, and the real built app in a real browser | |
| Lint and format | Biome | One fast tool instead of two | ESLint with Prettier |

The lockfile pins every dependency to a version that is at least three days old, because hijacked releases are usually found within days. [CONTRIBUTING.md](../CONTRIBUTING.md) explains how that works.

## From an exchange to the screen

```mermaid
flowchart LR
  a["Exchange<br/>hundreds of messages a second"] --> b["Adapter<br/>one format for all"]
  b --> c["Engine<br/>keeps the latest of each"]
  c -- "10 batches a second,<br/>one at a time" --> d["Store<br/>tells who watches this asset"]
  d --> e["Cell<br/>writes its own text"]
```

1. **Adapter** (`packages/feeds/src/venues`). Each exchange has one file that knows its addresses and message formats. Everything after it sees the same types, in plain units. The sockets reconnect by themselves, wait longer after each failure, and notice when a line has gone silent.
2. **Engine** (`packages/feeds/src/engine.ts`). Merges everything since the last batch: the latest price per asset, the latest state of a candle, all trades up to a limit. It sends the next batch only after the page has confirmed the last one. If the page is busy, updates collapse instead of piling up. Order books are not even put together until a batch leaves.
3. **Store** (`apps/web/src/lib/ticks.ts`). Tells only the components that watch an asset that changed. A batch with two hundred changes touches the thirty rows on screen.
4. **Cell** (`LivePrice` in `apps/web/src/ui/figure.tsx`). Writes its text straight into the page and skips React. Sorting and totals follow on a slower beat.

In numbers: with 3,973 messages a second coming in, the chart page draws ten updates a second, and the main thread is 22% busy. [performance.md](performance.md) has the measurements.

In a tab that is hidden, batches come once a second. That is enough for alerts and costs next to nothing.

If a browser refuses to run a worker, which some embedded ones do, the same code runs on the page's own thread.

## Where the figures come from

| Figures | Source | Path |
| --- | --- | --- |
| Live prices | Binance. For what it does not list, and when it is silent: OKX, Bybit, Hyperliquid, then Coinbase | Direct |
| Order books and trades | The chosen exchange, or all of them merged | Direct |
| Candles | The chosen exchange | Direct |
| Funding, open interest and volume per exchange | Binance, Bybit, OKX, Hyperliquid | Server's cache, else direct |
| History of open interest and of accounts long or short | Binance, Bybit, OKX. Hyperliquid does not publish it | Direct |
| Funding history | All four futures exchanges | Direct |
| Liquidations as they happen | Binance, OKX, and the 40 largest contracts on Bybit | Direct |
| Liquidations in the past | Exchanges offer little or no history of them, so the server writes them down while it runs | Server, else since the page was opened |
| Market cap, supply, ranks | CoinGecko. When it is out of reach: exchange prices and stored supply, marked as estimates | Server's cache, else direct |
| RSI, volatility, long averages | Worked out from candles: Binance's where it lists the asset, otherwise the next exchange that does | Server's cache, else direct |
| Options | Deribit | Server's cache, else direct |
| Fear and greed | alternative.me | Server's cache, else direct |
| Headlines | RSS and Atom feeds | Server only |

Each asset has one **main market**, so its price does not jump between two sources. A perpetual comes before a spot market, and Binance before the others. Charts, alerts and practice trades use the same one. Every panel names its source and the time of its figures.

**One name per asset.** Exchanges call the same coin by different names and different coins by the same name. The list in `packages/feeds/src/catalog.ts` settles that for about 1,000 assets. What it does not know keeps the exchange's ticker, and futures whose prices are more than 30% apart are never added up.

If a browser may not read an exchange's answers because the exchange does not allow it, the request goes through the server's relay. OKX, for example, lets browsers read its prices, but not its history of open interest and of accounts long or short. The relay only serves the exchanges on Plumb's own list. When an exchange refuses a country, the refusal is passed on as it is.

**Some liquidations arrive late.** OKX reports many of its own between one and a half and more than four hours after the fact. They are added to the hour they belong to, so the past becomes complete, but they are not shown as news and set off no alert.

**An hour that nobody recorded is not shown as a calm one.** Along with the liquidations, the record notes every five minutes in which an exchange was connected. Hours in which the server was off are marked as not recorded, totals say how much of their time was recorded, and late reports for those hours are left out, because a few of them would make the hours look complete.

**Liquidation levels are an estimate.** No exchange says where its customers would be liquidated. The model in `packages/core/src/liquidations.ts` takes the growth of open interest, or a share of the volume where that is unknown. It assumes a spread of leverage from 5× to 100× and removes levels that the price has crossed. The interface says so wherever it shows them.

## When something fails

| What happens | What people see |
| --- | --- |
| One exchange is down or refuses the country | The others fill in. The status menu names the one that is missing and why. It is asked again after 30 seconds |
| One exchange is slow | Everything that does not need it goes ahead. A chart gives a better exchange two more seconds, then opens on the next one and stays there. A market that someone picked is waited for |
| No exchange can be reached | A simulated market, labeled "Simulated data". Plumb looks for real data after 10, 20, 40, then every 60 seconds and offers to switch. It never switches by itself |
| Prices stop arriving | A notice says so and goes away when they are back |
| No connection at all | The installed app opens, with everything that is saved on the device |
| The computer slept, or the server was off | Liquidations of that time are missing, and charts and totals say so. An alert that waits for a fall starts again once a whole hour was recorded |
| The server is down | Everything except accounts goes on. Changes wait on the device |
| One panel cannot load | That panel explains what went wrong and offers to try again. The rest of the page works |
| A new version was published while a tab was open | The tab offers to reload |

## What people make

Watchlists, portfolios, alerts, screens, practice accounts, chart layouts and drawings are **documents** (`packages/core/src/documents.ts`). One mechanism stores, syncs, exports and restores all seven kinds, and one function checks each of them on both sides.

- They live on the device. Signing in is not needed.
- With an account, one request carries changes both ways (`POST /api/sync`). Each device remembers how far it has read, so it only gets what is new.
- When two devices changed the same document, the later change wins. Portfolios are the exception: transactions from both sides are kept, because losing one is worse than seeing one twice.
- What the server refuses, for example because a plan is full, stays on the device, and the Account page says why.

## Alerts

An alert is watched in two places: by the server around the clock, and by an open tab, which also works without an account.

- Both use the function in `packages/core/src/alerts.ts`.
- When both fire, the two are recognized as one event.
- Only one tab watches, however many are open. When it closes, another takes over.
- If the app is on screen, the alert appears there. Otherwise it arrives as a notification. The server also calls the alert's webhook, if there is one.

On the server, one process watches all alerts, however many servers there are.

## Accounts and access

Signing in works with email and password, Google or GitHub. Sessions, passwords and tokens are handled by Better Auth. Roles, plans, limits and feature flags are explained in [monetization.md](monetization.md).

The database has 15 tables, described in `apps/server/src/db/schema.ts`. Deleting an account deletes everything that belongs to it. Changes made by administrators are written to a log.

## Security

- **Content security policy.** Scripts only from the app itself, connections only to the hosts on Plumb's list. Both the policy and the relay are built from `packages/feeds/src/hosts.ts`.
- **Requests that change something** are only accepted from Plumb's own pages. Cookies are not readable by scripts and are marked secure over HTTPS.
- **Webhooks and notifications** only go to public HTTPS addresses. The address is checked at the moment of connecting, and redirects are not followed, so an alert cannot be used to reach into the server's own network.
- **Limits.** Requests are limited per account or per address. Forwarded addresses only count when they come from a proxy you named.
- **Input** is checked by a schema before anything uses it, and documents have a size limit.
- **The container** runs without root rights and with a read-only disk.
- **No keys to exchanges.** Plumb places no orders and never asks for an API key.

## Where it can grow

- **Another exchange:** one file that implements `VenueAdapter`, its name in `VENUES`, its hosts in `hosts.ts`.
- **Stocks and currencies:** the data model already knows asset classes, and the simulated market includes some. Real-time stock data needs a license, so it belongs behind the server with `requireEntitlement()`.
- **Real orders:** the practice account shows what the interface needs. A real one would need keys, so it should be a service of its own.
- **Many more alerts than one process can watch:** the runner keeps alerts by asset, so they can be divided by asset between several processes.
