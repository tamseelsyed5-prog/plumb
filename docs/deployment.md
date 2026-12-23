# Running Plumb

There are three ways to run it:

| | Accounts, sync and alerts around the clock | What you need |
| --- | --- | --- |
| [With Docker](#with-docker) | yes | A machine with Docker |
| [With Node](#with-node) | yes | Node 22.18 or newer |
| [As plain files](#as-plain-files) | no | Any web host |

Every setting is explained in [`.env.example`](../.env.example). None is needed to try Plumb out.

## Choose a region first

The server reads market data from the exchanges itself, for alerts, for the record of liquidations and as a shared cache. That record only covers the time in which it runs, so it should stay on. Some exchanges refuse requests from some countries. [Bybit's documentation](https://bybit-exchange.github.io/docs/v5/guide) names the United States and mainland China, and Binance refuses futures requests [from the United States](https://dev.binance.vision/t/error-451-when-accessing-the-futures-api-from-us/16725). Many cloud providers start new machines there, so choose the region yourself, and check that the exchanges' terms allow what you plan.

When an exchange refuses the server, Plumb says so under Admin and goes on with the others. Each visitor's browser also talks to the exchanges directly, so what visitors see depends on where they are.

## With Docker

This starts Plumb with a PostgreSQL database. Copy the settings file and fill in the two that have no default, `AUTH_SECRET` and `POSTGRES_PASSWORD`:

```bash
cp .env.example .env
```

```bash
docker compose up --build --detach
```

Plumb now runs at <http://localhost:8787>. The app container runs without root rights and cannot write to its own disk. Everything worth keeping is in the `database` volume.

To run the image by itself, with the built-in database in a volume:

```bash
docker build --tag plumb .
```

```bash
docker run --detach --name plumb --publish 8787:8787 --volume plumb:/data \
  --env AUTH_SECRET="$(openssl rand -hex 32)" --env PUBLIC_URL=http://localhost:8787 plumb
```

Write the secret down before you replace the container. With a new one, everybody has to sign in again.

## With Node

```bash
pnpm install --frozen-lockfile
```

```bash
pnpm build
```

Set `NODE_ENV=production`, `AUTH_SECRET` and `PUBLIC_URL` in `.env`, then:

```bash
pnpm start
```

The server serves the built web app and its API on one port. Without `DATABASE_URL` it keeps its data in `.data`. Node runs the TypeScript sources directly, so there is no build step for the server.

## Put it on the internet

Plumb speaks plain HTTP and expects a reverse proxy in front of it that takes care of HTTPS. Browsers only allow installing the app and sending notifications over HTTPS.

1. Set `PUBLIC_URL` to the address people type in, such as `https://plumb.example.com`. The server refuses changes that come from pages on any other address.
2. Set `TRUSTED_PROXIES` to the address your proxy connects from. Without it, all visitors share one rate limit. A proxy on the same machine reaches the container through Docker's own network, which is usually part of `172.16.0.0/12`.
3. Keep the port off the internet. If the proxy runs on the same machine, set `PORT=127.0.0.1:8787` in `.env`, which `compose.yaml` passes on to Docker.

With [Caddy](https://caddyserver.com/docs/quick-starts/reverse-proxy), which gets certificates by itself, the whole configuration is:

```caddyfile
plumb.example.com {
	reverse_proxy localhost:8787
}
```

Live prices go from the exchanges straight to the browser, so the proxy needs no settings for WebSockets.

If the server's own way out is restricted, it needs HTTPS and WebSocket access to the hosts in [`packages/feeds/src/hosts.ts`](../packages/feeds/src/hosts.ts), to the news feeds, and to the notification services of Google, Mozilla, Apple and Microsoft.

## The first administrator

Sign up in the app like everyone else. Then give your account the role from the command line:

```bash
docker compose exec app node apps/server/src/cli.ts role you@example.com admin
```

Without Docker, use the command below. The built-in database belongs to one program at a time, so stop the server first unless it uses PostgreSQL.

```bash
pnpm role you@example.com admin
```

After that, Admin appears in the navigation. It shows how the server is doing, manages people and plans, and switches features on and off.

If the server is only for you, set `SIGN_UP=off` once you have an account.

## Mail

Without `SMTP_URL`, accounts work without confirming an address, and links for a new password are written to the server's log. That is fine for a private copy. For a public one, set `SMTP_URL` and `MAIL_FROM`, so people can recover their accounts and nobody can sign up with someone else's address.

## Backups

With PostgreSQL:

```bash
docker compose exec -T db pg_dump --username plumb --clean --if-exists plumb > plumb.sql
```

To put it back, stop the app, load the file, and start the app again:

```bash
docker compose stop app
```

```bash
docker compose exec -T db psql --username plumb --quiet plumb < plumb.sql
```

```bash
docker compose start app
```

With the built-in database, stop the server and copy its data folder.

Devices notice when the server has gone back in time, and send their newer lists, portfolios and alerts again. People can also save a backup of their own under Settings.

## Updates

```bash
git pull
```

```bash
docker compose up --build --detach
```

The database is brought up to date when the server starts. Open tabs offer to reload when a new version is ready.

## More than one server

Several servers can share one PostgreSQL database behind a load balancer. One of them watches alerts and records liquidations, and another takes over within 15 seconds when it stops.

## Keeping an eye on it

- `GET /api/health` answers `{"ok":true}` when the server and its database work. The image uses it as its health check.
- The log is one JSON object per line in production.
- Admin → Overview shows accounts, alerts, how each exchange is doing, and the latest changes administrators made.

## As plain files

Everything except accounts works without the server. Build the web app and put `apps/web/dist` on any web host:

```bash
pnpm build
```

The host has to answer unknown addresses with `index.html`, because the pages have addresses of their own. Lists, portfolios and alerts then live in the browser, and alerts work while the app is open. Headlines are missing, because news sites do not let browsers read their feeds. So is OKX's history of open interest and of accounts long or short. The history of liquidations begins when the page is opened.

### A demo that runs anywhere

```bash
pnpm build:demo
```

This makes `apps/web/dist-demo`, a build that runs from any folder and even inside a frame on another page. It has no server, asks no exchange for anything, and shows simulated data, labeled as such.

## Give it another name

"Plumb" is a working title. It is written down in these places:

| Where | What |
| --- | --- |
| `apps/web/src/config.ts` | `PRODUCT`, `TAGLINE`, and `REPOSITORY_URL`, the link to the source code |
| `apps/web/index.html` | The title, the description and the text for browsers without JavaScript |
| `apps/web/public/manifest.webmanifest` | `name`, `short_name` and `description` of the installed app |
| `scripts/icons.mjs` | The icon. Run `pnpm icons` after changing it |
| `apps/server/src/auth.ts` | `appName` |
| `MAIL_FROM` in `.env` | The sender of emails |
| `apps/server/src/alerts/webhook.ts` and `market/news.ts` | How the server introduces itself to other servers |

The names of the packages (`@plumb/…`) and of the database never show up in the app.

## Publish the source code

1. Put the repository's address into `REPOSITORY_URL` in `apps/web/src/config.ts`. Settings → About then links to it. The license asks everyone who runs Plumb for others to offer them the source.
2. On GitHub, switch on private vulnerability reporting in the repository's security settings. [CONTRIBUTING.md](../CONTRIBUTING.md) sends people there.
3. The checks in `.github/workflows` start with the first push and need no secrets.
