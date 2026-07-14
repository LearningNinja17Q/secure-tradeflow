# Discord Research Integration — Design Plan

Status: **Pipeline implemented (Phase 0/1) + browser capture built (Phase 2, runs on your machine)**
Owner: Brett Andrews
Branch: `claude/discord-trading-info-integration-682hxs`

> **Decisions locked in:** source channel is a plain `#` text channel
> (`discord.com/channels/901217875690414091/1170395912695197776`), access is
> paying-member only, capture is **scheduled gentle polling** via your own
> logged-in Chrome, storage is a **local JSON file** Trading OS reads. See
> §2 for why this is the low-risk shape and not a sanctioned feed.

## 1. Goal

Ingest research from a paid Discord trading community (trade ideas, target
levels, institutional-zone analysis, fundamental breakdowns, educational
material) and turn it into a **structured context layer** that feeds
Secure-Tradeflow's existing human-in-the-loop approval step.

The edge is **not** raw signals. It is:

```
own signal  +  Discord context  +  human judgment  ──►  execution
```

Discord is treated as **context, not a trigger**. The bot proposes candidates;
Discord research annotates/confirms/vetoes them; a human approves and sizes.

## 2. The access constraint (read this first)

Access level: **paying member only** — no server-owner cooperation, no
`Manage Server` permission on the source server.

This rules out two things people usually reach for:

| Approach | Verdict | Why |
|---|---|---|
| Add your own bot to the paid server | ❌ Not possible | Inviting a bot needs `Manage Server` on that server. You don't have it. |
| Self-bot (automate your own user token to scrape channels) | ❌ Off the table | Violates Discord ToS. Permanent-ban risk on your paid account. Not worth it. |

### Compliant paths that actually work for a member

Listed best-first. The architecture in §4 is identical for all of them — only
the *source* of messages changes.

1. **Announcement-channel "Follow" → your own server** *(recommended if available)*
   - If the community's signal/research channels are Discord **Announcement**
     channels, any member who can view them can **Follow** them into a channel
     in a server **you own**.
   - You *do* have `Manage Server` on your own server, so you invite your bot
     there and read the mirrored messages. Fully compliant.
   - Limitation: only works for channels the community set up as Announcement
     type. Normal text channels can't be followed.

2. **Ask the owner for a webhook / bot invite / API** *(if they'll cooperate later)*
   - Many paid communities already run integrations and will add your bot or
     hand you an outbound webhook. Best automation if it materializes.

3. **Human-assisted capture** *(always available, 100% compliant, fits HITL)*
   - You (the human already in the loop) drop notable posts into an ingest
     endpoint — a quick web form, a "paste here" channel in your own server,
     or a hotkey. Zero automation risk; matches "a human uses Discord research
     to approve/reject/size."
   - Realistically this is the **fallback and the day-one path** while you sort
     out whether Follow is available.

**Recommendation:** build the pipeline (§4) once, feed it from path 3 on day
one, and switch the front-end to path 1 (Follow) if those channels support it.
Nothing downstream changes.

## 3. Discord bot setup (for whichever compliant source applies)

Same steps your plan described — they apply to *your own* server:

1. Create an application + bot in the Discord Developer Portal.
2. Enable the **Message Content** privileged intent (needed to read message
   text, not just metadata).
3. Invite the bot to **your own** server with least-privilege scopes:
   `View Channels`, `Read Message History` (add `Send Messages` only if you
   want the bot to post summaries/prompts back).
4. Bot listens to a **configurable allow-list of channel IDs** — never the
   whole server.

## 4. Architecture

```
 Source (one of §2)
   Follow-mirror channel  ──┐
   Owner webhook           ─┼──►  Discord bot (discord.js, read-only)
   Human paste / form      ──┘         │  listens to allow-listed channels
                                        ▼
                              Ingest + Normalize
                                        │  raw text kept alongside parsed fields
                                        ▼
                              Classifier / tagger
                                        │  setup · catalyst · conviction · noise · watchlist
                                        ▼
                              Notion "Research Context" DB   (@notionhq/client)
                                        │
                                        ▼
                              Human-in-the-loop layer
                                own signal ──► match Discord context
                                            ──► confirm / conflict / no-data
                                        ▼
                              TradeStation execution (existing planned path)
```

### Read-only-first, exactly as you said
- Phase 1 bot has **no** `Send Messages` scope. It can only read and forward.
- Outputs pipe into the classifier, then the rules engine, then the
  human-review queue. Nothing auto-executes.

## 5. Proposed components (files to add)

| File | Responsibility |
|---|---|
| `discord/listener.js` | discord.js client; subscribes to allow-listed channel IDs; emits raw message events. |
| `ingest/http.js` | Small Express route (Express is already a dep) for the human-paste / form path and owner webhooks. |
| `utils/parse.js` | Best-effort extractor → structured record (see §6). Keeps raw text. |
| `utils/classify.js` | Tags each item: `setup` / `catalyst` / `conviction` / `noise` / `watchlist` (+ conviction level). Rules first; LLM-assist optional later. |
| `utils/notion.js` | Writes records to the Notion "Research Context" DB. |
| `hitl/confirm.js` | `confirm(candidate)` → pulls recent matching context, returns `confirm \| conflict \| no-data` for the approval UI. |
| `.env` | `DISCORD_BOT_TOKEN`, `WATCH_CHANNEL_IDS`, `NOTION_TOKEN`, `NOTION_RESEARCH_DB_ID`, `INGEST_SHARED_SECRET`. |

Aligns with the repo's existing empty `broker/` and `utils/` scaffolding and
current deps (`express`, `@notionhq/client`, `axios`, `dotenv`).

## 6. Data model — Research Context record

```jsonc
{
  "sourceMsgUrl": "https://discord.com/channels/.../...",  // provenance
  "capturedAt":   "2026-07-14T15:04:00Z",
  "author":       "channel or poster label",
  "rawText":      "original message, verbatim",            // never discard
  "ticker":       "ES",
  "direction":    "long | short | neutral",
  "entry":        4550,
  "targets":      [4562, 4578],
  "stop":         4541,
  "zone":         "institutional demand 4548-4552",
  "catalyst":     "CPI 08:30 ET",
  "tags":         ["setup", "high-conviction trend"],
  "convictionRaw":"e.g. 'starter', 'full size', 'watching'",
  "parseConfidence": 0.0                                    // low → human reviews
}
```

Trading-room text is messy. Parsing is **best-effort**; low-confidence items
are flagged for human review rather than dropped, and `rawText` is always
retained so nothing is lost to a bad parse.

## 7. Notion "Research Context" database schema

| Property | Type | Notes |
|---|---|---|
| Name | Title | `<ticker> <direction> <date>` |
| Ticker | Text/Select | |
| Direction | Select | long / short / neutral |
| Entry / Stop | Number | |
| Targets | Text | comma-separated |
| Zone | Text | |
| Catalyst | Text | |
| Tags | Multi-select | setup, catalyst, conviction, noise, watchlist, news-risk, range-bound, high-conviction-trend |
| Conviction | Select | starter / full / watching |
| Source | URL | Discord message link |
| Raw | Text | verbatim message |
| Parse confidence | Number | |
| Reviewed | Checkbox | human triage flag |

## 8. Human-in-the-loop confirmation / veto

`hitl/confirm.js` exposes `confirm(candidate)`:

1. Query the Notion Research DB for recent context matching the candidate's
   ticker (and roughly its price zone / direction), within a freshness window.
2. Return:
   - `confirm` — Discord bias agrees with the bot's signal → surface as
     supporting evidence in the approval UI.
   - `conflict` — Discord bias opposes it → flag prominently; human decides.
   - `no-data` — nothing relevant → neutral; bot signal stands on its own.
3. **Never auto-executes.** Output is decision-support for the human approving
   and sizing the trade.

## 9. Phased roadmap

- **Phase 0 — schema & config.** Create the Notion DB; add `.env` keys;
  `utils/notion.js` write path. Verifiable with a hand-made record.
- **Phase 1 — human-assisted ingest (compliant today).** `ingest/http.js`
  paste/form route → parse → classify → Notion. Get the whole pipeline working
  end-to-end with a human front-end.
- **Phase 2 — automated source.** Add `discord/listener.js` against a
  **Follow-mirror channel in your own server** (or an owner webhook if it
  arrives). Read-only. Same downstream code.
- **Phase 3 — HITL confirm/veto.** Wire `hitl/confirm.js` into the approval
  step so bot candidates get Discord context attached.
- **Phase 4 — post-trade review.** Compare Discord target levels vs realized
  move to grade context quality over time (your "expected vs realized" idea).

## 10. On MCP vs a standalone bot

You mentioned connecting the bot to Claude via an MCP server. Both are viable;
they differ in *who consumes the messages*:

- **Standalone bot → Notion → your trade system** (this plan): the pipeline
  runs headless and persists structured context. Best for always-on ingestion
  and post-trade analytics. Recommended as the backbone.
- **Discord MCP server → Claude**: lets you *interactively* ask Claude to read
  recent messages, summarize, and tag on demand. Great as a research/triage
  cockpit layered **on top of** the persisted DB — not a replacement for it.

Both still depend on §2: an MCP Discord server reads through a bot token too, so
it needs a channel your bot can legitimately see (your own server via Follow, or
owner cooperation). The compliance constraint doesn't change.

## 11. What's built (this branch)

```
utils/parse.js        raw Discord text -> structured record (best-effort, keeps rawText)
utils/classify.js     tags: setup / catalyst / conviction / noise / watchlist (+ context)
utils/store.js        idempotent append to local JSON store (dedupe by message id)
discord/pipeline.js   source-independent core: parse -> classify -> store
discord/capture.js    scheduled, read-only, jittered browser capture via YOUR Chrome (CDP)
hitl/confirm.js       confirm / conflict / no-data lookup for a signal candidate
scripts/demo.js       end-to-end demo against fixtures — NO Discord access needed
fixtures/             sample trade-idea messages
.env.example          config (channel URL, CDP endpoint, polling, store path)
```

Try it with zero Discord access / zero credentials:

```
npm run demo
```

Run the live capture on your machine (after the Chrome setup in
`discord/capture.js`):

```
npm install          # pulls playwright
npm run capture
```

The store at `data/research-context.json` is what the rest of Trading OS reads.

### Not built / deliberately excluded
- Any unattended headless scraper or detection-evasion — that is the pattern
  that gets accounts banned (§2). Capture stays human-present and read-only.
- Notion writer (`utils/notion.js`) — you chose the local-file store for now;
  the pipeline's `store` layer can be swapped for Notion later without touching
  parse/classify.

## 12. Open questions (need answers before going live)

1. Are the community's signal/research channels **Announcement** channels
   (Follow-able), or plain text channels? This decides whether Phase 2
   automation is possible at all without owner help.
2. Do you already own a Discord server to host the bot + Follow-mirror, or
   should setup include creating one?
3. Which specific channels/content types matter (trade ideas vs zones vs
   fundamentals vs education)? Drives the allow-list and parser priorities.
4. Is the Notion workspace the same one from the existing tracking plan, and
   do you have an integration token for it?
```
