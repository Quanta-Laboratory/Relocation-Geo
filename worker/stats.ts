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
  const [cur, prev, daily, langs, pages, now] = await db.batch([
    db.prepare("SELECT event, SUM(n) AS n FROM assistant_daily WHERE day BETWEEN ?1 AND ?2 GROUP BY event").bind(start, end),
    db.prepare("SELECT event, SUM(n) AS n FROM assistant_daily WHERE day BETWEEN ?1 AND ?2 GROUP BY event").bind(prevStart, prevEnd),
    db.prepare("SELECT day, event, SUM(n) AS n FROM assistant_daily WHERE day BETWEEN ?1 AND ?2 GROUP BY day, event ORDER BY day").bind(start, end),
    db.prepare("SELECT lang, SUM(CASE WHEN event='chat' THEN n ELSE 0 END) AS chats, SUM(CASE WHEN event='message' THEN n ELSE 0 END) AS messages FROM assistant_daily WHERE day BETWEEN ?1 AND ?2 GROUP BY lang ORDER BY messages DESC").bind(start, end),
    db.prepare("SELECT page, SUM(n) AS n FROM assistant_pages WHERE day BETWEEN ?1 AND ?2 GROUP BY page ORDER BY n DESC LIMIT 10").bind(start, end),
    // Periods end yesterday (like GA4); today's running totals are shown separately.
    db.prepare("SELECT event, SUM(n) AS n FROM assistant_daily WHERE day = ?1 GROUP BY event").bind(today()),
  ]);
  const totals = (r: D1Result) => Object.fromEntries((r.results as { event: string; n: number }[]).map((x) => [x.event, x.n]));
  // One row per calendar day so the chart shows gaps as zeros.
  const byDay: Record<string, Record<string, number>> = {};
  for (const r of daily.results as { day: string; event: string; n: number }[]) (byDay[r.day] ??= {})[r.event] = r.n;
  const days = [];
  for (let d = start; d <= end; d = new Date(Date.parse(`${d}T00:00:00Z`) + 864e5).toISOString().slice(0, 10)) {
    const v = byDay[d] || {};
    days.push({ date: d, open: v.open || 0, chat: v.chat || 0, message: v.message || 0 });
  }
  return {
    cur: totals(cur), prev: totals(prev), today: totals(now), days,
    langs: langs.results as { lang: string; chats: number; messages: number }[],
    pages: pages.results as { page: string; n: number }[],
  };
}
