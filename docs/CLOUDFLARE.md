# The multiplayer version on Cloudflare (free)

This puts the full game online on Cloudflare's free Workers plan: accounts, shared leagues, live auctions and chat, at an address like `https://wicket-league.<your-name>.workers.dev`. It is the same server code as `npm start`, with a few files swapped for Cloudflare's own (in `cloud/`).

## Put it online

You need a free Cloudflare account. Create it yourself at cloudflare.com, and choose your `workers.dev` name when Cloudflare asks (it becomes part of the address).

**From this Mac** (simplest):

```bash
npx wrangler login
```

This opens Cloudflare in your browser to let this project publish to your account. Then:

```bash
npm run deploy:cloud
```

It builds, uploads, and prints the address. Run it again after any change.

**Automatically from GitHub** (every push to `main` updates the site, after the tests pass):

1. In Cloudflare, create an API token from the "Edit Cloudflare Workers" template, and note your Account ID (on the Workers overview page).
2. In the GitHub repository, go to Settings, Secrets and variables, Actions, and add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

Until both secrets exist, `.github/workflows/cloudflare.yml` does nothing.

**Then sign up first.** The first account created becomes the site admin (Settings shows the branding and data-feed panels), unless `ADMIN_EMAILS` is set.

## Optional settings

Set these in the Cloudflare dashboard (your Worker, Settings, Variables and Secrets), or with `npx wrangler secret put NAME`:

| Name | What it does |
|---|---|
| `PUBLIC_URL` | Your address, for links in emails. Without it, the address the site was opened at is used. |
| `ADMIN_EMAILS` | Comma-separated emails that are admins. |
| `RESEND_API_KEY`, `MAIL_FROM` | Sends password-reset emails through Resend. Without them, "Forgot your password?" cannot deliver a link. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Turns on "Continue with Google". |
| `CRICKET_PROVIDER` and the provider's settings | Live match data, as in [PROVIDERS.md](PROVIDERS.md). Off by default, so real-season leagues can hold their auction but score nothing until a feed is connected. Practice leagues play simulated matches. |
| `PRACTICE_WRITES_PER_DAY` | See below. Default 60000. |

## How it fits the free plan

The free plan allows, each day (reset at 00:00 UTC, 5:30 am in India): 100,000 requests, 5 million rows read and 100,000 rows written, plus 5 GB of storage. When a daily limit is reached, saving stops until the reset; nothing is charged.

Measured in Cloudflare's runtime on a test machine (`node scripts/cloud-usage.ts`), for a league of 8 managers:

| What | Rows written | Rows read |
|---|---|---|
| Sign up | 11 | 9 |
| Create a league with a friend and 6 computer managers | about 900 | about 1,300 |
| A full live auction (about 130 players on the block) | about 23,000 | about 31,000 |
| A practice match watched ball by ball | about 4,800 | about 170,000 |
| A practice match finished instantly | about 1,800 | about 2,600 |
| Opening a page | 0 | 300 to 3,900 |
| Background work for a real-season league | 0 | about 32,000 a day |

Requests are not the limit: live updates arrive over one connection, so a screen in a live auction made no requests after it opened (measured for a minute).

**Practice matches rest for the day** once 60,000 rows have been written that day (`PRACTICE_WRITES_PER_DAY`). Pressing play then explains why, and a season playing on its own pauses. That keeps the rest of the day's allowance for auctions and real leagues. In practice that is about 12 matches watched ball by ball, or 30 finished instantly, across the whole site each day.

## How it differs from the Node server

- **One game object.** Everything runs in a single Cloudflare Durable Object with its own SQLite database, which suits leagues among friends. It stays awake while anyone is connected or an auction clock is running.
- **Passwords.** On the free plan a request may get as little as 10 ms of computing, too little for a proper password check, so the browser does the slow part (PBKDF2, 600,000 rounds, salted with the email) and the server stores a quick hash of the result. Someone who copied the database would still have to repeat the slow part for every guess. See `web/src/secret.ts`.
- **Background work** (trade deadlines, waivers, the match feed) runs on a timer Cloudflare wakes every minute, only while a real-season league is active or a feed is set up.
- **Restarts.** If Cloudflare restarts the game during a live auction, the auction is paused and the commissioner resumes it, as with the Node server.

## Try it on this machine

```bash
npm run build:cloud
npm run dev:cloud
```

Open http://localhost:4104. Data is kept in `storage/cloud`. `npm run test:cloud` builds it and runs a two-player test in Cloudflare's runtime: sign-up, a shared league, a live auction seen on both screens, cross-site requests refused, the practice limit, and everything still there after a restart.

## Not yet checked on a real Cloudflare account

Everything above ran in Cloudflare's own runtime (`workerd`) on this machine, not on Cloudflare itself. In particular, Cloudflare's documents disagree on whether free-plan Durable Objects get 10 ms or 30 seconds of computing per request. The game was built for the stricter figure (no slow password work on the server), but the first real test is the deploy.
