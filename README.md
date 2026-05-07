# startup-prediction-market

Prediction markets for startup outcomes, anchored on the YC company universe. Play money v0.

Bloomberg × DraftKings × Twitter, not crypto-casino.

Design doc: `~/.gstack/projects/startup-prediction-market/omeedtehrani-no-branch-design-20260506-184522.md`

## What's working

- **Next.js 15 App Router** + TypeScript strict + plain CSS (terminal-leaning palette).
- **Postgres via Drizzle ORM.** Schema: `batches`, `companies`, `raw_events`, `event_classifications`, `users`, `markets`, `positions`, `trades`.
- **All 5 signal pollers (workers + cron routes + CLI scripts):**
  - HackerNews (signal #1, $0/mo, 5-min cron)
  - YC company directory via the `yc-oss.github.io/api` mirror (signal #2, $0/mo, weekly)
  - Tavily news (signal #3, $0-50/mo, 6-hour cron, no-op without API key)
  - X/Twitter handle pull (signal #4, $200/mo, 6-hour cron, no-op without API key)
  - Crunchbase (signal #5, $99+/mo, daily, no-op without API key)
- **LLM event classifier** using Claude Haiku 4.5. Reads new `raw_events`, classifies as RESOLVES_MARKET / SUGGESTS_MARKET / IRRELEVANT, writes confidence + suggested market title (no-op without ANTHROPIC_API_KEY).
- **Markets engine.** LMSR pricing for binary YES/NO markets. Cost function, price function, max-shares-for-budget — all numerically stable (log-sum-exp).
- **Trade execution.** Atomic Postgres transaction: locks user + market rows, validates balance/position, writes trade + updates position + market state. Sells supported.
- **Username-only auth.** HMAC-signed session cookie. Pick a username, get 1000 play points. No password, no email, no KYC. Real auth in v2.
- **UI:** dashboard, markets list, market detail (with live-priced trade panel), companies list, company detail, live feed, leaderboard, my portfolio, login.
- **Seeded data:** 12 well-known YC companies + 6 sample markets so the app shows something out of the box.

## Quick start (local)

```bash
# 1. Install
bun install

# 2. Start Postgres
docker-compose up -d

# 3. Configure env
cp .env.example .env.local
# generate secrets: openssl rand -hex 32 (for both CRON_SECRET and SESSION_SECRET)
# the API keys are optional — workers no-op without them.

# 4. Generate + apply schema
bun run db:generate
bun run db:migrate

# 5. Seed
bun run db:seed

# 6. Run the HN poller manually (no API key needed)
bun run poll:hn

# 7. Optional: pull the full YC directory
bun run poll:yc

# 8. Start the app
bun run dev
# open http://localhost:3000
```

After step 6 you'll see a few hundred raw events (HN finds your top YC companies easily). After step 7 you'll have the full ~5,000 YC company universe loaded.

## Cron schedule (Vercel)

```
/api/cron/hn        */5 * * * *    every 5 minutes
/api/cron/news      0 */6 * * *    every 6 hours
/api/cron/x         0 */6 * * *    every 6 hours
/api/cron/cb        0 12 * * *     daily at noon UTC
/api/cron/yc        0 4 * * 1      weekly, Monday 4am UTC
/api/cron/classify  */15 * * * *   every 15 minutes
```

All cron routes verify `Authorization: Bearer $CRON_SECRET`. Vercel sets that header automatically.

Local cron testing:
```bash
curl -H "Authorization: Bearer $(grep CRON_SECRET .env.local | cut -d= -f2)" \
  http://localhost:3000/api/cron/hn
```

## Architecture

```
+-------------------+       +-----------------+      +------------------+
| Source workers    | ----> | raw_events      | ---> | Classifier       |
| (cron-driven)     |       | (Postgres,      |      | (Claude Haiku)   |
|                   |       |  append-only,   |      |                  |
| - hn-poller       |       |  dedup'd by     |      |  RESOLVES_MARKET |
| - yc-poller       |       |  source+id)     |      |  SUGGESTS_MARKET |
| - news-poller     |       |                 |      |  IRRELEVANT      |
| - x-poller        |       |                 |      |        |         |
| - cb-poller       |       |                 |      |        v         |
+-------------------+       +-----------------+      +------------------+
                                                              |
+-------------------+       +-----------------+      +------------------+
| Trade engine      | <---- | markets         | <--- | event_classifs   |
| (LMSR, atomic     |       | (LMSR state:    |      | (event_id,       |
|  Postgres txn)    |       |  qY, qN, b)     |      |  verdict, conf)  |
+-------------------+       +-----------------+      +------------------+
```

Single Postgres database. No Kafka. No Redis. No streaming infra. The `raw_events` table IS the event bus. Workers poll on cadences from 5 minutes (HN) to weekly (YC). The classifier is just another worker that reads new events and writes classifications.

## Build order — current state

| # | Signal       | Cost/mo | Status |
|---|--------------|---------|--------|
| 1 | HackerNews   | $0      | DONE |
| 2 | YC directory | $0      | DONE |
| 3 | News (Tavily)| $0-50   | DONE (needs API key) |
| 4 | X handle pull| $200    | DONE (needs API key) |
| 5 | Crunchbase   | $99+    | DONE (needs API key + crunchbase_slug per company) |
| 6 | LLM classifier | varies | DONE (needs ANTHROPIC_API_KEY) |
| 7 | Markets engine | $0    | DONE (LMSR, binary YES/NO) |
| 8 | Trade UI       | $0    | DONE |
| 9 | Auth (v0 username) | $0 | DONE |

## What to build next

1. **Market resolution.** Right now markets stay open forever. Add an admin tool to mark markets resolved YES/NO/INVALID, payout positions (1p per winning share, 0 for losing), refund LPs, lock the market.
2. **Auto-suggest markets from classifier.** When the classifier returns SUGGESTS_MARKET with confidence > 0.7, surface it to admins (you) for one-click market creation using the suggested_market_title.
3. **Eval set for the classifier.** Hand-label 50 events. Run the classifier nightly against the eval set. Track precision/recall over time. The classifier matters more than signal coverage.
4. **Crunchbase slug backfill.** A small script that, for each YC company missing a `crunchbase_slug`, hits Crunchbase autocomplete and stores the best match.
5. **Mobile responsiveness.** The current UI is desktop-first. Tech-Twitter is mobile-first. Test all pages at iPhone 13 width.
6. **Charts.** Price-over-time line chart on the market detail page. Volume sparklines on the markets list. Library: `recharts` or roll your own SVG.
7. **OG images.** Per-market `og-image.png` rendering for Twitter/X share cards. This drives growth.
8. **Comments / hot takes.** Twitter-shaped comment thread per market. Markets attract opinions; opinions create content; content drives users.

## Project layout

```
src/
  app/
    api/
      auth/login/route.ts            POST { username }
      auth/logout/route.ts           POST
      cron/hn/route.ts               GET (Bearer auth) → runs HN poller
      cron/yc/route.ts               GET → runs YC poller
      cron/news/route.ts             GET → runs news poller
      cron/x/route.ts                GET → runs X poller
      cron/cb/route.ts               GET → runs CB poller
      cron/classify/route.ts         GET → runs classifier
      markets/[id]/trade/route.ts    POST { side, shares }
    companies/page.tsx               company directory
    companies/[id]/page.tsx          company detail (markets + raw event feed)
    feed/page.tsx                    chronological signal feed
    leaderboard/page.tsx             top traders
    login/page.tsx                   username login
    markets/page.tsx                 markets list
    markets/[id]/page.tsx            market detail + LMSR trade panel
    me/page.tsx                      portfolio + trade history
    page.tsx                         dashboard
    layout.tsx + globals.css
  db/
    schema.ts                        all tables
    client.ts                        postgres-js + drizzle wiring
    seed.ts                          companies + sample users + sample markets
  lib/
    env.ts                           Zod-validated runtime env
    auth.ts                          HMAC-signed session cookies
    lmsr.ts                          binary LMSR cost / price / quote
    trade.ts                         atomic trade execution
    format.ts                        helpers
  workers/
    hn-poller.ts                     signal #1
    yc-poller.ts                     signal #2
    news-poller.ts                   signal #3
    x-poller.ts                      signal #4
    cb-poller.ts                     signal #5
    classifier.ts                    Claude-driven event classification
scripts/
  poll-hn.ts, poll-yc.ts, poll-news.ts, poll-x.ts, poll-cb.ts
  classify.ts
data/
  seed-companies.json                12 known YC companies
  seed-markets.json                  6 sample markets + 3 demo users
docker-compose.yml                   local Postgres
drizzle.config.ts                    migration config
vercel.json                          all 6 cron declarations
```

## Decisions locked in the design doc

- v1 ships play-money only (Manifold path, not Polymarket / Kalshi path).
- Aesthetic: Bloomberg × DraftKings × Twitter, not crypto-casino. Visual references in the design doc.
- Wedge: YC operating system, ~5,000 companies. Not "every startup ever."
- Launch event target: YC W26 Demo Day, ~March 2026.
