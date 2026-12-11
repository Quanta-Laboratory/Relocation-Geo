/**
 * Human hand-off for the site assistant → a Telegram support group.
 *
 * Every hand-off becomes a "ticket" and its own forum topic in the support group
 * (a Telegram supergroup with Topics enabled; the support bot is an admin with
 * "Manage topics"). The topic gets the page, language, contact details and the
 * whole AI conversation, so the operator has the context.
 *
 *   Working hours (Mon–Fri 10:00–18:00 Asia/Tbilisi): live chat. Visitor
 *   messages go to the topic; operator replies in the topic come back to the
 *   widget (it polls /api/support/poll).
 *   Outside working hours: the widget asks for an email plus, optionally, a
 *   Telegram username or a WhatsApp number; the topic is the lead. Operators can
 *   still reply in the topic — the visitor sees it next time they open the widget.
 *
 * Operator commands inside a topic: /close — ends the chat for the visitor.
 *
 * Endpoints
 *   GET  /api/support/status                → { configured, open, country }
 *   POST /api/support/start                 → { id, token, mode }
 *   POST /api/support/send   {id,token,text}
 *   POST /api/support/contact {id,token,email,tg?,wa?}
 *   GET  /api/support/poll?id&token&after   → { messages, status }
 *   POST /api/support/telegram              ← Telegram webhook (secret header)
 *   GET/POST /admin/support                 → setup page (admin session)
 *
 * Setup: Worker secret SUPPORT_BOT_TOKEN; /admin/support registers the webhook
 * and shows a code; sending `/connect <code>` in the group connects it. The
 * group id lives in D1 (support_config).
 * Storage: D1 (binding STATS, same database as the usage counters). Tickets and
 * messages are kept so the conversation can continue; contacts are only what the
 * visitor typed in the form.
 */

import { record, recordUsage, type StatsEnv } from "./stats";

export interface SupportEnv extends StatsEnv {
  SUPPORT_BOT_TOKEN?: string;
  /** Local testing only: Telegram API base URL and forced "open"/"closed" hours. */
  SUPPORT_TG_API?: string;
  SUPPORT_HOURS?: string;
  SUPPORT_LLM_API?: string;
  ANTHROPIC_API_KEY?: string;
  ADMIN_SECRET?: string;
  CHAT_LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

// ------------------------------------------------------------------ hours
export const HOURS = { tz: "Asia/Tbilisi", utcOffset: 4, days: [1, 2, 3, 4, 5], from: 10, to: 18 };

export function isWorkingTime(now = new Date(), env?: { SUPPORT_HOURS?: string }): boolean {
  if (env?.SUPPORT_HOURS === "open") return true;
  if (env?.SUPPORT_HOURS === "closed") return false;
  const local = new Date(now.getTime() + HOURS.utcOffset * 3600e3); // Georgia has no DST
  const day = local.getUTCDay(), hour = local.getUTCHours();
  return HOURS.days.includes(day) && hour >= HOURS.from && hour < HOURS.to;
}

// ------------------------------------------------------------------ storage
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS support_config (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  `CREATE TABLE IF NOT EXISTS support_tickets (
     id TEXT PRIMARY KEY, token TEXT NOT NULL, created INTEGER NOT NULL, lang TEXT NOT NULL, page TEXT,
     mode TEXT NOT NULL, chat_id TEXT, topic_id INTEGER, email TEXT, tg TEXT, wa TEXT, status TEXT NOT NULL DEFAULT 'open')`,
  "CREATE INDEX IF NOT EXISTS support_tickets_topic ON support_tickets (chat_id, topic_id)",
  `CREATE TABLE IF NOT EXISTS support_messages (
     id INTEGER PRIMARY KEY AUTOINCREMENT, ticket TEXT NOT NULL, from_op INTEGER NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL)`,
  "CREATE INDEX IF NOT EXISTS support_messages_ticket ON support_messages (ticket, id)",
];
// Only a boolean survives between requests: Workers forbid awaiting a promise
// created by an earlier request.
let schemaReady = false;
async function ensure(env: SupportEnv): Promise<D1Database> {
  if (!env.STATS) throw new Error("D1 binding STATS missing");
  const d = env.STATS;
  if (!schemaReady) { await d.batch(SCHEMA.map((s) => d.prepare(s))); schemaReady = true; }
  return d;
}

async function getConfig(env: SupportEnv, key: string): Promise<string | null> {
  const d = await ensure(env);
  const r = await d.prepare("SELECT value FROM support_config WHERE key = ?1").bind(key).first<{ value: string }>();
  return r?.value ?? null;
}
async function setConfig(env: SupportEnv, key: string, value: string) {
  const d = await ensure(env);
  await d.prepare("INSERT INTO support_config (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2").bind(key, value).run();
}

type Ticket = { id: string; token: string; created: number; lang: string; page: string | null; mode: string;
  chat_id: string | null; topic_id: number | null; email: string | null; tg: string | null; wa: string | null; status: string };

async function ticketFor(env: SupportEnv, id: unknown, token: unknown): Promise<Ticket | null> {
  if (typeof id !== "string" || typeof token !== "string" || id.length > 40 || token.length > 80) return null;
  const d = await ensure(env);
  const t = await d.prepare("SELECT * FROM support_tickets WHERE id = ?1").bind(id).first<Ticket>();
  return t && same(t.token, token) ? t : null;
}

// ------------------------------------------------------------------ helpers
const enc = new TextEncoder();
function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function rand(bytes: number) { return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join(""); }
async function webhookSecret(env: SupportEnv) {
  const key = env.ADMIN_SECRET || env.ANTHROPIC_API_KEY || env.SUPPORT_BOT_TOKEN || "";
  const h = await crypto.subtle.digest("SHA-256", enc.encode(`relocation-support-webhook:${key}`));
  return [...new Uint8Array(h)].slice(0, 24).map((b) => b.toString(16).padStart(2, "0")).join("");
}
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });
const html = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const TG_RE = /^@?[A-Za-z][A-Za-z0-9_]{4,31}$/;
const WA_RE = /^\+[1-9]\d{6,14}$/;

/** Validate the contact form. Returns an error key or the cleaned contact. */
export function cleanContact(c: any): { error: string } | { email: string; tg: string | null; wa: string | null } {
  const email = String(c?.email || "").trim().slice(0, 254);
  if (!EMAIL_RE.test(email)) return { error: "email" };
  let tg: string | null = null, wa: string | null = null;
  if (c?.tg) {
    const v = String(c.tg).trim();
    if (!TG_RE.test(v)) return { error: "tg" };
    tg = "@" + v.replace(/^@/, "");
  }
  if (c?.wa) {
    const v = "+" + String(c.wa).replace(/[^\d]/g, "");
    if (!WA_RE.test(v)) return { error: "wa" };
    wa = v;
  }
  return { email, tg, wa };
}

// ------------------------------------------------------------------ Telegram
async function tg(env: SupportEnv, method: string, body: Record<string, unknown>): Promise<any> {
  if (!env.SUPPORT_BOT_TOKEN) throw new Error("SUPPORT_BOT_TOKEN not set");
  const r = await fetch(`${env.SUPPORT_TG_API || "https://api.telegram.org"}/bot${env.SUPPORT_BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; result?: unknown; description?: string };
  if (!j.ok) throw new Error(`Telegram ${method}: ${j.description || r.status}`);
  return j.result;
}

/** Upload a text file into a topic. */
async function sendFile(env: SupportEnv, chatId: string, topicId: number, name: string, text: string, caption: string) {
  const fd = new FormData();
  fd.append("chat_id", chatId);
  fd.append("message_thread_id", String(topicId));
  fd.append("caption", caption);
  fd.append("document", new Blob([text], { type: "text/plain;charset=utf-8" }), name);
  const r = await fetch(`${env.SUPPORT_TG_API || "https://api.telegram.org"}/bot${env.SUPPORT_BOT_TOKEN}/sendDocument`, { method: "POST", body: fd });
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; description?: string };
  if (!j.ok) throw new Error(`Telegram sendDocument: ${j.description || r.status}`);
}

/** Send long text to a topic, split at Telegram's 4096-char limit. */
async function post(env: SupportEnv, chatId: string, topicId: number, text: string) {
  for (let i = 0; i < text.length; i += 3900) {
    await tg(env, "sendMessage", { chat_id: chatId, message_thread_id: topicId, text: text.slice(i, i + 3900),
      parse_mode: "HTML", disable_web_page_preview: true });
  }
}

const LANG_FLAG: Record<string, string> = { en: "🇬🇧", ru: "🇷🇺", uk: "🇺🇦", ka: "🇬🇪", de: "🇩🇪", fr: "🇫🇷", he: "🇮🇱", zh: "🇨🇳", ja: "🇯🇵", ko: "🇰🇷", tr: "🇹🇷", ar: "🇦🇪" };

function contactLines(t: { email: string | null; tg: string | null; wa: string | null }) {
  const out: string[] = [];
  if (t.email) out.push(`✉️ ${html(t.email)}`);
  if (t.tg) out.push(`✈️ Telegram: <a href="https://t.me/${html(t.tg.slice(1))}">${html(t.tg)}</a>`);
  if (t.wa) out.push(`🟢 WhatsApp: <a href="https://wa.me/${t.wa.slice(1)}">${html(t.wa)}</a>`);
  return out;
}

// ------------------------------------------------------------------ public API
export async function handleSupport(request: Request, env: SupportEnv, url: URL, langs: Record<string, unknown>): Promise<Response> {
  const p = url.pathname;
  try {
    if (p === "/api/support/telegram") return await webhook(request, env);

    if (p === "/api/support/status") {
      const configured = !!env.SUPPORT_BOT_TOKEN && !!(await getConfig(env, "chat_id"));
      return json({ configured, open: isWorkingTime(new Date(), env), country: request.headers.get("cf-ipcountry") || null,
        hours: { from: HOURS.from, to: HOURS.to, days: HOURS.days, tz: HOURS.tz } });
    }

    if (p === "/api/support/poll") {
      const t = await ticketFor(env, url.searchParams.get("id"), url.searchParams.get("token"));
      if (!t) return json({ error: "not_found" }, 404);
      const after = Math.max(0, Number(url.searchParams.get("after")) || 0);
      const d = await ensure(env);
      const rows = await d.prepare("SELECT id, text, at FROM support_messages WHERE ticket = ?1 AND from_op = 1 AND id > ?2 ORDER BY id LIMIT 50")
        .bind(t.id, after).all<{ id: number; text: string; at: number }>();
      return json({ messages: rows.results, status: t.status });
    }

    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const ip = request.headers.get("cf-connecting-ip") || "unknown";
    if (env.CHAT_LIMITER) {
      const { success } = await env.CHAT_LIMITER.limit({ key: "support:" + ip });
      if (!success) return json({ error: "rate_limited" }, 429);
    }
    let body: any;
    try { body = JSON.parse((await request.text()).slice(0, 200000)); } catch { return json({ error: "bad_request" }, 400); }

    const chatId = await getConfig(env, "chat_id");
    if (!env.SUPPORT_BOT_TOKEN || !chatId) return json({ error: "unavailable" }, 503);

    if (p === "/api/support/start") return await start(env, chatId, body, langs);

    const t = await ticketFor(env, body?.id, body?.token);
    if (!t || !t.topic_id) return json({ error: "not_found" }, 404);
    const cid = t.chat_id || chatId; // the group the ticket's topic lives in

    if (p === "/api/support/send") {
      const text = String(body?.text || "").trim().slice(0, 2000);
      if (!text) return json({ error: "bad_request" }, 400);
      if (t.status === "closed") { // visitor wrote after /close: reopen
        await (await ensure(env)).prepare("UPDATE support_tickets SET status = 'open' WHERE id = ?1").bind(t.id).run();
        await tg(env, "reopenForumTopic", { chat_id: cid, message_thread_id: t.topic_id }).catch(() => {});
      }
      await (await ensure(env)).prepare("INSERT INTO support_messages (ticket, from_op, text, at) VALUES (?1, 0, ?2, ?3)").bind(t.id, text, Date.now()).run();
      await post(env, cid, t.topic_id, `👤 ${html(text)}`);
      return json({ ok: true });
    }

    if (p === "/api/support/contact") {
      const c = cleanContact(body);
      if ("error" in c) return json({ error: "invalid_" + c.error }, 400);
      await (await ensure(env)).prepare("UPDATE support_tickets SET email = ?2, tg = ?3, wa = ?4 WHERE id = ?1").bind(t.id, c.email, c.tg, c.wa).run();
      await post(env, cid, t.topic_id, ["📇 <b>Visitor left a contact</b>", ...contactLines(c)].join("\n"));
      await record(env, t.lang, ["lead"]);
      return json({ ok: true });
    }

    if (p === "/api/support/end") {
      await (await ensure(env)).prepare("UPDATE support_tickets SET status = 'closed' WHERE id = ?1").bind(t.id).run();
      await post(env, cid, t.topic_id, "ℹ️ The visitor went back to the AI assistant.");
      return json({ ok: true });
    }
    return json({ error: "not_found" }, 404);
  } catch (e) {
    console.error("support failed", e);
    return json({ error: "unavailable" }, 503);
  }
}

async function start(env: SupportEnv, chatId: string, body: any, langs: Record<string, unknown>): Promise<Response> {
  const lang = typeof body?.lang === "string" && langs[body.lang] ? body.lang : "en";
  const page = typeof body?.page === "string" ? body.page.split(/[?#]/)[0].slice(0, 200) : "";
  const open = isWorkingTime(new Date(), env);
  let contact: { email: string; tg: string | null; wa: string | null } | null = null;
  if (body?.contact) {
    const c = cleanContact(body.contact);
    if ("error" in c) return json({ error: "invalid_" + c.error }, 400);
    contact = c;
  } else if (!open) {
    return json({ error: "contact_required" }, 400);
  }
  const note = String(body?.note || "").trim().slice(0, 2000);
  const transcript = (Array.isArray(body?.transcript) ? body.transcript : [])
    .filter((m: any) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-30);

  const id = rand(6), token = rand(18), mode = open ? "live" : "offline";
  const local = new Date(Date.now() + HOURS.utcOffset * 3600e3).toISOString().slice(5, 16).replace("T", " ");
  const slug = page.replace(/^\/[a-z]{2}\//, "").replace(/\/$/, "") || "home";
  const name = `${mode === "live" ? "💬" : "📩"} ${LANG_FLAG[lang] || ""} ${slug}`.slice(0, 120 - 12) + ` · ${local}`;
  const topic = (await tg(env, "createForumTopic", { chat_id: chatId, name, icon_color: mode === "live" ? 0xff93b2 : 0x6fb9f0 })) as { message_thread_id: number };

  const d = await ensure(env);
  await d.prepare("INSERT INTO support_tickets (id, token, created, lang, page, mode, chat_id, topic_id, email, tg, wa) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)")
    .bind(id, token, Date.now(), lang, page, mode, chatId, topic.message_thread_id, contact?.email ?? null, contact?.tg ?? null, contact?.wa ?? null).run();

  const summary = (transcript.length || note) ? await summarize(env, transcript, note, lang) : null;
  const head = [
    mode === "live" ? "💬 <b>Live chat request</b> — the visitor is waiting in the widget. Reply in this topic." :
      "📩 <b>Request outside working hours</b> — contact the visitor, or reply here (they will see it when they reopen the widget).",
    `🌐 https://relocation.ge${html(page)} · ${lang.toUpperCase()}`,
    ...(contact ? contactLines(contact) : []),
    ...(note ? [`📝 ${html(note)}`] : []),
    ...(summary ? ["", "🧾 <b>Summary</b>", summary] : []),
    "", "Commands: /close — end the chat.",
  ].join("\n");
  await post(env, chatId, topic.message_thread_id, head);
  if (transcript.length) {
    // Full conversation as one text file, so the topic stays short.
    const when = new Date(Date.now() + HOURS.utcOffset * 3600e3).toISOString().slice(0, 16).replace("T", " ");
    const text = [`relocation.ge — conversation with the AI assistant`, `Page: https://relocation.ge${page}`, `Language: ${lang}`, `Time: ${when} (Tbilisi)`, "",
      ...transcript.map((m: any) => `${m.role === "user" ? "VISITOR" : "AI ASSISTANT"}:\n${m.content}\n`)].join("\n");
    await sendFile(env, chatId, topic.message_thread_id, `conversation-${id}.txt`, text, `💬 Full conversation with the AI assistant (${transcript.length} messages)`)
      .catch(async () => { // fall back to a plain message if the upload fails
        const short = transcript.slice(-6).map((m: any) => `${m.role === "user" ? "👤" : "🤖"} ${html(m.content.slice(0, 500))}`).join("\n\n");
        await post(env, chatId, topic.message_thread_id, `<b>Last messages with the AI assistant:</b>\n\n${short}`);
      });
  }
  await record(env, lang, contact ? ["handoff", "lead"] : ["handoff"]);
  return json({ id, token, mode });
}

// ------------------------------------------------------------------ summary
/**
 * A short English brief for the specialist who takes the chat, so they don't
 * have to read the whole AI conversation. Haiku, ~2 s; on any failure the topic
 * simply has no summary (the full conversation is still posted).
 */
async function summarize(env: SupportEnv, transcript: { role: string; content: string }[], note: string, lang: string): Promise<string | null> {
  if (!env.ANTHROPIC_API_KEY) return null;
  const convo = transcript.map((m) => `${m.role === "user" ? "VISITOR" : "AI ASSISTANT"}: ${m.content.slice(0, 2000)}`).join("\n\n");
  const prompt = `A visitor of relocation.ge (relocation to Georgia: visas, residence permits, IE registration, taxes, banking) asked to talk to a person. Write a brief for the specialist who will take over.

Visitor's language: ${lang}
${note ? `Visitor's note: ${note}\n` : ""}
Conversation with the AI assistant:
${convo || "(none)"}

Write in English, plain text, no markdown, max ~90 words, exactly these lines (omit a line if unknown):
Need: <what the visitor wants, one sentence>
Situation: <facts they gave: citizenship, where they are, status in Georgia, business, dates, amounts>
Already answered by AI: <key points the AI told them, one short sentence>
Open questions: <what still needs a human answer>
Suggested next step: <one concrete action for the specialist>
Do not invent facts.`;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    const r = await fetch(`${env.SUPPORT_LLM_API || "https://api.anthropic.com"}/v1/messages`, {
      method: "POST", signal: ctrl.signal,
      headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: "claude-haiku-4-5-20251001", max_tokens: 400, messages: [{ role: "user", content: prompt }] }),
    });
    clearTimeout(timer);
    if (!r.ok) return null;
    const j = (await r.json()) as { content?: { type: string; text?: string }[]; usage?: any };
    await recordUsage(env, "support-summary", "claude-haiku-4-5-20251001", j.usage);
    const text = (j.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    if (!text) return null;
    // Bold the field labels.
    return html(text.slice(0, 1500)).replace(/^(Need|Situation|Already answered by AI|Open questions|Suggested next step):/gm, "<b>$1:</b>");
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ webhook
async function webhook(request: Request, env: SupportEnv): Promise<Response> {
  const got = request.headers.get("x-telegram-bot-api-secret-token") || "";
  if (!same(got, await webhookSecret(env))) return new Response("forbidden", { status: 403 });
  const update = (await request.json().catch(() => null)) as any;
  const m = update?.message;
  if (m && /^\/connect(@\w+)?(\s|$)/.test(String(m.text || ""))) { await connectCommand(env, m); return new Response("ok"); }
  const chatId = await getConfig(env, "chat_id");
  if (!m || !chatId || String(m.chat?.id) !== chatId || !m.message_thread_id || m.from?.is_bot) return new Response("ok");
  const d = await ensure(env);
  const t = await d.prepare("SELECT * FROM support_tickets WHERE chat_id = ?1 AND topic_id = ?2").bind(chatId, m.message_thread_id).first<Ticket>();
  if (!t) return new Response("ok");

  const text = String(m.text || m.caption || "").trim();
  if (/^\/close(@\w+)?$/.test(text)) {
    await d.prepare("UPDATE support_tickets SET status = 'closed' WHERE id = ?1").bind(t.id).run();
    await d.prepare("INSERT INTO support_messages (ticket, from_op, text, at) VALUES (?1, 1, ?2, ?3)").bind(t.id, "__closed__", Date.now()).run();
    await tg(env, "sendMessage", { chat_id: chatId, message_thread_id: t.topic_id, text: "✅ Chat closed. The visitor can still write again." }).catch(() => {});
    await tg(env, "closeForumTopic", { chat_id: chatId, message_thread_id: t.topic_id }).catch(() => {});
    return new Response("ok");
  }
  if (text.startsWith("/")) return new Response("ok"); // other commands are not relayed
  if (!text) {
    await tg(env, "sendMessage", { chat_id: chatId, message_thread_id: t.topic_id, reply_to_message_id: m.message_id,
      text: "⚠️ Only text reaches the visitor. Please describe the file or send a link." }).catch(() => {});
    return new Response("ok");
  }
  await d.prepare("INSERT INTO support_messages (ticket, from_op, text, at) VALUES (?1, 1, ?2, ?3)").bind(t.id, text.slice(0, 4000), Date.now()).run();
  if (t.status === "closed") await d.prepare("UPDATE support_tickets SET status = 'open' WHERE id = ?1").bind(t.id).run();
  return new Response("ok");
}

// ------------------------------------------------------------------ connecting the group
/**
 * The group is connected by a command sent in it: `/connect 123456`, where the
 * code is shown on /admin/support (changes every hour, so only an admin can
 * connect a group). This works through the webhook, so it does not depend on
 * the bot having seen earlier messages (getUpdates only keeps 24 h and misses
 * messages sent before the bot became an admin).
 */
async function connectCode(env: SupportEnv, hourOffset = 0) {
  const hour = Math.floor(Date.now() / 3600e3) + hourOffset;
  const h = await crypto.subtle.digest("SHA-256", enc.encode(`relocation-support-connect:${await webhookSecret(env)}:${hour}`));
  const n = new DataView(h).getUint32(0) % 1_000_000;
  return String(n).padStart(6, "0");
}

async function reply(env: SupportEnv, m: any, text: string) {
  await tg(env, "sendMessage", { chat_id: m.chat.id, ...(m.message_thread_id ? { message_thread_id: m.message_thread_id } : {}),
    reply_to_message_id: m.message_id, text }).catch(() => {});
}

async function connectCommand(env: SupportEnv, m: any) {
  const code = String(m.text).trim().split(/\s+/)[1] || "";
  const ok = /^\d{6}$/.test(code) && (same(code, await connectCode(env)) || same(code, await connectCode(env, -1)));
  if (!ok) return reply(env, m, "⚠️ Wrong or expired code. Open relocation.ge/admin/support for the current one.");
  const c = m.chat;
  if (c.type !== "supergroup" || !c.is_forum) return reply(env, m, "⚠️ Turn on Topics in the group settings, then send the command again.");
  const me = await tg(env, "getMe", {});
  const mem = await tg(env, "getChatMember", { chat_id: c.id, user_id: me.id }).catch(() => null);
  if (!mem || !(mem.status === "creator" || (mem.status === "administrator" && mem.can_manage_topics))) {
    return reply(env, m, "⚠️ Make the bot an administrator with the “Manage topics” right, then send the command again.");
  }
  await setConfig(env, "chat_id", String(c.id));
  await reply(env, m, "✅ relocation.ge support is connected. New requests from the site widget will open topics in this group.");
}

/** Register the webhook (idempotent). */
async function ensureWebhook(env: SupportEnv, origin: string) {
  await tg(env, "setWebhook", { url: `${origin}/api/support/telegram`, secret_token: await webhookSecret(env), allowed_updates: ["message"] });
}

// ------------------------------------------------------------------ admin setup page
export async function supportAdmin(request: Request, env: SupportEnv, origin: string): Promise<{ title: string; body: string }> {
  if (!env.SUPPORT_BOT_TOKEN) {
    return { title: "Support setup", body: `<h1>Support setup</h1><div class="card"><p>The Worker secret <code>SUPPORT_BOT_TOKEN</code> is not set.</p>
<p>Cloudflare → Workers &amp; Pages → <b>relocation1v</b> → Settings → Variables and Secrets → Add → type <b>Secret</b>, name <code>SUPPORT_BOT_TOKEN</code>, value = the token from @BotFather. Then reload this page.</p></div>` };
  }
  const msgs: string[] = [];
  if (request.method === "POST" && String((await request.formData()).get("action")) === "disconnect") {
    await (await ensure(env)).prepare("DELETE FROM support_config WHERE key = 'chat_id'").run();
    msgs.push("Group disconnected.");
  }
  const me = await tg(env, "getMe", {}).catch((e: Error) => { msgs.push("⚠️ Bot token: " + html(e.message)); return null; });
  if (me) await ensureWebhook(env, origin).catch((e: Error) => msgs.push("⚠️ Webhook: " + html(e.message)));
  const hook = me ? await tg(env, "getWebhookInfo", {}).catch(() => null) : null;
  const current = await getConfig(env, "chat_id");
  let title = current;
  if (current && me) { const c = await tg(env, "getChat", { chat_id: current }).catch(() => null); if (c?.title) title = `${c.title} (${current})`; }
  const code = await connectCode(env);
  const user = me ? "@" + html(me.username) : "the bot";

  const connect = `<h2>${current ? "Connect another group" : "Connect the support group"}</h2>
<div class="card"><ol>
<li>Telegram group settings → turn on <b>Topics</b>.</li>
<li>Add ${user} to the group as an <b>administrator</b> with the <b>Manage topics</b> right.</li>
<li>Send this message in the group (any topic):<br><code style="font-size:20px;user-select:all">/connect${me ? "@" + html(me.username) : ""} ${code}</code></li>
<li>The bot replies “✅ connected” — then reload this page.</li>
</ol><p class="muted">The code changes every hour.</p></div>`;

  return {
    title: "Support setup",
    body: `<h1>Support setup</h1>
${msgs.map((x) => `<div class="card">${x}</div>`).join("")}
<div class="card">
<p>Bot: <b>${me ? "@" + html(me.username) : "—"}</b></p>
<p>Support group: <b>${current ? "✅ " + html(title || "") : "not connected"}</b></p>
<p>Webhook: ${hook?.url ? "✅ set" : "❌ not set"}${hook?.last_error_message ? ` · last error: ${html(hook.last_error_message)}` : ""}</p>
<p>Working hours: Mon–Fri ${HOURS.from}:00–${HOURS.to}:00 (${HOURS.tz}) · now: <b>${isWorkingTime(new Date(), env) ? "open — live chat" : "closed — contact form"}</b></p>
${current ? `<form method="post"><input type="hidden" name="action" value="disconnect"><button class="ghost">Disconnect group</button></form>` : ""}
</div>
${connect}
<p><a href="/admin/analytics">← Analytics</a></p>`,
  };
}
