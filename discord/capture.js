// discord/capture.js
// Scheduled, gentle, READ-ONLY capture of a Discord channel via YOUR OWN
// logged-in Chrome. It attaches to a Chrome you launched with remote debugging
// (it does NOT store your Discord credentials or drive a headless bot session),
// reads the currently-visible messages in the target channel, and feeds them
// through the pipeline into the local JSON store.
//
// COMPLIANCE / RISK NOTE (read docs/discord-integration.md §2):
//   Automating a logged-in user account is against Discord's ToS regardless of
//   whether it is a token script or a browser. This tool is deliberately built
//   in the LOW-RISK shape — human-present, gentle jittered pacing, read-only,
//   no evasion — but the account risk is nonzero and lands on YOUR account.
//   A sanctioned webhook/API from the server owner removes this risk entirely
//   and should be preferred if available.
//
// SETUP (on your machine, once):
//   1. Fully quit Chrome.
//   2. Launch it with remote debugging + a normal profile you log into Discord on:
//        Mac:   /Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
//                 --remote-debugging-port=9222 --user-data-dir="$HOME/.chrome-tradeflow"
//        Win:   chrome.exe --remote-debugging-port=9222 --user-data-dir="%USERPROFILE%\.chrome-tradeflow"
//   3. In that Chrome, log into Discord and open the target channel once.
//   4. Configure .env (see .env.example), then: node discord/capture.js
//
// Stop any time with Ctrl-C.

import { chromium } from 'playwright';
import { ingest } from './pipeline.js';

const CDP_ENDPOINT = process.env.CHROME_CDP_ENDPOINT || 'http://localhost:9222';
const CHANNEL_URL = process.env.DISCORD_CHANNEL_URL
  || 'https://discord.com/channels/901217875690414091/1170395912695197776';
const GUILD_ID = process.env.DISCORD_GUILD_ID || CHANNEL_URL.split('/')[4] || '';
const CHANNEL_ID = process.env.DISCORD_CHANNEL_ID || CHANNEL_URL.split('/')[5] || '';

// Gentle pacing. Real interval is BASE +/- JITTER so requests aren't metronomic.
const POLL_BASE_MS = Number(process.env.POLL_INTERVAL_MS || 180_000); // 3 min
const POLL_JITTER_MS = Number(process.env.POLL_JITTER_MS || 60_000);  // +/- 1 min

// Deterministic-enough jitter without Math.random (varies by tick count).
function nextDelay(tick) {
  const phase = ((tick * 2654435761) % 1000) / 1000; // 0..1
  return Math.round(POLL_BASE_MS + (phase * 2 - 1) * POLL_JITTER_MS);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Scrape the visible message list. Discord's CSS class names are hashed, so we
// anchor on stable id prefixes: li#chat-messages-<chan>-<msg> and
// #message-content-<msg>. Authors repeat within grouped runs, so we carry the
// last seen author forward.
async function scrapeVisible(page) {
  return page.evaluate(() => {
    const out = [];
    let lastAuthor = null;
    const nodes = document.querySelectorAll('li[id^="chat-messages-"]');
    for (const li of nodes) {
      const idParts = li.id.split('-');
      const msgId = idParts[idParts.length - 1];
      const header = li.querySelector('[id^="message-username-"] [class*="username"]');
      if (header && header.textContent) lastAuthor = header.textContent.trim();
      const content = li.querySelector('[id^="message-content-"]');
      const text = content ? content.textContent.trim() : '';
      if (text) out.push({ id: msgId, author: lastAuthor, text });
    }
    return out;
  });
}

async function findOrOpenChannel(browser) {
  for (const context of browser.contexts()) {
    for (const page of context.pages()) {
      if (page.url().includes(`/channels/${GUILD_ID}/${CHANNEL_ID}`)) return page;
    }
  }
  // Reuse an existing Discord tab if present; otherwise use the first tab.
  const context = browser.contexts()[0];
  const page = context.pages().find((p) => p.url().includes('discord.com'))
    || context.pages()[0]
    || await context.newPage();
  await page.goto(CHANNEL_URL, { waitUntil: 'domcontentloaded' });
  return page;
}

async function main() {
  console.log(`[capture] attaching to Chrome at ${CDP_ENDPOINT}`);
  const browser = await chromium.connectOverCDP(CDP_ENDPOINT);
  const page = await findOrOpenChannel(browser);
  console.log(`[capture] watching ${CHANNEL_URL}`);
  console.log('[capture] read-only, gentle polling. Ctrl-C to stop.\n');

  let tick = 0;
  let running = true;
  process.on('SIGINT', () => { running = false; });

  while (running) {
    try {
      const raw = await scrapeVisible(page);
      const messages = raw.map((m) => ({
        ...m,
        url: `https://discord.com/channels/${GUILD_ID}/${CHANNEL_ID}/${m.id}`,
        capturedAt: new Date().toISOString(),
      }));
      const { result } = ingest(messages);
      const stamp = new Date().toISOString().slice(11, 19);
      console.log(`[capture ${stamp}] visible=${messages.length} `
        + `new=${result.added} total=${result.total}`);
    } catch (err) {
      console.error(`[capture] poll error: ${err.message}`);
    }
    const delay = nextDelay(tick++);
    await sleep(delay);
  }

  console.log('\n[capture] stopped (browser left open; nothing was sent).');
  await browser.close().catch(() => {});
}

main().catch((err) => {
  console.error('[capture] fatal:', err.message);
  console.error('Is Chrome running with --remote-debugging-port and logged into Discord?');
  process.exit(1);
});
