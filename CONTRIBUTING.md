# Contributing

Bug reports, ideas and code are welcome. For anything larger than a fix, please open an issue first, so nobody works on something that does not fit.

## Set up

You need Node 22.18 or newer and pnpm 10 or newer. A newer pnpm fetches the version this project uses by itself.

```bash
pnpm install
```

```bash
pnpm dev
```

The app is at <http://localhost:5173> and its server at port 8787. Both restart when you save, but after a change to `.env` you have to start them again. The server keeps its data in `.data`; delete that folder to start over.

`pnpm dev:web` starts the app without a server. To work with prices that behave the same way everywhere, choose **Simulated** under Settings, Market data.

## Find your way

| You want to change | Look in |
| --- | --- |
| A page | `apps/web/src/features/<section>` |
| A button, table or dialog used everywhere | `apps/web/src/ui`, and [docs/design-system.md](docs/design-system.md) |
| A chart that is not the price chart | `apps/web/src/charts` |
| The price chart's layers, markers and data | `apps/web/src/features/chart/engine` |
| A calculation | `packages/core/src` |
| How an exchange is read | `packages/feeds/src/venues` |
| What an asset is called, its sectors, its entry at CoinGecko | `packages/feeds/src/catalog.ts`, smaller coins in `smaller.ts` |
| The simulated market | `packages/feeds/src/sim` |
| What a plan or role may do | `packages/access/src` |
| Accounts, sync, alerts on the server | `apps/server/src` |

[docs/architecture.md](docs/architecture.md) explains how the parts work together.

## Check your work

```bash
pnpm check
```

This runs the linter, the type checker and the unit tests. `pnpm format` fixes most of what the linter finds.

```bash
pnpm build && pnpm e2e
```

This tests the built app in a real browser. The first time, it needs `pnpm exec playwright install chromium`. The tests do not use the internet: prices are simulated or come from a stand-in exchange in `e2e/support`.

```bash
pnpm check:live
```

This asks the real exchanges everything the app asks them, and checks whether the answers make sense: candles without gaps, books that do not cross, one price for one coin. It takes about half a minute. Run it after a change to an exchange's file, and whenever a figure looks wrong, because exchanges change things without notice. It also names assets whose price differs between two exchanges. Usually that means two coins share a ticker, and `OWN_TICKERS` in `catalog.ts` tells them apart.

The server tests use the built-in database. To run them on PostgreSQL, as CI does too:

```bash
TEST_DATABASE_URL=postgres://user:password@localhost:5432/postgres pnpm vitest run apps/server
```

If you touched something that runs on every price, compare `pnpm perf` before and after. See [docs/performance.md](docs/performance.md).

## Conventions

- **Calculations go into `packages/core`** as plain functions with tests. The app and the server share them.
- **Ask for a feature, never for a plan**: `useFeature('…')`, `<Gate>`, `requireEntitlement('…')`.
- **Every figure names its source.** Estimates and simulated figures are called that.
- **Every panel handles loading, errors and nothing to show.** `Async` does all three.
- **Do not invent data.** If a source does not answer, say so.
- **Text** is short, in plain words and American English. Buttons say what they do.
- **Comments** explain why, not what.

The sources run in Node without a build step. That is why imports carry their file extension (`./feed.ts`) and why TypeScript features that produce code, such as `enum`, are not used.

## Dependencies

Think twice before you add one: it is code that everybody downloads and that somebody has to watch.

- Versions are exact. `pnpm add --save-exact <name>`
- pnpm refuses versions younger than three days (`minimumReleaseAge` in `pnpm-workspace.yaml`). Hijacked releases are usually found within that time.
- `.pnpmfile.cjs` keeps build and test tools out of the server's installation. It contains the reason.
- The license has to be compatible with the AGPL. Licenses of everything in the web app are collected during the build.

## Change the database

Edit `apps/server/src/db/schema.ts`, then:

```bash
pnpm --filter @plumb/server db:generate
```

This writes a migration to `apps/server/drizzle`. Read it before you commit it. The server applies new migrations when it starts.

## Security problems

Please do not open a public issue. Use "Report a vulnerability" under the repository's Security tab, so it can be fixed before it becomes known.

## License

By contributing you agree that your work is published under the project's license, the [AGPL-3.0](LICENSE).
