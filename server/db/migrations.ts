export const MIGRATIONS = [`
CREATE TABLE users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, username TEXT UNIQUE COLLATE NOCASE, password TEXT, google_sub TEXT UNIQUE,
  avatar TEXT NOT NULL DEFAULT '{}', onboarded INTEGER NOT NULL DEFAULT 0, prefs TEXT NOT NULL DEFAULT '{}', is_admin INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, agent TEXT, created_at INTEGER NOT NULL, seen_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE resets (token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL, used_at INTEGER);
CREATE TABLE outbox (id INTEGER PRIMARY KEY, to_addr TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE app_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE seasons (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('real','practice')), provider TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'upcoming', clock INTEGER, sim TEXT, seed INTEGER);
CREATE TABLE matches (id TEXT PRIMARY KEY, season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE, external_id TEXT, number INTEGER NOT NULL, stage TEXT NOT NULL, home TEXT NOT NULL, away TEXT NOT NULL, venue TEXT,
  start_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'upcoming', toss TEXT, lineups TEXT, target INTEGER, result TEXT, winner TEXT, note TEXT, card TEXT, updated_at INTEGER NOT NULL, UNIQUE (season_id, external_id));
CREATE INDEX matches_season ON matches(season_id, start_at);
CREATE TABLE raw_events (id INTEGER PRIMARY KEY, provider TEXT NOT NULL, match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE, event_key TEXT NOT NULL, hash TEXT NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL,
  received_at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'received', error TEXT, UNIQUE (provider, match_id, event_key, hash));
CREATE TABLE deliveries (match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE, key TEXT NOT NULL, innings INTEGER NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (match_id, key));
CREATE TABLE player_stats (match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE, player_id TEXT NOT NULL, team TEXT NOT NULL, line TEXT NOT NULL, PRIMARY KEY (match_id, player_id));
CREATE INDEX player_stats_player ON player_stats(player_id);
CREATE TABLE applied_events (match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE, key TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (match_id, key));
CREATE TABLE corrections (id INTEGER PRIMARY KEY, match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE, key TEXT NOT NULL, before TEXT, after TEXT, at INTEGER NOT NULL);
CREATE TABLE player_ids (provider TEXT NOT NULL, external_id TEXT NOT NULL, player_id TEXT NOT NULL, PRIMARY KEY (provider, external_id));

CREATE TABLE leagues (id TEXT PRIMARY KEY, name TEXT NOT NULL, crest TEXT NOT NULL, commissioner TEXT NOT NULL REFERENCES users(id), privacy TEXT NOT NULL, code TEXT NOT NULL UNIQUE, season_id TEXT NOT NULL REFERENCES seasons(id),
  status TEXT NOT NULL DEFAULT 'forming', settings TEXT NOT NULL, champion TEXT, created_at INTEGER NOT NULL);
CREATE INDEX leagues_season ON leagues(season_id);
CREATE TABLE teams (id TEXT PRIMARY KEY, league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE, user_id TEXT REFERENCES users(id), name TEXT NOT NULL, crest TEXT NOT NULL, budget INTEGER NOT NULL, faab INTEGER NOT NULL DEFAULT 0,
  waiver_rank INTEGER NOT NULL DEFAULT 0, seat INTEGER NOT NULL, created_at INTEGER NOT NULL, UNIQUE (league_id, user_id));
CREATE TABLE rosters (league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE, player_id TEXT NOT NULL, team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, via TEXT NOT NULL, price INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY (league_id, player_id));
CREATE INDEX rosters_team ON rosters(team_id);

CREATE TABLE auctions (league_id TEXT PRIMARY KEY REFERENCES leagues(id) ON DELETE CASCADE, scheduled_at INTEGER, state TEXT NOT NULL, started_at INTEGER, ended_at INTEGER);
CREATE TABLE lots (id TEXT PRIMARY KEY, league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE, seq INTEGER NOT NULL, round INTEGER NOT NULL, player_id TEXT NOT NULL, nominated_by TEXT, status TEXT NOT NULL, team_id TEXT, price INTEGER, value INTEGER NOT NULL, opened_at INTEGER NOT NULL, closed_at INTEGER);
CREATE INDEX lots_league ON lots(league_id, seq);
CREATE TABLE bids (id INTEGER PRIMARY KEY, lot_id TEXT NOT NULL REFERENCES lots(id) ON DELETE CASCADE, team_id TEXT NOT NULL, amount INTEGER NOT NULL, auto INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
CREATE UNIQUE INDEX bids_once ON bids(lot_id, amount);
CREATE TABLE autobids (team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, player_id TEXT NOT NULL, max INTEGER, starred INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY (team_id, player_id));
CREATE TABLE autobid_prefs (team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE, data TEXT NOT NULL);

CREATE TABLE periods (id TEXT PRIMARY KEY, league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE, idx INTEGER NOT NULL, name TEXT NOT NULL, stage TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'upcoming', UNIQUE (league_id, idx));
CREATE TABLE period_matches (period_id TEXT NOT NULL REFERENCES periods(id) ON DELETE CASCADE, match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE, PRIMARY KEY (period_id, match_id));
CREATE INDEX period_matches_match ON period_matches(match_id);
CREATE TABLE lineups (team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, period_id TEXT NOT NULL REFERENCES periods(id) ON DELETE CASCADE, data TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (team_id, period_id));
CREATE TABLE period_scores (team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, period_id TEXT NOT NULL REFERENCES periods(id) ON DELETE CASCADE, points REAL NOT NULL, projected REAL NOT NULL, PRIMARY KEY (team_id, period_id));
CREATE TABLE matchups (id TEXT PRIMARY KEY, league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE, period_id TEXT NOT NULL REFERENCES periods(id) ON DELETE CASCADE, home TEXT, away TEXT, stage TEXT NOT NULL, slot INTEGER NOT NULL DEFAULT 0, winner TEXT, final INTEGER NOT NULL DEFAULT 0);
CREATE INDEX matchups_period ON matchups(period_id);

CREATE TABLE trades (id TEXT PRIMARY KEY, league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE, from_team TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, to_team TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, give TEXT NOT NULL, get TEXT NOT NULL, note TEXT,
  status TEXT NOT NULL, votes TEXT NOT NULL DEFAULT '{}', reason TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, decided_at INTEGER);
CREATE TABLE claims (id TEXT PRIMARY KEY, league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE, team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, add_id TEXT NOT NULL, drop_id TEXT, bid INTEGER NOT NULL DEFAULT 0, rank INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, reason TEXT, created_at INTEGER NOT NULL, decided_at INTEGER);
CREATE TABLE waiver_wire (league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE, player_id TEXT NOT NULL, until INTEGER NOT NULL, PRIMARY KEY (league_id, player_id));
CREATE TABLE activity (id INTEGER PRIMARY KEY, league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE, type TEXT NOT NULL, team_id TEXT, data TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX activity_league ON activity(league_id, id);
CREATE TABLE chat (id INTEGER PRIMARY KEY, league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, text TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE notifications (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, league_id TEXT REFERENCES leagues(id) ON DELETE CASCADE, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, link TEXT, read_at INTEGER, at INTEGER NOT NULL);
CREATE INDEX notifications_user ON notifications(user_id, id);
`,
// Practice matches count the balls played so far on every ball; without this the count read every event of every match.
`CREATE INDEX raw_events_match ON raw_events(match_id, type, event_key);`,
// Auction money moved to rupees (amounts in lakhs). Leagues made before that keep the credits they were played in.
`UPDATE leagues SET settings = json_set(settings, '$.currency', 'credits') WHERE json_extract(settings, '$.currency') IS NULL;`,
// For feeds that publish scorecards instead of every ball: the scorecard in force, and a newer team score if there is one.
`CREATE TABLE sheets (match_id TEXT PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE, data TEXT, at INTEGER, score TEXT, score_at INTEGER);`];
