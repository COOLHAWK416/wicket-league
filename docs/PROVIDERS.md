# Real match data

Real IPL scoring needs a licensed feed. The app does not scrape websites or use undocumented addresses, and it never invents a score when a feed is missing.

## Turn on CricketData.org (free, or from $5.99 a month)

1. Sign up at cricketdata.org. The key is on the Subscribe page, in the "API Key" column.
2. In `.env`:

   ```
   CRICKET_PROVIDER=cricketdata
   CRICKETDATA_API_KEY=your key
   ```

   On Cloudflare, run `npx wrangler secret put CRICKETDATA_API_KEY` and paste the key when asked, and set `CRICKET_PROVIDER` the same way.
3. Restart. IPL 2027 is found by name, and its schedule is checked twice a day.

**Use the key in one place.** Two copies of the app with the same key share one daily allowance, and each thinks it has all of it.

### What it sends

Scorecards, not every ball. From real IPL 2026 replies in December 2026:

| | |
|---|---|
| Sent | Runs, balls, fours, sixes, how each batter was out and by whom, overs, maidens, wickets, wides, no-balls, catches, stumpings, run-outs (one name counts as a direct hit, two as an assist each) |
| Not sent | Dot balls, the playing XI, who the Impact Player was. No 2026 match had ball-by-ball. |
| So | Dot balls score nothing. A player counts as playing once they bat, bowl or help take a wicket. Impact Players count in full. |

Our expected points per match include some dot-ball points, so bowlers will tend to finish a little under them.

### Requests

| | Free plan | Paid plan |
|---|---|---|
| Requests a day | 100 | 2,000 or more |
| One scorecard | 10 (measured) | 1 (their announcement of May 2022, not measured) |
| Match summary, schedule, squads | 1 each (measured) | 1 each |

`server/modules/pace.ts` spreads what is left over the day's matches, and always keeps back one scorecard for the end of each. Simulated days on the free plan updated points about every 35 to 40 minutes with one match and every 60 to 85 with two, with final points a few minutes after the end. With one request per scorecard they update every minute. The plan's real limits are read from each reply, so nothing needs changing after an upgrade except the key.

### Checked, and not checked

- Five real 2026 matches, including a super over and a washout, were run through the app. The points of all 95 performances by players in our list equalled a separate calculation from the raw data.
- 25 recent matches of other competitions (December 2026) were read for who batted when, and all agreed with the published results. When the toss winner bats first, the second innings is labelled with both teams, and the app works out which one it is.
- The short summary of a match in progress has been read correctly. **A scorecard has not yet been fetched while a match was being played**, so how a batter still at the crease is marked is read by rules written without having seen it. Watch the first real match, and look at Settings, Match feed.
- Settings, Match feed lists names found on only one side. Two spellings that no rule could join are in `SAME` in `server/modules/ingest.ts`.
- Their terms allow personal, non-commercial use and restrict republishing their data without written permission. Ask before a public or paid launch.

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
| [CricketData](https://cricketdata.org/pricing/) | No, scorecards | Free, or from $5.99 a month | See above |
| [Sportmonks](https://www.sportmonks.com/cricket-api/plans-pricing/) | Listed on every plan | From 29 euros a month | [Limit](https://docs.sportmonks.com/v2/cricket-api/api-rate-limit): 2,000 calls an hour per endpoint |
| [EntitySport](https://doc.entitysport.com/) | Documented | Not found publicly | Ask them |
| Roanuz | Documented, with push updates | Not found publicly | Push would be faster than polling |
| [Sportradar](https://developer.sportradar.com/cricket/reference/cricket-overview) | Not confirmed for the IPL | Sales only | Enterprise contracts |

Check two things with any vendor before paying: that their licence allows a public fantasy game, and that IPL 2027 is included.

## Add another vendor

Write one file in `server/providers/` that meets `CricketProvider` in `types.ts`:

- `fixtures()` returns the schedule.
- `snapshot(id)` returns every event known for a match. The pipeline works out what is new, changed or withdrawn.
- For a vendor that sends scorecards, `normalize` returns a whole scorecard (`type: 'card'`) in place of deliveries. For one that rations requests by the day, add `memory` and `glance`; `cricketdata.ts` does both.
- `normalize(event)` turns the vendor's fields into ours. It must throw on anything it does not understand, so a surprise is recorded and not guessed at.

Vendors that push can post to `/api/webhooks/cricket`, signed with `CRICKET_WEBHOOK_SECRET`.
