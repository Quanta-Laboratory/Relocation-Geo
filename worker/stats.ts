/**
 * Anonymous usage counters for the site assistant, kept in D1 (binding STATS,
 * database "relocation-stats"). Only daily totals are stored — no message text,
 * IPs, cookies or ids — so no consent is needed and the numbers are complete,
 * unlike GA4 events which only arrive from visitors who accepted cookies.
 *
 *   assistant_daily(day, lang, event, n)   event: open | chat | message | error | handoff | lead
 *   assistant_pages(day, page, n)          page where a new chat started
 */

export interface StatsEnv {
  STATS?: D1Database;
}

export type AssistantEvent = "open" | "chat" | "message" | "error" | "handoff" | "lead";

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS assistant_daily (day TEXT NOT NULL, lang TEXT NOT NULL, event TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, lang, event))",
  "CREATE TABLE IF NOT EXISTS assistant_pages (day TEXT NOT NULL, page TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, page))",
  `CREATE TABLE IF NOT EXISTS api_usage (day TEXT NOT NULL, feature TEXT NOT NULL, model TEXT NOT NULL,
     calls INTEGER NOT NULL DEFAULT 0, input INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0,
     cache_read INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, searches INTEGER NOT NULL DEFAULT 0,
     usd_micros INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, feature, model))`,
];
// Only a boolean survives between requests: Workers forbid awaiting a promise
// created by an earlier request.
let schemaReady = false;
async function ensure(db: D1Database) {
  if (!schemaReady) { await db.batch(SCHEMA.map((s) => db.prepare(s))); schemaReady = true; }
}

const today = () => new Date().toISOString().slice(0, 10);

/** Count events. Never throws: statistics must not break the chat. */
export async function record(env: StatsEnv, lang: string, events: AssistantEvent[], page?: string): Promise<void> {
  const db = env.STATS;
  if (!db || !events.length) return;
  try {
    await ensure(db);
    const day = today();
    const stmts = events.map((e) =>
      db.prepare("INSERT INTO assistant_daily (day, lang, event, n) VALUES (?1, ?2, ?3, 1) ON CONFLICT (day, lang, event) DO UPDATE SET n = n + 1")
        .bind(day, lang, e));
    if (page && events.includes("chat")) {
      const clean = page.split(/[?#]/)[0].slice(0, 200) || "/";
      stmts.push(db.prepare("INSERT INTO assistant_pages (day, page, n) VALUES (?1, ?2, 1) ON CONFLICT (day, page) DO UPDATE SET n = n + 1").bind(day, clean));
    }
    await db.batch(stmts);
  } catch (e) {
    console.error("stats.record failed", e);
  }
}

// ------------------------------------------------------------------ Claude API cost
/**
 * USD per million tokens (Anthropic list prices, checked 3 Dec 2026:
 * platform.claude.com/docs/en/about-claude/pricing). Cache writes are the 5-minute
 * kind. Cost is computed when the call is made, so later price changes don't
 * rewrite history. Update this table when prices or models change.
 */
const PRICES: Record<string, { input: number; write: number; read: number; output: number }> = {
  "claude-sonnet-4-6": { input: 3, write: 3.75, read: 0.3, output: 15 },
  "claude-haiku-4-5": { input: 1, write: 1.25, read: 0.1, output: 5 },
};
const WEB_SEARCH_USD = 0.01; // $10 per 1,000 searches

function priceFor(model: string) {
  const key = Object.keys(PRICES).find((k) => model.startsWith(k));
  return key ? PRICES[key] : PRICES["claude-sonnet-4-6"]; // unknown model: assume the dearer one
}

export interface Usage {
  input_tokens?: number; output_tokens?: number;
  cache_creation_input_tokens?: number; cache_read_input_tokens?: number;
  server_tool_use?: { web_search_requests?: number };
}

/** Record one Anthropic API response's usage. Never throws. */
export async function recordUsage(env: StatsEnv, feature: string, model: string, u: Usage | undefined): Promise<void> {
  const db = env.STATS;
  if (!db || !u) return;
  try {
    await ensure(db);
    const p = priceFor(model);
    const input = u.input_tokens || 0, write = u.cache_creation_input_tokens || 0, read = u.cache_read_input_tokens || 0;
    const output = u.output_tokens || 0, searches = u.server_tool_use?.web_search_requests || 0;
    const usd = (input * p.input + write * p.write + read * p.read + output * p.output) / 1e6 + searches * WEB_SEARCH_USD;
    await db.prepare(`INSERT INTO api_usage (day, feature, model, calls, input, cache_write, cache_read, output, searches, usd_micros)
      VALUES (?1, ?2, ?3, 1, ?4, ?5, ?6, ?7, ?8, ?9)
      ON CONFLICT (day, feature, model) DO UPDATE SET calls = calls + 1, input = input + ?4, cache_write = cache_write + ?5,
        cache_read = cache_read + ?6, output = output + ?7, searches = searches + ?8, usd_micros = usd_micros + ?9`)
      .bind(today(), feature, model, input, write, read, output, searches, Math.round(usd * 1e6)).run();
  } catch (e) {
    console.error("stats.recordUsage failed", e);
  }
}

/** POST /api/chat/event {event:"open", lang} — sent by the widget when it is opened. */
export async function handleChatEvent(request: Request, env: StatsEnv, langs: Record<string, unknown>): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  let body: any = null;
  try { body = JSON.parse((await request.text()).slice(0, 500)); } catch { /* ignore */ }
  const lang = typeof body?.lang === "string" && langs[body.lang] ? body.lang : "en";
  if (body?.event === "open") await record(env, lang, ["open"]);
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

/** Totals, per-day series, per-language and top pages for [start, end] (YYYY-MM-DD, inclusive). */
export async function assistantStats(env: StatsEnv, start: string, end: string, prevStart: string, prevEnd: string) {
  const db = env.STATS;
  if (!db) return null;
  await ensure(db);
  const [cur, prev, daily, langs, pages, now, costCur, costPrev, costDaily, costToday] = await db.batch([
    db.prepare("SELECT event, SUM(n) AS n FROM assistant_daily WHERE day BETWEEN ?1 AND ?2 GROUP BY event").bind(start, end),
    db.prepare("SELECT event, SUM(n) AS n FROM assistant_daily WHERE day BETWEEN ?1 AND ?2 GROUP BY event").bind(prevStart, prevEnd),
    db.prepare("SELECT day, event, SUM(n) AS n FROM assistant_daily WHERE day BETWEEN ?1 AND ?2 GROUP BY day, event ORDER BY day").bind(start, end),
    db.prepare("SELECT lang, SUM(CASE WHEN event='chat' THEN n ELSE 0 END) AS chats, SUM(CASE WHEN event='message' THEN n ELSE 0 END) AS messages FROM assistant_daily WHERE day BETWEEN ?1 AND ?2 GROUP BY lang ORDER BY messages DESC").bind(start, end),
    db.prepare("SELECT page, SUM(n) AS n FROM assistant_pages WHERE day BETWEEN ?1 AND ?2 GROUP BY page ORDER BY n DESC LIMIT 10").bind(start, end),
    // Periods end yesterday (like GA4); today's running totals are shown separately.
    db.prepare("SELECT event, SUM(n) AS n FROM assistant_daily WHERE day = ?1 GROUP BY event").bind(today()),
    db.prepare("SELECT feature, model, SUM(calls) AS calls, SUM(input) AS input, SUM(cache_write) AS cache_write, SUM(cache_read) AS cache_read, SUM(output) AS output, SUM(usd_micros) AS usd_micros FROM api_usage WHERE day BETWEEN ?1 AND ?2 GROUP BY feature, model ORDER BY usd_micros DESC").bind(start, end),
    db.prepare("SELECT SUM(usd_micros) AS usd_micros FROM api_usage WHERE day BETWEEN ?1 AND ?2").bind(prevStart, prevEnd),
    db.prepare("SELECT day, SUM(usd_micros) AS usd_micros FROM api_usage WHERE day BETWEEN ?1 AND ?2 GROUP BY day").bind(start, end),
    db.prepare("SELECT SUM(usd_micros) AS usd_micros, SUM(calls) AS calls FROM api_usage WHERE day = ?1").bind(today()),
  ]);
  const costByDay: Record<string, number> = {};
  for (const r of costDaily.results as { day: string; usd_micros: number }[]) costByDay[r.day] = r.usd_micros / 1e6;
  const costRows = costCur.results as { feature: string; model: string; calls: number; input: number; cache_write: number; cache_read: number; output: number; usd_micros: number }[];
  const totals = (r: D1Result) => Object.fromEntries((r.results as { event: string; n: number }[]).map((x) => [x.event, x.n]));
  // One row per calendar day so the chart shows gaps as zeros.
  const byDay: Record<string, Record<string, number>> = {};
  for (const r of daily.results as { day: string; event: string; n: number }[]) (byDay[r.day] ??= {})[r.event] = r.n;
  const days = [];
  for (let d = start; d <= end; d = new Date(Date.parse(`${d}T00:00:00Z`) + 864e5).toISOString().slice(0, 10)) {
    const v = byDay[d] || {};
    days.push({ date: d, open: v.open || 0, chat: v.chat || 0, message: v.message || 0, usd: costByDay[d] || 0 });
  }
  return {
    cur: totals(cur), prev: totals(prev), today: totals(now), days,
    langs: langs.results as { lang: string; chats: number; messages: number }[],
    pages: pages.results as { page: string; n: number }[],
    cost: {
      usd: costRows.reduce((a, r) => a + r.usd_micros, 0) / 1e6,
      prevUsd: ((costPrev.results[0] as any)?.usd_micros || 0) / 1e6,
      todayUsd: ((costToday.results[0] as any)?.usd_micros || 0) / 1e6,
      todayCalls: (costToday.results[0] as any)?.calls || 0,
      rows: costRows.map((r) => ({ ...r, usd: r.usd_micros / 1e6 })),
    },
  };
}
