// INTERNAL · Life OS — Daily Operating Brief (Apps Script)
//
// Authority: INTERNAL · Daily Brief & Operator Cockpit Redesign Spec v1
//   Notion page ID: 38efe043-df0e-81c3-8e62-ca2eadd398f3
//   (supersedes the 2026-05-13 Spec Master for section layout).
// Deploy target: Google Apps Script under business Workspace account.
// Trigger: time-driven, 6am daily (Eastern). Preserve existing trigger.
// Recipient: brett@andrews.net (read from RECIPIENT_EMAIL script property).
// Runtime: V8 (uses const/let, arrow functions, template literals).
//
// Collapsed structure (2026-06-29) — cross-cutting lists folded into the OS view:
//   0. 📊 System Overall %      — top-line, Life OS "Overall % (rollup)"
//   1. ⚠️ NEEDS YOUR DECISION   — Handoffs Pending + Escalation Level = CIC
//                                 (+ 2026-07-12 safety-net: projects whose Next
//                                  Action names a CIC decision but have no row)
//   1b 📅 APPOINTMENTS          — Google Calendar: Today + Upcoming (next 7 days)
//   2. 🎯 BUILD FOCUS           — OSes with build work left, by Build Priority
//                                 (blueprint/master excluded); #1 = today's one thing
//   3. 🔥 PRIORITIES            — tasks WITH a Precedence, tiered, ready-above-blocked
//   4. 📅 DATED WATCH — DEADLINES — Watch-List items WITH a Target Date (overdue ⚠️;
//                                 >30d overdue demoted to a 🕸 STALE bucket)
//   5. 📦 STANDALONES           — Brief Section = "Standalone block" (tasks, top 3)
//   6. 🧱 OPERATING LAYERS      — per OS: Build % + top-3 non-priority tasks +
//                                 top-3 undated watch (by Priority), "+N more"
//   7. 💵 DUE THIS WEEK         — overdue (bills+dated tasks) pinned ⚠️, then [today,+7]
//   8. 📊 PROGRESS              — Task Completion %, overall + per-OS
//   footer — untagged tallies (no-Project tasks / no-Owner watch) + links
//
// DROPPED in the collapse: standalone ⚠️ Overdue (→ pinned in Due This Week),
// 🔭 Watch List — Upcoming (→ folded under OS), 💰 Time-Critical Money (→ the
// dated-watch pin), ⏰ External Clocks (→ never free-standing). Per-OS cap = 3.
//
// Write-back loop (act / mark-off / complete) is D2's lane and is NOT in this
// file — single-writer doctrine preserved (CIC acts, Cowork writes). In email
// each actionable row carries a paste-ready relay line.
//
// Required script properties:
//   NOTION_TOKEN
//   TASK_QUEUE_DB_ID    = 9b37730b881c4660a6c9825bc52b9d12
//   PROJECTS_DB_ID      = 981f8a534caf490c9715281a873e726e
//   LIFE_OS_ROOT_ID     = 79707db5214b45059bde4c755f862281
//   WATCH_LIST_DB_ID    = 8f8831cdded04ccca71d6c7caf978e43
//   RECIPIENT_EMAIL     = brett@andrews.net
//   CC_EMAIL            = brett@apepowerco.com
//     (same-Workspace co-recipient — required to bypass Gmail's internal
//      anti-spoofing heuristic that bounces no-cc sends from one alias
//      domain to another within the same Workspace.)

const NOTION_API_VERSION = '2022-06-28';
const NOTION_BASE_URL = 'https://api.notion.com/v1';
const TIMEZONE = 'America/New_York';

// Bills DB (💵 Due This Week + ⚠️ Overdue). Hardcoded as a const so the 6am run
// picks it up without a setupScriptProperties() re-run. Notion's relative "one
// week from now" view filter returns 0 over the API — the sections compute the
// absolute window in-script instead (see fetchBillsDueThisWeek_).
const BILLS_DB_ID = 'f5f988e110c84ff980d4763e9cc0650b';

// Handoffs DB — drives ⚠️ NEEDS YOUR DECISION (Pending + Escalation Level CIC).
// Dashless UUID, verified against the 2026-06-29 schema fetch.
const HANDOFFS_DB_ID     = 'fa4d75e59b994452a5272cc960de1a85';
// Decision Log DB — footer link target.
const DECISION_LOG_DB_ID = 'f82b11e46426454e898f57ca2107288f';

// v2 layout consts (2026-06-29) — see spec 38efe043df0e81c38e62ca2eadd398f3.
// Home Warranty OS archive target (spec §2.3 / D3). The Projects row carries no
// Target Operational Date, so the days-left ticker reads this const. The OS
// archives at mission-complete UNLESS a lawsuit is filed — the lawsuit-exception
// handling is pending D3. Update this date when D3 confirms.
const HOME_WARRANTY_ARCHIVE_DATE = '2026-12-09';

// Top-line Overall % fallback (appendix item 3) — used only if Life OS's
// "Overall % (rollup)" can't be read (e.g. a nested rollup the API won't
// resolve). The live rollup currently reads, so this is a safety net.
const OVERALL_PCT_FALLBACK = 36;

// Sadies monthly "pull actuals" reminder kill-switch (appendix). Flip to false
// at Plaid go-live, once the Sadies 4397 autodraft amounts read directly and the
// manual pull ask is obsolete. The named bills are sourced live from the Bills
// DB (Owner = Sadies AND Bill Acquisition = Manual Pull), not hardcoded.
const SADIES_PULL_ACTIVE = true;

// §2.3 STANDALONE membership is driven by the Projects "Brief Section" select
// (see sendDailyBrief), NOT by name. These name matchers are used ONLY to pick
// the special rendering for a standalone row once it's already in the block:
// Home Warranty → days-left ticker; APE → "operates outside the system" label.
// Any other "Standalone block" row renders as a generic standalone.
const HOME_WARRANTY_NAME_RE = /home warranty/i;
const APE_NAME_RE = /anchor point|(^|\s)ape\b/i;
// The Operating-Layer OS block that "Content channel" rows nest under.
const CONTENT_OS_NAME_RE = /content os/i;

// 📅 DATED WATCH aging (2026-07-12). A Watch item this-many days past its Target
// Date is treated as abandoned, not a live deadline: it drops out of the top
// (⚠️) list into a de-emphasized 🕸 STALE bucket so ancient dates stop drowning
// real near-term deadlines. Reschedule or close a STALE item to clear it.
const STALE_WATCH_DAYS = 30;

// 🔎 Decision safety-net (2026-07-12). Handoffs (Pending + Escalation=CIC) stay
// the SINGLE authoritative decision queue. This regex is used only for a NAG:
// projects whose Next Action names a CIC decision but have no matching Handoff
// row get flagged so a decision can never silently hide. Discipline is still
// "every CIC decision = a Handoff row"; the nag enforces it.
const CIC_DECISION_RE = /\bCIC\b[^.]*\b(decision|authoriz|approv|sign[- ]?off|flip)/i;

// 🔎 Decision-safety-net EXCLUSION (2026-07-13, per XO finding). A recorded
// decision is by definition NOT un-tracked — so if a Next Action cites a
// Decision Log entry, it's already been made and logged; nagging to "open a
// Handoff" would re-encode a closed decision as a fresh Pending row (the exact
// stale/duplicate the queue-hygiene work removes). Suppress those: a field that
// names "Decision Log" / "DL <id>" or embeds a 32-hex Notion page id is treated
// as logged and excluded from the nag. (CIC_DECISION_RE still gates entry; this
// only carves recorded decisions back out.)
const DECISION_LOGGED_RE = /decision log|\bDL\b|\b[0-9a-f]{32}\b|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

// =====================================================================
// One-time setup — installs non-secret script properties. Idempotent.
// SECRETS (NOTION_TOKEN) are intentionally NOT installed here — set manually
// via Project Settings → Script Properties (Sensitivity Tier 2 doctrine).
// =====================================================================
function setupScriptProperties() {
  const REQUIRED_PROPERTIES = {
    NOTION_TOKEN:     null, // SECRET — set manually via Project Settings.
    TASK_QUEUE_DB_ID: '9b37730b881c4660a6c9825bc52b9d12',
    PROJECTS_DB_ID:   '981f8a534caf490c9715281a873e726e',
    LIFE_OS_ROOT_ID:  '79707db5214b45059bde4c755f862281',
    WATCH_LIST_DB_ID: '8f8831cdded04ccca71d6c7caf978e43',
    RECIPIENT_EMAIL:  'brett@andrews.net',
    CC_EMAIL:         'brett@apepowerco.com',
  };

  const props = PropertiesService.getScriptProperties();
  const existing = props.getProperties();
  const added = [];
  const skipped = [];
  const stillMissing = [];

  Object.keys(REQUIRED_PROPERTIES).forEach((key) => {
    if (existing[key]) {
      skipped.push(key);
      return;
    }
    const defaultValue = REQUIRED_PROPERTIES[key];
    if (defaultValue === null) {
      stillMissing.push(key);
      return;
    }
    props.setProperty(key, defaultValue);
    added.push(key);
  });

  Logger.log('setupScriptProperties() complete.');
  Logger.log(`Installed: ${added.length ? added.join(', ') : '(none)'}`);
  Logger.log(`Already present (skipped): ${skipped.length ? skipped.join(', ') : '(none)'}`);
  if (stillMissing.length > 0) {
    Logger.log('⚠️ Still missing — must be set manually via Project Settings → Script Properties:');
    stillMissing.forEach((k) => Logger.log(`  • ${k}`));
  }
}

// =====================================================================
// Entry point — bind the time-driven trigger to this function.
// =====================================================================
function sendDailyBrief() {
  const props = PropertiesService.getScriptProperties();
  const config = {
    NOTION_TOKEN:     props.getProperty('NOTION_TOKEN'),
    TASK_QUEUE_DB_ID: props.getProperty('TASK_QUEUE_DB_ID'),
    PROJECTS_DB_ID:   props.getProperty('PROJECTS_DB_ID'),
    LIFE_OS_ROOT_ID:  props.getProperty('LIFE_OS_ROOT_ID'),
    WATCH_LIST_DB_ID: props.getProperty('WATCH_LIST_DB_ID'),
    RECIPIENT_EMAIL:  props.getProperty('RECIPIENT_EMAIL'),
    CC_EMAIL:         props.getProperty('CC_EMAIL'),
  };
  Object.keys(config).forEach((k) => {
    if (!config[k]) {
      throw new Error(
        `Missing script property: ${k}. ` +
        `Run setupScriptProperties() once, or set the property manually via ` +
        `Project Settings → Script Properties.`
      );
    }
  });

  // --- Data fetch ---
  const projects       = fetchAllProjects_(config);
  const projectsById   = indexById_(projects);
  const activeTasks    = fetchActiveTasks_(config);
  const needsDecision  = fetchNeedsDecisionHandoffs_(config);
  const billsDue       = fetchBillsDueThisWeek_(config);   // upper-bound only (≤today+7)
  const tasksDue       = fetchTasksDueThisWeek_(config);   // upper-bound only (≤today+7)
  const watchItems     = fetchWatchListActiveItems_(config); // Watching/Active, all dates
  const sadiesBillNames = sadiesBaseNames_(fetchSadiesManualPullBills_(config));

  // --- Decision safety-net (2026-07-12) ---
  // Handoffs (Pending + Escalation=CIC) are the authoritative queue. This nag
  // catches decisions that never got a Handoff row: a project whose Next Action
  // names a CIC decision AND that no Pending/CIC Handoff already references.
  const handoffProjIds = {};
  needsDecision.forEach((h) => {
    (h.toProjectIds || []).concat(h.fromProjectIds || []).forEach((id) => { handoffProjIds[id] = true; });
  });
  const untrackedDecisions = projects
    .filter((p) => p.nextAction && CIC_DECISION_RE.test(p.nextAction) && !handoffProjIds[p.id]
      && !DECISION_LOGGED_RE.test(p.nextAction))  // recorded decision → not un-tracked (XO 2026-07-13)
    .map((p) => ({ name: p.name, tag: p.name, note: p.nextAction, url: p.url }));

  // --- Project classification (Projects "Brief Section") ---
  //   "Standalone block" → 📦 STANDALONES (self-contained, own tasks)
  //   "Operating layer" OR blank → 🧱 OPERATING LAYERS (blank = default layer)
  //   "Overall (master)" → top-line Overall %; also gets an OS block for its tasks
  //   "Excluded" → omitted from every OS section
  // GUARD: blank counts as a layer ONLY if the row has an Architectural Type, so
  // the non-OS YouTube-channel rows (blank + no type) stay out.
  const standaloneProjects = projects.filter((p) => p.briefSection === 'Standalone block');
  const masterProject = projects.filter((p) => p.briefSection === 'Overall (master)')[0] || null;
  const channelProjects = projects.filter((p) => p.briefSection === 'Content channel');
  const layerProjects = projects.filter((p) =>
    p.briefSection === 'Operating layer' || (!p.briefSection && p.architecturalType));
  const excluded = projects.filter((p) =>
    p.briefSection === 'Excluded' || (!p.briefSection && !p.architecturalType));
  if (excluded.length) {
    Logger.log('Excluded from OS sections: ' + excluded.map((p) => p.name).join(', '));
  }

  const standaloneIds = {};
  standaloneProjects.forEach((p) => { standaloneIds[p.id] = true; });
  const excludedIds = {};
  excluded.forEach((p) => { excludedIds[p.id] = true; });
  // "Content channel" rows nest UNDER the 🎬 Content OS block (not their own OS
  // blocks, not excluded). Their tasks/watch route to the channel, not the OS fold.
  const channelIds = {};
  channelProjects.forEach((p) => { channelIds[p.id] = true; });

  // Per-OS fold blocks (collapse 2026-06-29) render for operating layers PLUS the
  // master row (so 🏠 Life OS's own tasks/watch still surface under its block).
  const osBlockProjects = layerProjects.concat(masterProject ? [masterProject] : []);
  const osBlockIds = {};
  osBlockProjects.forEach((p) => { osBlockIds[p.id] = true; });

  // --- Task classification ---
  // Standalone-owned tasks render self-contained (📦 STANDALONES); Channel-owned
  // tasks nest under 🎬 Content OS; Excluded-owned drop. The rest split by
  // Precedence: with → 🔥 PRIORITIES (cross-cutting, uncapped); without → folded
  // under their OS block (top 3 by ready/sequence). Non-priority tasks with no
  // rendered OS (orphan/no-project) are counted in the footer.
  const layerTasks = activeTasks.filter((t) => {
    const pid = firstId_(t.projectIds);
    return !standaloneIds[pid] && !excludedIds[pid] && !channelIds[pid];
  });
  const prioritized   = layerTasks.filter((t) => !!t.precedence);
  const unprioritized = layerTasks.filter((t) => !t.precedence);
  const tasksByOS = {};
  let orphanTaskCount = 0;
  unprioritized.forEach((t) => {
    const pid = firstId_(t.projectIds);
    if (pid && osBlockIds[pid]) { (tasksByOS[pid] = tasksByOS[pid] || []).push(t); }
    else { orphanTaskCount += 1; }
  });
  // Channel tasks: ALL active tasks owned by a Content channel (priority + not),
  // grouped by channel id — they nest under the channel sub-item, by Precedence.
  const channelTasksById = {};
  activeTasks.forEach((t) => {
    const pid = firstId_(t.projectIds);
    if (channelIds[pid]) { (channelTasksById[pid] = channelTasksById[pid] || []).push(t); }
  });

  // --- Watch-list classification (collapse 2026-06-29) ---
  // DEDUP RULE: a watch item appears in ONE lane. Dated items (Target Date set)
  // are date-driven → the 📅 DATED WATCH pin only. Undated items fold under their
  // owning OS (or Content channel) block only — never both. Undated items whose
  // Owner doesn't resolve to a rendered OS/channel are counted in the footer.
  // NOTE: "external-dependency-gated" isn't a queryable field, so has-a-Target-
  // Date is the proxy for date-driven; add a flag/field to refine if needed.
  // Daily-render filter (2026-07-13): keep only Watch rows that are time-relevant
  // (Target Date ≤ today+14d, overdue included) OR changed in the last 24h. The
  // rest stay in the live Watch List DB/view but are not pushed into the brief —
  // stops known waiting-state items (external clock, nothing new) from reappearing
  // every morning. Portfolio-wide: BOTH the 📅 DATED WATCH pin and the per-OS
  // undated Watch folds inherit it, since both draw from this filtered set.
  const nowForWatch = new Date();
  const renderableWatch = watchItems.filter((w) => isWatchRenderEligible_(w, nowForWatch));
  const datedWatch   = renderableWatch.filter((w) => !!w.targetDate);
  const undatedWatch = renderableWatch.filter((w) => !w.targetDate);
  const watchByOwner = {};
  let untaggedWatchCount = 0;
  undatedWatch.forEach((w) => {
    const oid = firstId_(w.ownerIds);
    if (oid && (osBlockIds[oid] || channelIds[oid])) {
      (watchByOwner[oid] = watchByOwner[oid] || []).push(w);
    } else { untaggedWatchCount += 1; }
  });

  const now = new Date();
  const sections = [buildHeader_(now)];
  const overallLine = buildOverallLine_(masterProject);
  if (overallLine) sections.push(overallLine);

  sections.push(
    '',
    buildNeedsDecisionSection_(needsDecision, projectsById, untrackedDecisions),
    '',
    buildAppointmentsSection_(),
    '',
    buildBuildFocusSection_(projects),
    '',
    buildPrioritiesSection_(prioritized, projectsById),
    '',
    buildDatedWatchSection_(datedWatch, projectsById),
    '',
    buildStandalonesSection_(standaloneProjects, activeTasks, projectsById),
    '',
    buildOperatingLayersSection_(osBlockProjects, tasksByOS, watchByOwner, channelProjects, channelTasksById, projectsById),
    '',
    buildDueThisWeekSection_(billsDue, tasksDue, projectsById, sadiesBillNames),
    '',
    buildProgressSection_(layerProjects.concat(standaloneProjects).concat(masterProject ? [masterProject] : [])),
    '',
    buildFooter_(orphanTaskCount, untaggedWatchCount)
  );

  const body = sections.join('\n');
  const subject = `Life OS Daily Brief — ${Utilities.formatDate(now, TIMEZONE, 'EEE, MMM dd yyyy')}`;

  // Send as HTML with explicit UTF-8 + numeric entities (emoji survive transit),
  // URLs linkified (Gmail rejects HTML with many bare URLs as phishing). The
  // plain-text `body` stays as the multipart/alternative fallback.
  GmailApp.sendEmail(config.RECIPIENT_EMAIL, subject, body, {
    name: 'Life OS Daily Brief',
    cc: config.CC_EMAIL,
    htmlBody: buildHtmlBody_(body),
  });
}

// =====================================================================
// Notion API helpers
// =====================================================================
function notionRequest_(token, method, path, body) {
  const opts = {
    method: method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Notion-Version': NOTION_API_VERSION,
      'Content-Type': 'application/json',
    },
    muteHttpExceptions: true,
    contentType: 'application/json',
  };
  if (body) opts.payload = JSON.stringify(body);

  const resp = UrlFetchApp.fetch(`${NOTION_BASE_URL}${path}`, opts);
  const code = resp.getResponseCode();
  if (code < 200 || code >= 300) {
    throw new Error(`Notion ${method} ${path} failed ${code}: ${resp.getContentText('UTF-8')}`);
  }
  // Force UTF-8 decode so Notion's UTF-8 JSON (emoji in titles) isn't mojibaked.
  return JSON.parse(resp.getContentText('UTF-8'));
}

function notionQueryAll_(token, dbId, queryBody) {
  const results = [];
  let cursor = null;
  do {
    const body = Object.assign({}, queryBody || {}, { page_size: 100 });
    if (cursor) body.start_cursor = cursor;
    const resp = notionRequest_(token, 'POST', `/databases/${dbId}/query`, body);
    (resp.results || []).forEach((r) => results.push(r));
    cursor = resp.has_more ? resp.next_cursor : null;
  } while (cursor);
  return results;
}

// =====================================================================
// Data fetch
// =====================================================================
function fetchAllProjects_(config) {
  // Status ≠ Archived. (Projects DB Status enum: Idea/Active/Paused/Archived.)
  const pages = notionQueryAll_(config.NOTION_TOKEN, config.PROJECTS_DB_ID, {
    filter: { property: 'Status', select: { does_not_equal: 'Archived' } },
  });
  return pages.map(extractProject_);
}

function fetchActiveTasks_(config) {
  // Active tasks PLUS Blocked tasks whose Wake Date has arrived (≤ today).
  // Blocked-with-future/empty Wake Date stay hidden (date on_or_before matches
  // neither). Owner ∈ {Brett, Cowork, Claude Code}. The status branch is a
  // 2-level compound (or→and); the Owner lane is applied client-side to stay
  // within Notion's 2-level nesting cap.
  const today = Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd');
  const OWNER_LANES = ['Brett', 'Cowork', 'Claude Code'];
  return notionQueryAll_(config.NOTION_TOKEN, config.TASK_QUEUE_DB_ID, {
    filter: {
      or: [
        { property: 'Status', select: { equals: 'Active' } },
        { and: [
          { property: 'Status',    select: { equals: 'Blocked' } },
          { property: 'Wake Date', date:   { on_or_before: today } },
        ] },
      ],
    },
  })
    .map(extractTask_)
    .filter((t) => OWNER_LANES.indexOf(t.owner) !== -1);
}

function fetchNeedsDecisionHandoffs_(config) {
  // §2.1: Handoffs awaiting CIC decision = Status 'Pending' AND Escalation Level
  // 'CIC' — mirrors the ⚖️ Awaiting Your Decision view
  // (384fe043-df0e-81d3-b23a-000c89469eca). 2-level compound, within Notion's
  // nesting cap. Oldest-first by Date Raised (a created_time timestamp).
  return notionQueryAll_(config.NOTION_TOKEN, HANDOFFS_DB_ID, {
    filter: { and: [
      { property: 'Status',           select: { equals: 'Pending' } },
      { property: 'Escalation Level', select: { equals: 'CIC' } },
    ] },
    sorts: [{ timestamp: 'created_time', direction: 'ascending' }],
  }).map((page) => ({
    id:             page.id,
    name:           getTitle_(page, 'Name'),
    decisionNeeded: getRichText_(page, 'Decision Needed'),
    fromProjectIds: getRelationIds_(page, 'From Project'),
    toProjectIds:   getRelationIds_(page, 'To Project'),
    dateRaised:     page.created_time,
    url:            directUrl_(page.id),
  }));
}

function fetchBillsDueThisWeek_(config) {
  // Bills with Due Date ≤ today+7, excluding Paid and Reference Only. UPPER
  // bound ONLY — past-due rows are returned so buildDueThisWeekSection_ can pin
  // them at the top (⚠️ OVERDUE) before the forward window. DO NOT add a Due
  // Date ≥ today filter here (it would drop the overdue pin's bills). Sorted Due
  // Date ascending. TOGGLE: drop the 'Reference Only' clause to keep those rows.
  const cutoff = Utilities.formatDate(
    new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), TIMEZONE, 'yyyy-MM-dd');
  return notionQueryAll_(config.NOTION_TOKEN, BILLS_DB_ID, {
    filter: {
      and: [
        { property: 'Due Date', date:   { on_or_before: cutoff } },
        { property: 'Status',   select: { does_not_equal: 'Paid' } },
        { property: 'Status',   select: { does_not_equal: 'Reference Only' } },
      ],
    },
    sorts: [{ property: 'Due Date', direction: 'ascending' }],
  }).map(extractBill_);
}

function fetchTasksDueThisWeek_(config) {
  // Task Queue rows with Due Date ≤ today+7, excluding Done. UPPER bound ONLY
  // (same rationale as fetchBillsDueThisWeek_ — feeds the overdue pin + forward
  // window in DUE THIS WEEK). Notion's date on_or_before excludes empty dates, so
  // undated tasks are dropped automatically. Sorted Due Date ascending.
  const cutoff = Utilities.formatDate(
    new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), TIMEZONE, 'yyyy-MM-dd');
  return notionQueryAll_(config.NOTION_TOKEN, config.TASK_QUEUE_DB_ID, {
    filter: {
      and: [
        { property: 'Due Date', date:   { on_or_before: cutoff } },
        { property: 'Status',   select: { does_not_equal: 'Done' } },
      ],
    },
    sorts: [{ property: 'Due Date', direction: 'ascending' }],
  }).map(extractTask_);
}

function fetchWatchListActiveItems_(config) {
  // All Watch List items with Status ∈ {Active, Watching} — NO date bound, so
  // both dated and undated rows return. Split in the orchestrator:
  //   • 📅 DATED WATCH — DEADLINES  — items WITH a Target Date (buildDatedWatchSection_)
  //   • 🧱 OPERATING LAYERS fold     — undated items, grouped by Owner → OS
  // Sorted Target Date ascending (Notion places undated rows last).
  return notionQueryAll_(config.NOTION_TOKEN, config.WATCH_LIST_DB_ID, {
    filter: {
      or: [
        { property: 'Status', select: { equals: 'Active' } },
        { property: 'Status', select: { equals: 'Watching' } },
      ],
    },
    sorts: [{ property: 'Target Date', direction: 'ascending' }],
  }).map(extractWatchListItem_);
}

function fetchSadiesManualPullBills_(config) {
  // Sadies monthly "pull actuals" reminder source (appendix): Bills DB rows
  // Owner = Sadies AND Bill Acquisition = Manual Pull. Replaces the old
  // hardcoded "Slocomb Water + Alabama Power" string — the names render live, so
  // tagging another bill Sadies/Manual-Pull adds it automatically. Returns []
  // (and the reminder silently no-ops) if the flag is off.
  if (!SADIES_PULL_ACTIVE) return [];
  return notionQueryAll_(config.NOTION_TOKEN, BILLS_DB_ID, {
    filter: { and: [
      { property: 'Owner',           select: { equals: 'Sadies' } },
      { property: 'Bill Acquisition', select: { equals: 'Manual Pull' } },
    ] },
  }).map(extractBill_);
}

// =====================================================================
// Property extraction helpers
// =====================================================================
function getTitle_(page, propName) {
  const p = page.properties && page.properties[propName];
  if (!p || !p.title) return '';
  return p.title.map((t) => t.plain_text || '').join('').trim();
}
function getRichText_(page, propName) {
  const p = page.properties && page.properties[propName];
  if (!p || !p.rich_text) return '';
  return p.rich_text.map((t) => t.plain_text || '').join('').trim();
}
function getSelectName_(page, propName) {
  const p = page.properties && page.properties[propName];
  return (p && p.select) ? p.select.name : null;
}
function getNumber_(page, propName) {
  const p = page.properties && page.properties[propName];
  if (!p) return null;
  return (p.number === null || p.number === undefined) ? null : p.number;
}
function getDateStart_(page, propName) {
  const p = page.properties && page.properties[propName];
  return (p && p.date && p.date.start) ? p.date.start : null;
}
function getRelationIds_(page, propName) {
  const p = page.properties && page.properties[propName];
  if (!p || !p.relation) return [];
  return p.relation.map((r) => r.id);
}
function getFormulaNumber_(page, propName) {
  const p = page.properties && page.properties[propName];
  if (!p || !p.formula) return null;
  return (typeof p.formula.number === 'number') ? p.formula.number : null;
}
function getRollupNumber_(page, propName) {
  const p = page.properties && page.properties[propName];
  if (!p || !p.rollup) return null;
  return (typeof p.rollup.number === 'number') ? p.rollup.number : null;
}

function extractProject_(page) {
  return {
    id:                page.id,
    name:              getTitle_(page, 'Name'),
    status:            getSelectName_(page, 'Status'),
    phase:             getSelectName_(page, 'Phase'),
    architecturalType: getSelectName_(page, 'Architectural Type'),
    // §2.3/§2.4 placement driver (2026-06-29): "Standalone block" |
    // "Operating layer" | "Overall (master)" | "Excluded" | null (blank).
    briefSection:      getSelectName_(page, 'Brief Section'),
    // Build % = the 'Build %' number property (a fraction, 0.33 = 33%). It's a
    // manual interim estimate UNTIL the OS's Build Milestones are defined, at
    // which point the number is milestone-synced and the "(interim)" caveat drops
    // (buildSynced). APE is the first synced OS; more each day.
    buildPctManual:    getNumber_(page, 'Build %'),
    buildSynced:       getRelationIds_(page, 'Build Milestones').length > 0,
    // §2.8 Progress = the live 'Task Completion %' formula (done/total) + the
    // Tasks Done / Tasks Total rollups for the overall aggregate.
    taskCompletionPct: getFormulaNumber_(page, 'Task Completion %'),
    tasksDone:         getRollupNumber_(page, 'Tasks Done'),
    tasksTotal:        getRollupNumber_(page, 'Tasks Total'),
    // Top-line Overall % — milestone-derived rollup on the master row (read this,
    // NOT manual 'Build %'). A fraction (0.37 = 37%); ×100 to render.
    overallPctRollup:  getRollupNumber_(page, 'Overall % (rollup)'),
    // 🎯 BUILD FOCUS (CO task): Build Priority (lower = higher focus) + the
    // one-line Next Action shown for the top 3.
    buildPriority:     getNumber_(page, 'Build Priority'),
    nextAction:        getRichText_(page, 'Next Action'),
    url:               directUrl_(page.id),
  };
}

function extractTask_(page) {
  return {
    id:            page.id,
    name:          getTitle_(page, 'Name'),
    owner:         getSelectName_(page, 'Owner'),
    status:        getSelectName_(page, 'Status'),
    precedence:    getSelectName_(page, 'Precedence'),   // P1 | P2 | P3 | null
    sequence:      getNumber_(page, 'Sequence'),
    batch:         getNumber_(page, 'Batch'),
    projectIds:    getRelationIds_(page, 'Project'),
    blockedByIds:  getRelationIds_(page, 'Blocked By'),
    blocksTaskIds: getRelationIds_(page, 'Blocks Task'),
    dueDate:       getDateStart_(page, 'Due Date'),
    dateDone:      getDateStart_(page, 'Date Done'),
    url:           directUrl_(page.id),
  };
}

function extractWatchListItem_(page) {
  return {
    id:         page.id,
    name:       getTitle_(page, 'Item'),
    status:     getSelectName_(page, 'Status'),
    category:   getSelectName_(page, 'Category'),
    priority:   getSelectName_(page, 'Priority'),
    targetDate: getDateStart_(page, 'Target Date'),
    lastEdited: page.last_edited_time, // ISO 8601 — drives the 24h "changed" branch
    ownerIds:   getRelationIds_(page, 'Owner'), // relation → Projects DB
    notes:      getRichText_(page, 'Notes'),
    url:        directUrl_(page.id),
  };
}

function extractBill_(page) {
  return {
    id:      page.id,
    name:    getTitle_(page, 'Bill'),
    dueDate: getDateStart_(page, 'Due Date'),
    amount:  getNumber_(page, 'Amount'),
    owner:   getSelectName_(page, 'Owner'),
    url:     directUrl_(page.id),
  };
}

function indexById_(items) {
  const map = {};
  items.forEach((i) => { map[i.id] = i; });
  return map;
}

function directUrl_(pageId) {
  return `https://www.notion.so/${String(pageId).replace(/-/g, '')}`;
}

// =====================================================================
// Shared formatting / sort helpers
// =====================================================================
function isHomeWarranty_(p) { return HOME_WARRANTY_NAME_RE.test(p.name || ''); }
function isAPE_(p)          { return APE_NAME_RE.test(p.name || ''); }

function firstId_(ids) { return (ids && ids[0]) || undefined; }

function firstProjName_(ids, projectsById) {
  if (ids && ids.length) {
    for (let i = 0; i < ids.length; i++) {
      const p = projectsById[ids[i]];
      if (p) return p.name;
    }
  }
  return null;
}

// Sequence-within-Batch sort: Batch asc, then Sequence asc; missing values sort
// last.
function sortBySeqBatch_(a, b) {
  const ab = (typeof a.batch === 'number') ? a.batch : Number.MAX_SAFE_INTEGER;
  const bb = (typeof b.batch === 'number') ? b.batch : Number.MAX_SAFE_INTEGER;
  if (ab !== bb) return ab - bb;
  const as = (typeof a.sequence === 'number') ? a.sequence : Number.MAX_SAFE_INTEGER;
  const bs = (typeof b.sequence === 'number') ? b.sequence : Number.MAX_SAFE_INTEGER;
  return as - bs;
}

function precRank_(t) {
  return { P1: 1, P2: 2, P3: 3 }[t.precedence] || 9;
}

// Watch-item priority rank for the per-OS fold (High → Medium → Low → unset).
function watchRank_(w) {
  return { High: 1, Medium: 2, Low: 3 }[w.priority] || 9;
}

// Daily-render eligibility for a Watch-List row (2026-07-13). Portfolio-wide rule
// for the Watch section: a row is PUSHED into the daily brief only if it is
// time-relevant or freshly changed — otherwise it stays fully visible in the live
// Strategic Watch List DB/view but is not repeated in the render every morning.
//   (a) Target Date set AND ≤ today+14d — INCLUSIVE OF OVERDUE (any past date
//       satisfies ≤ today+14, so overdue/near-term deadlines always render), OR
//   (b) last-edited within the last 24h (something actually changed).
// A row that is neither (a distant-dated item with nothing new, or an undated
// item that hasn't moved) is excluded from the render.
function isWatchRenderEligible_(w, now) {
  // (a) dated & within the horizon (overdue included via the ≤ comparison).
  const cutoff14 = Utilities.formatDate(
    new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000), TIMEZONE, 'yyyy-MM-dd');
  const td = dayOf_(w.targetDate);
  if (td && td <= cutoff14) return true;
  // (b) changed in the last 24h.
  if (w.lastEdited) {
    const editedMs = new Date(w.lastEdited).getTime();
    if (!isNaN(editedMs) && editedMs >= now.getTime() - 24 * 60 * 60 * 1000) return true;
  }
  return false;
}

// Effective Build % fraction for an OS — the number that tracks the blueprint
// (2026-07-13). Build % = milestones done ÷ total, per the CO ruling: it reads
// the OS's OWN 'Overall % (rollup)' (average of that OS's 🧩 Build Milestones
// 'Value', where Value = Done→1/0), so as milestones get checked off the number
// moves on its own. That rollup lives on every project row, not just the master.
// Falls back to the manual 'Build %' interim estimate only when the OS has no
// milestones seeded yet, or when the rollup doesn't resolve over the REST API
// (nested-rollup limit) — a safe degradation to today's behavior. Returns null
// if neither source is set.
function buildPct_(p) {
  if (p.buildSynced && typeof p.overallPctRollup === 'number') return p.overallPctRollup;
  return (p.buildPctManual == null) ? null : p.buildPctManual;
}

// Whether an OS's Build % is genuinely milestone-derived (blueprint-tracked) vs.
// a manual interim estimate. True only when milestones are seeded AND the rollup
// resolved — that's the case that drops the "(interim)" caveat.
function buildIsSynced_(p) {
  return p.buildSynced && typeof p.overallPctRollup === 'number';
}

// Build % label for an OS row. Milestone-synced OSes render the live,
// blueprint-derived number with no caveat; un-synced OSes show the manual
// estimate flagged "(interim)".
function buildPctLabel_(p) {
  const pct = buildPct_(p);
  if (pct == null) return 'Build %: not set';
  return `Build ${Math.round(pct * 100)}%${buildIsSynced_(p) ? '' : ' (interim)'}`;
}

// §2.2a — a task is READY unless it's status Blocked or has unresolved Blocked By
// relations. READY sorts above blocked/waiting within the same precedence group.
function isReady_(t) {
  return t.status !== 'Blocked' && !(t.blockedByIds && t.blockedByIds.length > 0);
}

// Ordering within a precedence tier / OS group (§2.2a): READY above Blocked,
// then Batch/Sequence.
function sortTaskOrder_(a, b) {
  const ar = isReady_(a) ? 0 : 1;
  const br = isReady_(b) ? 0 : 1;
  if (ar !== br) return ar - br;
  return sortBySeqBatch_(a, b);
}

// Distinct base bill names for the Sadies reminder — strips a trailing
// " — <Month> <Year>" so "Slocomb Water — June 2026" collapses to "Slocomb
// Water", and de-dups across months. Keeps first-seen order.
function sadiesBaseNames_(bills) {
  const seen = {}, out = [];
  (bills || []).forEach((b) => {
    const base = (b.name || '').replace(/\s*[—-]\s*[A-Za-z]+\s+\d{4}\s*$/, '').trim();
    const key = base.toLowerCase();
    if (base && !seen[key]) { seen[key] = true; out.push(base); }
  });
  return out;
}

// Paste-ready completion relay (spec §2.5). The write-back loop is D2's lane —
// in email this line is what the CIC copies into the Cowork thread so Cowork
// (single writer) marks the task Done. Routes back to the owning OS by tag.
function relayLine_(t, projectsById, indent) {
  const tag = firstProjName_(t.projectIds, projectsById) || 'no project';
  return `${indent}↪ complete → paste to Cowork: Mark Done "${t.name}" (${tag})`;
}

// Paste-ready ROUTE relay for an untracked decision (2026-07-13). A project's
// Next Action names a CIC decision but no Handoff row carries it — the old nag
// only pointed it out. This gives it the same one-tap loop as relayLine_: the
// CIC pastes it into the Cowork thread and Cowork (single writer) opens the
// Handoff row so the decision lands in the authoritative queue. Single-writer
// doctrine preserved — no write path in this file. `d` = an untrackedDecisions
// entry {name, tag, note, url}.
function decisionRouteLine_(d, indent) {
  const title = (d.note || d.name || 'decision').replace(/\s+/g, ' ').trim();
  const short = title.length > 80 ? title.substring(0, 77) + '...' : title;
  return `${indent}↪ route → paste to Cowork: Open Handoff "${short}" · ` +
         `To Project ${d.tag} · Escalation CIC · Status Pending`;
}

// Day part (YYYY-MM-DD) of an ISO date string, or '' if absent.
function dayOf_(iso) { return iso ? iso.substring(0, 10) : ''; }

// =====================================================================
// Section builders
// =====================================================================
function buildHeader_(now) {
  return [
    'LIFE OS — DAILY OPERATING BRIEF',
    Utilities.formatDate(now, TIMEZONE, 'EEEE, MMMM dd, yyyy'),
  ].join('\n');
}

// 🎯 BUILD FOCUS (CO task) — the day's compass, derived from ACTUAL OS build
// status, not the blueprint (2026-07-13). What belongs here is "which OS to build
// next, and what's holding it up." Two rules make it honest:
//   (1) The master/blueprint row (Life OS, Brief Section "Overall (master)") is
//       EXCLUDED. It's the constitution — there's no build to focus on — but its
//       Build Priority = 1 used to park it permanently at #1 as "today's one
//       thing," headlining a stale/closed Next Action. Excluded rows drop too.
//   (2) An OS with nothing left to build drops off: Build % ≥ 100, or Phase =
//       Operational / Archived. Focus is on what's unbuilt, not what's done.
// The remaining OSes rank by Build Priority ascending — that field IS the CO's
// dependency sequence (build #1 before the ones after it), so #1 is the section
// that gates the rest. Each row shows its live Build % (milestone-tracked where
// seeded) so the compass reflects real progress, and its Next Action so the hold
// is visible.
function buildBuildFocusSection_(projects) {
  const buildable = (projects || []).filter((p) =>
    typeof p.buildPriority === 'number' &&
    p.briefSection !== 'Overall (master)' &&
    p.briefSection !== 'Excluded' &&
    p.phase !== 'Operational' && p.phase !== 'Archived' &&
    !(buildPct_(p) != null && buildPct_(p) >= 1));
  const ranked = buildable.sort((a, b) => a.buildPriority - b.buildPriority);
  if (ranked.length === 0) {
    return '=== 🎯 BUILD FOCUS ===\n(no OS with build work outstanding)';
  }
  const top = ranked.slice(0, 3);
  const rest = ranked.slice(3);
  const lines = [`=== 🎯 BUILD FOCUS — today's one thing: ${top[0].name} (${buildPctLabel_(top[0])}) ===`];
  top.forEach((p, i) => {
    if (i === 1) lines.push('next up:');
    const star = (i === 0) ? '⭐ ' : '';
    let na = p.nextAction || '';
    if (na.length > 160) na = na.substring(0, 157) + '...';
    lines.push(`${star}${i + 1}. ${p.name} — ${buildPctLabel_(p)}${na ? ' — ' + na : ''}`);
  });
  if (rest.length) {
    lines.push(`Full order: ${rest.map((p) => p.name).join(', ')}`);
  }
  return lines.join('\n');
}

// Top-line Overall % (CO task / appendix item 3) — the "Overall (master)" row's
// milestone-derived "Overall % (rollup)" (NOT the stale manual 'Build %'). The
// rollup is a fraction (0.37 → 37%). If it can't be read (nested-rollup API
// limit), fall back to the OVERALL_PCT_FALLBACK constant. Returns null only when
// there's no master row at all.
// TODO: if Notion ever stops returning the nested rollup over the API, the
// fallback const is the single knob to update.
function buildOverallLine_(master) {
  if (!master) return null;
  let pct, src;
  if (typeof master.overallPctRollup === 'number') {
    pct = Math.round(master.overallPctRollup * 100);
    src = 'milestone rollup';
  } else {
    pct = OVERALL_PCT_FALLBACK;
    src = 'config fallback';
  }
  return `📊 System Overall: ${pct}% (${master.name} master · ${src})`;
}

// 📅 APPOINTMENTS — merges events from THREE calendars accessible under
// brett@apepowerco.com, tagged by source. Reading only these calendars by ID
// inherently excludes the Birthdays / Tasks / Holidays overlay calendars (they
// are separate calendars, never read). Two buckets: Today and Upcoming
// (tomorrow .. today+7), each "time · title [tag]", sorted by start time. All-day
// events render with "all day" in place of a time (kept, not dropped, so real
// all-day appointments aren't lost). Resilience: a calendar that isn't accessible
// yet (share still propagating) is skipped silently and the section continues.
// Empty → "— none".
function buildAppointmentsSection_() {
  const lines = ['=== 📅 APPOINTMENTS ==='];
  const SOURCES = [
    { calFn: () => CalendarApp.getDefaultCalendar(), tag: '' },   // Brett Andrews (primary — default, always present)
    { id: 'sadiesfarm7@gmail.com',          tag: ' [S]' },        // Shannon Andrews
    { id: 'fouledanchorfarmsops@gmail.com', tag: ' [Farm]' },     // Farm Schedule
  ];
  const cals = [];
  SOURCES.forEach((s) => {
    try {
      const c = s.calFn ? s.calFn() : CalendarApp.getCalendarById(s.id);
      if (c) cals.push({ cal: c, tag: s.tag });
      else Logger.log('Appointments — calendar not accessible yet (skipped): ' + (s.id || 'default'));
    } catch (e) {
      Logger.log('Appointments — calendar error (skipped): ' + (s.id || 'default') + ' — ' + e);
    }
  });
  if (cals.length === 0) {
    lines.push('(no calendars accessible)');
    return lines.join('\n');
  }

  const now = new Date();
  const timeOf = (e) => e.isAllDayEvent()
    ? 'all day' : Utilities.formatDate(e.getStartTime(), TIMEZONE, 'h:mm a');
  const dateOf = (e) => Utilities.formatDate(e.getStartTime(), TIMEZONE, 'EEE MMM dd');
  const byStart = (a, b) => a.e.getStartTime().getTime() - b.e.getStartTime().getTime();

  // Collect {event, tag} across all accessible calendars for one calendar day,
  // de-duped by event id (a shared/multi-calendar event shows once).
  const collectDay = (day, seen) => {
    const out = [];
    cals.forEach((c) => {
      let evs = [];
      try { evs = c.cal.getEventsForDay(day); }
      catch (e) { Logger.log('Appointments — getEventsForDay failed (' + c.tag + '): ' + e); }
      evs.forEach((e) => {
        // Exclude Google's recurring "working location" events (Office/Home all-day markers).
        try { if (e.getEventType() === CalendarApp.EventType.WORKING_LOCATION) return; } catch (_) {}
        const id = e.getId();
        if (seen[id]) return;
        seen[id] = true;
        out.push({ e: e, tag: c.tag });
      });
    });
    return out;
  };

  // Today.
  const today = collectDay(now, {}).sort(byStart);
  lines.push('Today:');
  if (today.length === 0) lines.push('  — none');
  else today.forEach((x) => lines.push(`  ${timeOf(x.e)} · ${x.e.getTitle()}${x.tag}`));

  // Upcoming — one calendar day at a time (tomorrow..today+7), de-duped across
  // days so multi-day events don't repeat.
  lines.push('');
  lines.push('Upcoming (next 7 days):');
  const upcoming = [];
  const seen = {};
  for (let i = 1; i <= 7; i++) {
    const day = new Date(now.getTime() + i * 24 * 60 * 60 * 1000);
    collectDay(day, seen).forEach((x) => upcoming.push(x));
  }
  upcoming.sort(byStart);
  if (upcoming.length === 0) lines.push('  — none');
  else upcoming.forEach((x) => lines.push(`  ${dateOf(x.e)} ${timeOf(x.e)} · ${x.e.getTitle()}${x.tag}`));

  return lines.join('\n');
}

// ⚠️ NEEDS YOUR DECISION — CIC-escalation Handoffs that are Pending. Handoffs are
// the SINGLE authoritative queue; `untracked` (2026-07-12) is a drift-safe nag,
// not a second queue — projects whose Next Action names a CIC decision but that
// have no Handoff row yet, so a decision can never silently hide.
function buildNeedsDecisionSection_(handoffs, projectsById, untracked) {
  const lines = ['=== ⚠️ NEEDS YOUR DECISION ==='];
  if (!handoffs || handoffs.length === 0) {
    lines.push('✅ Nothing awaiting your decision.');
  } else {
    handoffs.forEach((h) => {
      const tag = firstProjName_(h.toProjectIds, projectsById)
               || firstProjName_(h.fromProjectIds, projectsById)
               || '(no project)';
      lines.push(`⚖️ ${tag} · ${h.name} → ${h.url}`);
      if (h.decisionNeeded) {
        const d = h.decisionNeeded.length > 160
          ? h.decisionNeeded.substring(0, 157) + '...' : h.decisionNeeded;
        lines.push(`     Decision needed: ${d}`);
      }
      const raised = dayOf_(h.dateRaised);
      if (raised) lines.push(`     Raised: ${raised}`);
    });
  }
  if (untracked && untracked.length) {
    lines.push('');
    lines.push('⚠️ Looks like a decision but has NO Handoff row (route it into your queue):');
    untracked.forEach((u) => {
      let n = u.note || '';
      if (n.length > 140) n = n.substring(0, 137) + '...';
      lines.push(`   • ${u.name} — ${n} → ${u.url}`);
      // Actionable route-back: paste the line so Cowork opens the Handoff row and
      // the decision lands in the authoritative Pending+CIC queue above.
      lines.push(decisionRouteLine_(u, '     '));
    });
  }
  return lines.join('\n');
}

// §2.2 🔥 PRIORITIES — operating-layer tasks WITH a Precedence, tiered. This is
// the single critical source that also feeds the Design triage board (no drift).
// NOTE: the Precedence select currently has only P1/P2/P3 — there is no P4
// option, so no P4 tier renders until one is added to the schema.
function buildPrioritiesSection_(tasks, projectsById) {
  const lines = ['=== 🔥 PRIORITIES ==='];
  if (!tasks || tasks.length === 0) {
    lines.push('(no prioritized tasks)');
    return lines.join('\n');
  }
  const TIERS = [
    ['P1', '🔥 P1 — Critical'],
    ['P2', 'P2 — High'],
    ['P3', 'P3 — Normal'],
  ];
  let n = 0;
  TIERS.forEach((tier) => {
    const code = tier[0], label = tier[1];
    const inTier = tasks.filter((t) => t.precedence === code).sort(sortTaskOrder_);
    if (inTier.length === 0) return;
    lines.push('');
    lines.push(label);
    inTier.forEach((t) => {
      n += 1;
      formatTaskRow_(t, n, projectsById, code === 'P1').forEach((l) => lines.push(l));
    });
  });
  return lines.join('\n');
}

function formatTaskRow_(t, n, projectsById, isP1) {
  const out = [];
  const prefix = isP1 ? '🔥 ' : '';
  const tag = firstProjName_(t.projectIds, projectsById) || '(no project)';
  out.push(`${prefix}${n}. ${tag} · ${t.owner || '?'} · ${t.name} → ${t.url}`);
  if (t.blockedByIds && t.blockedByIds.length > 0) {
    out.push(`     ⏸ Blocked by: ${t.blockedByIds.map(directUrl_).join(', ')}`);
  }
  if (t.blocksTaskIds && t.blocksTaskIds.length > 0) {
    out.push(`     ⏵ Blocks: ${t.blocksTaskIds.map(directUrl_).join(', ')}`);
  }
  out.push(relayLine_(t, projectsById, '     '));
  return out;
}

// §2.3 📦 STANDALONES — projects with Brief Section = "Standalone block", each
// self-contained: its own tasks (all precedences) listed directly beneath it.
// These tasks appear here ONLY (excluded from Priorities and Active-By-OS).
// Membership comes from the field (sendDailyBrief); the name matchers below only
// pick special rendering — Home Warranty → days-left ticker, APE → "operates
// outside the system" label — any other standalone renders generically.
function buildStandalonesSection_(standaloneProjects, allActiveTasks, projectsById) {
  const lines = ['=== 📦 STANDALONES ==='];
  if (!standaloneProjects || standaloneProjects.length === 0) {
    lines.push('(none)');
    return lines.join('\n');
  }
  standaloneProjects.forEach((p) => {
    const bp = (buildPct_(p) != null) ? ` — ${buildPctLabel_(p)}` : '';
    lines.push('');
    if (isHomeWarranty_(p)) {
      lines.push(`${p.name} — ${homeWarrantyTicker_()}`);
      lines.push('   (archives at mission-complete unless a lawsuit is filed — lawsuit-exception pending D3)');
    } else if (isAPE_(p)) {
      lines.push(`🔌 ${p.name} — governed by the system, operates outside it${bp}`);
    } else {
      lines.push(`${p.name}${bp}`);
    }
    appendStandaloneTasks_(lines, p, allActiveTasks, projectsById);
  });
  return lines.join('\n');
}

function appendStandaloneTasks_(lines, project, allActiveTasks, projectsById, indent) {
  const pad = indent || '';
  const own = allActiveTasks
    .filter((t) => firstId_(t.projectIds) === project.id)
    .sort((a, b) => (precRank_(a) - precRank_(b)) || sortTaskOrder_(a, b));
  if (own.length === 0) {
    lines.push(`${pad}     (no active tasks)`);
    return;
  }
  own.slice(0, 3).forEach((t) => {
    const crit = t.precedence === 'P1';
    const pr = t.precedence ? ` · ${t.precedence}` : '';
    const mark = isReady_(t) ? '' : '⏸ ';
    lines.push(`${pad}     ${crit ? '🔥 ' : '• '}${mark}${t.name} (${t.owner || '?'}${pr}) → ${t.url}`);
    lines.push(relayLine_(t, projectsById, `${pad}        `));
  });
  if (own.length > 3) lines.push(`${pad}     +${own.length - 3} more`);
}

function homeWarrantyTicker_() {
  const todayStr = Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd');
  const today = new Date(todayStr + 'T00:00:00');
  const target = new Date(HOME_WARRANTY_ARCHIVE_DATE + 'T00:00:00');
  const days = Math.round((target.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
  if (days < 0) {
    return `⏳ PAST ${HOME_WARRANTY_ARCHIVE_DATE} — confirm archive or lawsuit-exception (D3)`;
  }
  return `⏳ ${days} day${days === 1 ? '' : 's'} to archive (${HOME_WARRANTY_ARCHIVE_DATE})`;
}

// 🧱 OPERATING LAYERS (collapse 2026-06-29) — the per-OS container. Each OS:
// Build % (interim manual estimate; milestone-based Build % pending D1), then its
// top-3 non-priority tasks (by ready/sequence) and top-3 undated watch items (by
// Priority), each with a "+N more" tail. Priority-tagged tasks live in 🔥
// PRIORITIES; dated watch items live in 📅 DATED WATCH — so they don't repeat
// here. "Content channel" rows nest under the 🎬 Content OS block as sub-items.
// `tasksByOS` / `watchByOwner` / `channelTasksById` are keyed by project id.
function buildOperatingLayersSection_(projects, tasksByOS, watchByOwner, channelProjects, channelTasksById, projectsById) {
  const lines = ['=== 🧱 OPERATING LAYERS ==='];
  if (!projects || projects.length === 0) {
    lines.push('(none)');
    return lines.join('\n');
  }
  // Caveat shown ONLY while some OS is still on a manual (non-milestone) Build %.
  // Milestone-synced OSes (APE first) render their live rollup number with no
  // caveat; the note retires itself once every layer is milestone-tracked.
  if (projects.some((p) => buildPct_(p) != null && !buildIsSynced_(p))) {
    lines.push('("(interim)" = manual Build % estimate; un-marked rows are milestone-synced)');
  }
  // "Overall (master)" drives the top-line System Overall; exclude it from the
  // rendered layer rows so it doesn't appear twice. Sort by the effective Build %
  // (milestone rollup where seeded, else manual), highest first.
  const sorted = projects.slice()
    .filter((p) => p.briefSection !== 'Overall (master)')
    .sort((a, b) => {
      const av = (buildPct_(a) == null) ? -1 : buildPct_(a);
      const bv = (buildPct_(b) == null) ? -1 : buildPct_(b);
      if (av !== bv) return bv - av;
      return (a.name || '').localeCompare(b.name || '');
    });
  sorted.forEach((p) => {
    lines.push('');
    lines.push(`${p.name} — ${buildPctLabel_(p)} (${p.status || '?'})`);
    appendOsTasks_(lines, tasksByOS[p.id], projectsById, '   ');
    appendOsWatch_(lines, watchByOwner[p.id], '   ');

    // Content channels nest under 🎬 Content OS, each as a sub-item with its own
    // top-3 tasks (by Precedence) + top-3 undated watch (by Priority).
    if (CONTENT_OS_NAME_RE.test(p.name || '') && channelProjects && channelProjects.length) {
      lines.push('   Channels:');
      channelProjects.forEach((ch) => {
        lines.push(`     🎬 ${ch.name}`);
        const cts = (channelTasksById[ch.id] || []).slice().sort(
          (a, b) => (precRank_(a) - precRank_(b)) || sortTaskOrder_(a, b));
        appendOsTasks_(lines, cts, projectsById, '        ', /*showPrecedence=*/true);
        appendOsWatch_(lines, watchByOwner[ch.id], '        ');
        if (cts.length === 0 && !(watchByOwner[ch.id] || []).length) {
          lines.push('        (no active items)');
        }
      });
    }
  });
  return lines.join('\n');
}

// Render an OS/channel "Tasks:" fold — top 3 (caller pre-sorts or we ready-sort),
// "+N more" tail, each with a paste-ready relay. `pad` sets the indent.
function appendOsTasks_(lines, tasks, projectsById, pad, showPrecedence) {
  const ts = (tasks || []).slice();
  if (!showPrecedence) ts.sort(sortTaskOrder_);
  if (ts.length === 0) return;
  lines.push(`${pad}Tasks:`);
  ts.slice(0, 3).forEach((t) => {
    const mark = isReady_(t) ? '' : '⏸ ';
    const pr = (showPrecedence && t.precedence) ? ` · ${t.precedence}` : '';
    lines.push(`${pad}  • ${mark}${t.name} (${t.owner || '?'}${pr}) → ${t.url}`);
    lines.push(relayLine_(t, projectsById, `${pad}     `));
  });
  if (ts.length > 3) lines.push(`${pad}  +${ts.length - 3} more`);
}

// Render an OS/channel "Watch:" fold — top 3 undated items by Priority, "+N more".
function appendOsWatch_(lines, watch, pad) {
  const ws = (watch || []).slice().sort(
    (a, b) => (watchRank_(a) - watchRank_(b)) || (a.name || '').localeCompare(b.name || ''));
  if (ws.length === 0) return;
  lines.push(`${pad}Watch:`);
  ws.slice(0, 3).forEach((w) => {
    const pr = w.priority ? `[${w.priority}] ` : '';
    lines.push(`${pad}  ◦ ${pr}${w.name} → ${w.url}`);
  });
  if (ws.length > 3) lines.push(`${pad}  +${ws.length - 3} more`);
}

// 📅 DATED WATCH — DEADLINES (collapse 2026-06-29; aging 2026-07-12) —
// cross-cutting pin (like 🔥 PRIORITIES) for Watching/Active Watch-List items
// that carry a Target Date (date-driven). Overdue (date < today) flagged ⚠️.
// Items overdue by more than STALE_WATCH_DAYS are demoted into a 🕸 STALE bucket
// at the bottom so abandoned target dates stop masquerading as live deadlines
// and drowning the real near-term ones. Undated watch items fold under their OS
// in 🧱 OPERATING LAYERS instead. Slim one line each: [flag] date · [Category] ·
// owner · name.
function buildDatedWatchSection_(items, projectsById) {
  const lines = ['=== 📅 DATED WATCH — DEADLINES ==='];
  if (!items || items.length === 0) {
    lines.push('(none)');
    return lines.join('\n');
  }
  const todayStr = Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd');
  const staleStr = Utilities.formatDate(
    new Date(Date.now() - STALE_WATCH_DAYS * 24 * 60 * 60 * 1000), TIMEZONE, 'yyyy-MM-dd');
  const sorted = items.slice().sort((a, b) => {
    const ad = dayOf_(a.targetDate), bd = dayOf_(b.targetDate);
    return (ad < bd) ? -1 : (ad > bd) ? 1 : 0;
  });
  const live = [], stale = [];
  sorted.forEach((w) => {
    const d = dayOf_(w.targetDate);
    (d && d < staleStr) ? stale.push(w) : live.push(w);
  });
  const render = (w) => {
    const d = dayOf_(w.targetDate);
    const flag = (d && d < todayStr) ? '⚠️ ' : '';
    const tag = firstProjName_(w.ownerIds, projectsById);
    const owner = tag ? ` · ${tag}` : '';
    return `${flag}${d} [${w.category || '—'}]${owner} — ${w.name} → ${w.url}`;
  };
  live.forEach((w) => lines.push(render(w)));
  if (stale.length) {
    lines.push('');
    lines.push(`🕸 STALE (>${STALE_WATCH_DAYS}d overdue — reschedule or close):`);
    stale.forEach((w) => lines.push(render(w)));
  }
  return lines.join('\n');
}

// 💵 DUE THIS WEEK (collapse 2026-06-29) — overdue items (Due < today) are PINNED
// at the top with ⚠️, bills + dated tasks merged oldest-first; then the forward
// [today, today+7] window. Done/paid are already excluded by the fetch filters.
function buildDueThisWeekSection_(bills, tasks, projectsById, sadiesBillNames) {
  const todayStr = Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd');
  const cutoffStr = Utilities.formatDate(
    new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), TIMEZONE, 'yyyy-MM-dd');
  const isOverdue = (iso) => { const d = dayOf_(iso); return !!(d && d < todayStr); };
  const inWindow = (iso) => { const d = dayOf_(iso); return !!(d && d >= todayStr && d <= cutoffStr); };
  const billLabel = (b) => {
    const amt = (typeof b.amount === 'number') ? b.amount.toFixed(2) : '?';
    return `${dayOf_(b.dueDate)} — ${b.name} — $${amt} (${b.owner || '?'})`;
  };
  const taskLabel = (t) => {
    const tag = firstProjName_(t.projectIds, projectsById) || '(no project)';
    return `${dayOf_(t.dueDate)} — ${t.name} (${t.owner || '?'} · ${tag})`;
  };

  const lines = ['=== 💵 DUE THIS WEEK ==='];

  // Monthly Sadies bill-pull nudge — fires on the 24th (rolled to Monday if the
  // 24th is Sat/Sun), named live from the Bills DB. Absolute in-script date math.
  const sadiesReminder = buildSadiesReminderLine_(sadiesBillNames);
  if (sadiesReminder) lines.push(sadiesReminder);

  // OVERDUE pin — bills + dated tasks together, oldest first, each ⚠️.
  const overdue = (bills || []).filter((b) => isOverdue(b.dueDate)).map((b) => ({ d: dayOf_(b.dueDate), text: billLabel(b) }))
    .concat((tasks || []).filter((t) => isOverdue(t.dueDate)).map((t) => ({ d: dayOf_(t.dueDate), text: taskLabel(t) })))
    .sort((a, b) => (a.d < b.d) ? -1 : (a.d > b.d) ? 1 : 0);
  if (overdue.length) {
    lines.push('');
    lines.push('⚠️ OVERDUE — pay / handle first (mark off via Cowork):');
    overdue.forEach((o) => lines.push(`⚠️ ${o.text}`));
  }

  const wb = (bills || []).filter((b) => inWindow(b.dueDate));
  const wt = (tasks || []).filter((t) => inWindow(t.dueDate));

  lines.push('');
  lines.push('--- Bills (this week) ---');
  if (wb.length === 0) lines.push('— none —');
  else wb.forEach((b) => lines.push(billLabel(b)));

  lines.push('');
  lines.push('--- Tasks (this week) ---');
  if (wt.length === 0) lines.push('— none —');
  else wt.forEach((t) => lines.push(taskLabel(t)));

  return lines.join('\n');
}

function buildSadiesReminderLine_(sadiesBillNames) {
  // Monthly Sadies "pull actuals" nudge. Fires on the 24th (evaluated in
  // TIMEZONE); if Sat/Sun, fires next Monday. The 24th's weekday is read off a
  // noon-UTC anchor so DST/midnight can't drift the calendar day. The named
  // bills are sourced live (sadiesBillNames, from the Bills DB) so the line
  // tracks whatever is tagged Owner=Sadies / Manual Pull. SADIES_PULL_ACTIVE is
  // the Plaid-go-live kill-switch: when false, fetchSadiesManualPullBills_
  // returns [] and the "pull actuals" ask is dropped without touching layout.
  if (!SADIES_PULL_ACTIVE) return null;
  const now = new Date();
  const todayDay   = parseInt(Utilities.formatDate(now, TIMEZONE, 'd'), 10);
  const year       = parseInt(Utilities.formatDate(now, TIMEZONE, 'yyyy'), 10);
  const monthIndex = parseInt(Utilities.formatDate(now, TIMEZONE, 'MM'), 10) - 1;
  const monthYear  = Utilities.formatDate(now, TIMEZONE, 'MMMM yyyy');

  const the24th = new Date(Date.UTC(year, monthIndex, 24, 12, 0, 0));
  const dow = Utilities.formatDate(the24th, TIMEZONE, 'EEE');
  let fireDay = 24;
  if (dow === 'Sat') fireDay = 26;
  else if (dow === 'Sun') fireDay = 25;

  if (todayDay !== fireDay) return null;
  const names = (sadiesBillNames && sadiesBillNames.length)
    ? sadiesBillNames.join(' + ') : 'Sadies Manual-Pull bills';
  return `⚠️ Action: pull ${names} actuals — ${monthYear} ` +
         'Sadies cycle; Nick statement assembly due (Nick funds by the 1st).';
}

// 📊 PROGRESS — % complete of outstanding tasks, overall + per-OS. Overall
// is the true aggregate (Σ Tasks Done / Σ Tasks Total) across OSes that have
// tasks; per-OS uses the live Task Completion % formula. OSes with no tracked
// tasks are listed separately so a 0% doesn't misread as "no progress".
function buildProgressSection_(projects) {
  const lines = ['=== 📊 PROGRESS ==='];
  const withTasks = projects.filter((p) => (p.tasksTotal || 0) > 0);
  const totDone = withTasks.reduce((s, p) => s + (p.tasksDone || 0), 0);
  const totAll  = withTasks.reduce((s, p) => s + (p.tasksTotal || 0), 0);
  const overall = totAll ? Math.round((totDone / totAll) * 100) : null;
  lines.push(`Overall: ${overall === null ? 'n/a' : overall + '%'} (${totDone}/${totAll} tasks complete)`);
  lines.push('');

  withTasks.slice().sort((a, b) => {
    const av = (typeof a.taskCompletionPct === 'number') ? a.taskCompletionPct : 0;
    const bv = (typeof b.taskCompletionPct === 'number') ? b.taskCompletionPct : 0;
    if (av !== bv) return bv - av;
    return (a.name || '').localeCompare(b.name || '');
  }).forEach((p) => {
    const pct = (typeof p.taskCompletionPct === 'number') ? Math.round(p.taskCompletionPct) : 0;
    lines.push(`${p.name} — ${pct}% (${p.tasksDone || 0}/${p.tasksTotal || 0})`);
  });

  const noTasks = projects.filter((p) => !((p.tasksTotal || 0) > 0)).map((p) => p.name);
  if (noTasks.length) {
    lines.push('');
    lines.push(`No tasks tracked: ${noTasks.join(', ')}`);
  }
  return lines.join('\n');
}

// Slim footer — a tally of items collapsed out of the OS structure (orphan
// no-project tasks; watch items whose Owner doesn't resolve to a rendered OS),
// then navigation links. Counts surface what the OS-fold dropped so it isn't
// silent; both shrink as Cowork assigns Project/Owner relations.
function buildFooter_(orphanTaskCount, untaggedWatchCount) {
  const lines = ['— — —'];
  if (orphanTaskCount > 0 || untaggedWatchCount > 0) {
    lines.push(`Untagged (not shown): ${orphanTaskCount} active task(s) with no Project · ` +
               `${untaggedWatchCount} watch item(s) with no Owner — assign to surface them.`);
  }
  return lines.concat([
    '📋 Task Queue: https://www.notion.so/9b37730b881c4660a6c9825bc52b9d12',
    '⚖️ Awaiting Your Decision: https://www.notion.so/384fe043df0e81d3b23a000c89469eca',
    '📝 Decision Log: https://www.notion.so/f82b11e46426454e898f57ca2107288f',
    '📊 Strategic Watch List: https://www.notion.so/8f8831cdded04ccca71d6c7caf978e43',
    '🏠 Life OS Root: https://www.notion.so/79707db5214b45059bde4c755f862281',
  ]).join('\n');
}

// =====================================================================
// Build HTML body — HTML-escape each line, linkify URLs into <a href>, then
// numeric-entity-encode non-ASCII (emoji survive GmailApp transit as &#NNNN;).
// Monospace pre-wrap <div> preserves the terminal look without <pre> (a spam
// trigger).
// =====================================================================
function buildHtmlBody_(plainText) {
  const source = (plainText == null) ? '' : String(plainText);
  const htmlLines = source.split('\n').map((line) => {
    const escaped = htmlEscape_(line);
    const linked = escaped.replace(
      /(https?:\/\/[^\s<>"']+)/g,
      '<a href="$1">$1</a>'
    );
    return toHtmlEntities_(linked);
  });
  return (
    '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"></head>' +
    '<body><div style="font-family: ui-monospace, SFMono-Regular, Menlo, ' +
    'Consolas, monospace; font-size: 13px; line-height: 1.5; ' +
    'white-space: pre-wrap;">' +
    htmlLines.join('<br>') +
    '</div></body></html>'
  );
}

function htmlEscape_(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toHtmlEntities_(s) {
  if (s === null || s === undefined) return '';
  let out = '';
  for (const ch of String(s)) {
    const cp = ch.codePointAt(0);
    out += (cp > 0x7f) ? `&#${cp};` : ch;
  }
  return out;
}
