# CLAUDE.md

Project context for AI coding sessions. Read this first.

## What this is

A prediction market platform for startup outcomes, anchored on the YC company universe. v1 (data ingestion + LLM classifier + LMSR play-money markets + UI) is live. The `README.md` has the technical orientation. The full design doc is at `~/.gstack/projects/startup-prediction-market/omeedtehrani-no-branch-design-20260506-184522.md` and is the source of truth for product, market, and brand decisions.

## Locked decisions (do not re-litigate without explicit user approval)

- **v1 money model:** play money only. The Manifold path. Real money comes in v2+ contingent on demonstrated traction.
- **Wedge:** YC operating system. Bounded universe of YC companies across the full company lifecycle. NOT "every startup in the world" on day one.
- **First customer:** tech-Twitter / TBPN-obsessive retail bettor (20-35yo, $50-500 plays). NOT VCs, NOT founders, NOT institutional.
- **Brand and visual aesthetic:** Bloomberg × DraftKings × Twitter, explicitly NOT crypto-casino aesthetics. Visual references: Bloomberg Terminal, FanDuel, Stripe docs density, Twitter native. Anti-references: Polymarket purple/black/neon, Stake, Manifold meme aesthetic.
- **Launch event target:** YC W26 Demo Day (~March 2026).
- **Architecture:** append-only `raw_events` Postgres table fed by cron-driven source workers. No Kafka, no streaming infra, no Redis pubsub until scale demands it.
- **5-signal build order:** HackerNews, YC directory, News (Tavily), X handle pull, Crunchbase. All five are now implemented (workers + cron routes + CLI scripts) but only HN and YC run without paid API keys.
- **Market microstructure:** binary YES/NO LMSR with per-market `b` parameter. Multi-outcome categorical markets are deferred to v2. No order books.
- **Auth posture for v0:** username-only, HMAC-signed cookie, 1000 starting play points. Real auth (email magic link, OAuth) deferred until v1 has revenue or we add real money.

## What's done

- Next.js 15 + Drizzle + Postgres scaffold.
- Schema: `batches`, `companies`, `raw_events`, `event_classifications`, `users`, `markets`, `positions`, `trades`.
- All 5 signal workers under `src/workers/` with matching `/api/cron/<name>` routes and `scripts/poll-<name>.ts` CLI runners.
- LLM event classifier (`src/workers/classifier.ts`) using `claude-haiku-4-5-20251001`.
- Atomic trade execution in `src/lib/trade.ts` (Postgres transaction with `for("update")` row locks).
- LMSR pricing math in `src/lib/lmsr.ts` with log-sum-exp numerical stability.
- Username session auth (`src/lib/auth.ts`) with HMAC-signed cookie.
- UI pages: dashboard, markets list, market detail with live trade panel, companies list, company detail, live feed, leaderboard, my portfolio, login.
- Seed: 12 known YC companies + 6 sample markets + 3 demo users.

## What's NOT done (deliberately)

- Market resolution (no admin tool to mark markets YES/NO/INVALID and pay out positions yet).
- Auto-suggested market creation from classifier output (the data is there, no admin queue UI yet).
- Crunchbase slug backfill (companies seeded without `crunchbase_slug`).
- Charts (price-over-time, volume sparklines).
- Mobile responsiveness audit.
- OG images.
- Comments / hot-takes thread per market.
- Real-money path (CFTC / DCM filings, KYC, payments). v2+ work.
- Tests (the only test surface today is "the user runs poll:hn and the dashboard updates"; add real tests when implementing market resolution).

## Conventions

- TypeScript strict mode + `noUncheckedIndexedAccess`. Don't loosen these.
- Drizzle ORM only. Don't add a second ORM. Don't write raw SQL strings unless `sql\`\`` is the only practical option (it sometimes is for `EXISTS` subqueries and `excluded` references).
- All env vars validated at runtime via `src/lib/env.ts` (Zod). Add new vars there, not via `process.env` directly.
- Each external source (HN, YC, Tavily, X, CB) gets one worker file under `src/workers/`. Same shape: `runXPoller(): Promise<XPollSummary>`. Mirror the existing files.
- All raw events use the `(source, source_id)` unique constraint for dedup. Never delete from `raw_events`. Never mutate.
- All trades go through `src/lib/trade.ts` `executeTrade()`. Never write to `markets`, `positions`, or `trades` directly outside that function — the atomicity is the whole point.
- All cron routes verify `Authorization: Bearer ${env.CRON_SECRET}`. Don't ship a cron without auth.
- For new schema additions: add to `src/db/schema.ts`, run `bun run db:generate`, commit the generated migration in `drizzle/`, run `bun run db:migrate`.

## Skill routing

When the user's request matches an available gstack skill, ALWAYS invoke it using the Skill tool as your FIRST action. Do NOT answer directly, do NOT use other tools first. The skill has specialized workflows that produce better results than ad-hoc answers.

Key routing rules:
- Product ideas, "is this worth building", brainstorming -> office-hours
- Bugs, errors, "why is this broken", 500 errors -> investigate
- Ship, deploy, push, create PR -> ship
- QA, test the site, find bugs -> qa
- Code review, check my diff -> review
- Update docs after shipping -> document-release
- Architecture review -> plan-eng-review
- CEO scope/strategy review on a plan -> plan-ceo-review
- Visual design audit on rendered UI -> design-review

## When the user asks for "next signal" or "next worker"

All 5 signals exist. The next worker-shaped work is something like a Reddit poller, a podcast poller, or a job-board poller. Push back: signal coverage matters less than classifier quality at this point. Suggest improving the classifier prompt + eval set first.

## Anti-patterns flagged in this codebase

- Adding a 6th signal source before the classifier reaches >70% precision on a 50-event eval set.
- Drifting toward crypto-casino aesthetics (gradient buttons, glow effects, "degen" copy). The brand is Bloomberg-leaning. Anti-reference list is in the design doc.
- Building a "complete" markets schema speculatively before resolution + payout is in. The current binary YES/NO LMSR is enough; multi-outcome categorical and conditional markets are v2.
- Replacing `raw_events` Postgres-table-as-event-bus with Kafka or a streaming framework. Premature.
- Writing trades outside `executeTrade()`. The transactional locking is load-bearing.
- Skipping the cron auth check. Don't.
