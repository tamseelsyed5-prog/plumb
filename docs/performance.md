# Performance

Plumb should open quickly on a phone, answer a tap at once, and draw evenly while thousands of prices stream in. This page shows how it does, how to measure it, and what keeps it that way.

## Measurements

Taken in December 2026 on the built app with simulated data, on a machine with four cores and no graphics card. A real graphics card makes the chart cheaper still. "Phone" means a processor four times slower and a mobile connection with 1.6 Mbit/s and 150 ms delay.

### Opening a page

| Page | First content | Prices on screen | Largest content | Layout shift | Transferred |
| --- | --- | --- | --- | --- | --- |
| Markets, desktop | 0.08 s | 0.32 s | 0.31 s | 0.002 | 317 kB |
| Markets, desktop, again | 0.07 s | 0.26 s | 0.23 s | 0.002 | 1 kB |
| Chart, desktop | 0.08 s | 0.62 s | 0.60 s | 0.003 | 731 kB |
| Chart, desktop, again | 0.10 s | 0.53 s | 0.54 s | 0.003 | 1 kB |
| Markets, phone | 1.03 s | 2.76 s | 2.59 s | 0.003 | 317 kB |
| Markets, phone, again | 0.14 s | 0.79 s | 0.72 s | 0.003 | 1 kB |
| Chart, phone | 1.02 s | 3.24 s | 5.40 s | 0.000 | 731 kB |
| Chart, phone, again | 0.14 s | 0.61 s | 1.60 s | 0.000 | 1 kB |

The slowest case is the first visit to the chart on a slow phone. The chart engine is 414 kB, and nothing makes that arrive faster on such a line. Prices, the order book and the buttons do not wait for it.

### Drawing while prices stream in

| Page | Messages in, per second | Updates drawn, per second | Frame time: median, 95%, 99% | Late frames | Main thread busy |
| --- | --- | --- | --- | --- | --- |
| Markets | 178 | 4.3 | 16.7, 16.7, 16.8 ms | none | 8% |
| Markets, 20 times the messages | 3,693 | 10.0 | 16.7, 16.7, 16.8 ms | none | 13% |
| Chart | 192 | 10.0 | 16.7, 16.8, 16.8 ms | none | 17% |
| Chart, 20 times the messages | 3,973 | 10.0 | 16.7, 16.8, 16.8 ms | none | 22% |
| Derivatives | 179 | 4.0 | 16.7, 16.8, 16.8 ms | none | 2% |
| Derivatives, 20 times the messages | 3,680 | 10.0 | 16.7, 16.8, 16.8 ms | none | 5% |

At 60 frames a second, each frame has 16.7 ms. No task took longer than 50 ms in any of these runs.

### Answering while 20 times the messages stream in

| Action | Median | Slowest of six |
| --- | --- | --- |
| Sort the table | 32 ms | 32 ms |
| Type in the search | 32 ms | 48 ms |
| Switch between order book and trades | 32 ms | 32 ms |
| Open the timeframes and pick one | 32 ms | 32 ms |

Up to 200 ms counts as [good](https://web.dev/articles/inp).

### Memory

The chart page under 20 times the messages uses 12.9 MB after 5 seconds, 13.0 MB after 25 and 13.6 MB after 45. A longer run went from 12.3 to 13.0 MB in 100 seconds.

### With real data

Simulated data shows what the app itself costs. Exchanges add the time they take to answer. These figures are from 23 December 2026, from a machine in a data center behind a proxy. Binance's futures and Bybit refuse the country it stands in, so prices came from Binance's spot market and charts from OKX. That also means few messages: 14 a second on the chart page.

| What | How long |
| --- | --- |
| First prices on Markets | 0.4 to 1.0 s |
| First price on the chart page, 22 visits | 0.6 to 1.3 s |
| First candles | 1.2 to 1.7 s |
| A button for a range, such as 1D or 1Y | 1.3 to 2.0 s, or at once when the candles are already there |
| Another timeframe | 0.7 to 0.9 s |

While prices came in, the chart page drew 60 frames a second, no task took longer than 50 ms, and the main thread was 16% busy.

## Measure it yourself

```bash
pnpm build && pnpm perf
```

This prints the tables above. Nothing else should be running on the machine. To run one part only, name it: `loading`, `answering`, `running` or `memory`.

```bash
pnpm perf running
```

To feel the load in your own browser, add `?stress=20` to any address. It multiplies the updates of the simulated market.

## What keeps it fast

### Live data

- **The page never sees raw messages.** A worker decodes them and sends at most ten batches a second, and only when the page has finished with the last one. A slow device gets fewer updates, never a backlog. [architecture.md](architecture.md#from-an-exchange-to-the-screen) explains the steps.
- **Prices skip React.** `LivePrice` writes its text straight into the page. Use it for plain figures. `useTick()` renders its component on every change, so keep that component small.
- **Sorting and totals follow a slower beat.** `useTickBeat(ms)` changes at most once in that time.
- **Long tables only draw the rows in view.** `DataTable` does that by itself.
- **Nothing is subscribed to unless it is on screen.** Panels stay subscribed for two seconds after they close, so going back does not start over.
- **The chart draws on the graphics card.** Its liquidation levels are worked out again every three seconds at most, and only the last column is replaced unless the scale changed.
- **Nobody waits for the slowest exchange.** Each one is asked for its markets on its own, and a page goes ahead as soon as it has those it needs.
- **The newest candles come first.** A chart asks for 280, which fill the screen, draws them at once, and gets the 1,900 before them right after. Scrolling back loads 2,200 at a time, in requests that run side by side.

### Loading

- **Every page has its own file**, and the chart engine is only loaded with the chart.
- **Files load together, not one after another.** The build writes the list of files each page needs into `index.html`, and `public/boot.js` asks for them before the app starts.
- **The first frame is already in the HTML**, with the same lines in the same places, so nothing jumps when the app takes over.
- **After the first visit the app opens from the device**, through the service worker.
- **One font file of 57 kB**, cut down to the weights and widths in use. The fallback font is adjusted to the same size, so text does not move when the real one arrives.

## What to watch when you change something

- **The build fails if the chart engine ends up in what every page loads.** The usual cause is an import from `@luxalgo/vela` outside `features/chart/engine`. Import types with `import type`, and load the rest through `useEngine()`.
- **A test fails if the start page grows beyond 330 kB.**
- **Keep live values out of large components.** If a whole table renders ten times a second, its cells read the price one level too high.
- **Do not animate what follows live prices.** The tint on a changed price is a CSS transition of the color only.
- **Check with `?stress=20`** before and after. The status menu in the top bar shows how many messages arrive.
