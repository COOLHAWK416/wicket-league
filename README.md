# Wicket League

Fantasy cricket for the IPL: private leagues, live salary-cap auctions, weekly matchups and ball-by-ball scoring.

## Run it

Needs Node 24 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:4100. The first account you create is the administrator.

To look around a league that is already mid-season, use the demo. It has its own database, so it never touches your real one.

```bash
npm run seed:demo
npm run demo
```

Open http://localhost:4101. The demo logins and their shared password are at the top of `scripts/seed-demo.ts`. To start over, stop the demo and run `npm run seed:demo -- --reset`.

## Two kinds of season

| | IPL 2027 | Practice season |
|---|---|---|
| Players | Real squads | Real squads |
| Matches | Real, from a licensed data feed | Simulated, and labelled so on every screen |
| Needs a key | Yes, see [docs/PROVIDERS.md](docs/PROVIDERS.md) | No |
| Clock | The real calendar | You control it |

Without a feed, IPL 2027 leagues can still hold their auction and set lineups. Scores stay empty. They are never made up.

## How it is put together

| Folder | What is in it |
|---|---|
| `shared/` | Rules used by both sides: scoring, squad limits, lineups, match state |
| `server/modules/` | The game: auction, scoring, leagues, market, ingest |
| `server/providers/` | Match data sources. One file per vendor |
| `server/http/` | Routes, page data, live sockets |
| `web/src/` | The React app |
| `web/solo/` | The browser-only preview for GitHub Pages |
| `tests/` | `npm test` |

Worth knowing before changing things:

- **The server decides the auction.** Browsers send a bid and draw what comes back. Prices, clocks, budgets and squad limits are all checked in one place (`server/modules/auction.ts`), and the room is saved after every step, so a restart resumes it.
- **Match state is rebuilt from events.** Every raw event is stored. A corrected ball replaces the old one and points are recalculated, so late scorer changes cannot double count.
- **Points are a pure function** of a player's stat line and the league's rules (`shared/scoring.ts`).

## The preview on GitHub Pages

GitHub Pages can only serve files, so the preview runs the real server code in a background thread of each visitor's browser, with SQLite compiled to WebAssembly. **Everyone who opens it plays alone** against computer managers, and their game is saved in their own browser. There are no accounts, and nothing is sent anywhere.

Every push to `main` runs the tests, rebuilds the preview and publishes it (`.github/workflows/pages.yml`). To see it on your own machine first:

```bash
npm run build:pages
npm run serve:pages
```

Open http://localhost:4102/wicket-league/. The stand-ins that make this work are in `web/solo/`; the game itself is the same code as the full version. On a custom domain, build with `PAGES_BASE=/`.

Playing together needs the full version, below.

## Free multiplayer on Cloudflare

The full game, accounts and live auctions included, also runs on Cloudflare's free plan, at an address like `https://wicket-league.<your-name>.workers.dev`. `npx wrangler login`, then `npm run deploy:cloud`. Setup, settings, how much of the free allowance a league uses, and what is not yet checked are in [docs/CLOUDFLARE.md](docs/CLOUDFLARE.md).

## Put it online

It is one Node process with one SQLite file, which suits a single server with a persistent disk (Fly, Render, Railway or a VPS).

1. `npm ci && npm run build`
2. Set `PUBLIC_URL` to your https address, `HOST=0.0.0.0`, `STORAGE_DIR` to the persistent disk, `TRUST_PROXY=1` and `ADMIN_EMAILS`.
3. `npm start`

Run **one** copy only. Auction rooms live in memory, so two copies would disagree. Growing past one server means moving to Postgres and sharing the rooms through something like Redis.

Back up `wicket.db` with `sqlite3 wicket.db ".backup copy.db"`, not by copying the file while the server is running.

## Before a public launch

- Have the terms and privacy pages reviewed. They are honest drafts, not legal advice.
- Replace the support address in Settings, Branding.
- Player names and stats come from Wikipedia (CC BY-SA), credited at `/credits`. There are no photos, team logos or official marks. Check whether using player names commercially needs permission where you operate.
- The game is free to play. Entry fees or prizes would bring gaming laws into it.
