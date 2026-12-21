# Real match data

Real IPL scoring needs a licensed feed. The app does not scrape websites or use undocumented addresses, and it never invents a score when a feed is missing.

## Turn on Sportmonks

The adapter for this one is written.

1. Buy a cricket plan and create a token. Plans started at 29 euros a month when checked in December 2026, and listed the IPL with ball-by-ball data.
2. In `.env`:

   ```
   CRICKET_PROVIDER=sportmonks
   SPORTMONKS_API_TOKEN=your token
   SPORTMONKS_SEASON_ID=the IPL 2027 season id
   ```

3. Restart, then open Settings as an administrator. "Match feed" shows whether it is connected, when it last updated, and any players it could not match.

**This adapter has not been run against the live service.** It was written from the public documentation and tested with recorded-style samples. Three fields for fielders (`batsmanout_id`, `catchstump_id`, `runout_by_id`) are not in the public docs. Before relying on it, run one real match and compare the scorecard. Wrong names there would affect catches, stumpings and run-outs, not runs or wickets.

## What was compared

| Provider | IPL ball-by-ball | Price | Notes |
|---|---|---|---|
| [Sportmonks](https://www.sportmonks.com/cricket-api/plans-pricing/) | Listed on every plan | From 29 euros a month | [Limit](https://docs.sportmonks.com/v2/cricket-api/api-rate-limit): 2,000 calls an hour per endpoint |
| [EntitySport](https://doc.entitysport.com/) | Documented | Not found publicly | Ask them |
| Roanuz | Documented, with push updates | Not found publicly | Push would be faster than polling |
| [Sportradar](https://developer.sportradar.com/cricket/reference/cricket-overview) | Not confirmed for the IPL | Sales only | Enterprise contracts |

Check two things with any vendor before paying: that their licence allows a public fantasy game, and that IPL 2027 is included.

## Add another vendor

Write one file in `server/providers/` that meets `CricketProvider` in `types.ts`:

- `fixtures()` returns the schedule.
- `snapshot(id)` returns every event known for a match. The pipeline works out what is new, changed or withdrawn.
- `normalize(event)` turns the vendor's fields into ours. It must throw on anything it does not understand, so a surprise is recorded and not guessed at.

Vendors that push can post to `/api/webhooks/cricket`, signed with `CRICKET_WEBHOOK_SECRET`.
