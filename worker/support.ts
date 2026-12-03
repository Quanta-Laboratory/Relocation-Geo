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
 * Setup: Worker secret SUPPORT_BOT_TOKEN; then /admin/support picks the group
 * and registers the webhook. The group id lives in D1 (support_config).
 * Storage: D1 (binding STATS, same database as the usage counters). Tickets and
 * messages are kept so the conversation can continue; contacts are only what the
 * visitor typed in the form.
 */

import { record, type StatsEnv } from "./stats";

export interface SupportEnv extends StatsEnv {
  SUPPORT_BOT_TOKEN?: string;
  /** Local testing only: Telegram API base URL and forced "open"/"closed" hours. */
  SUPPORT_TG_API?: string;
  SUPPORT_HOURS?: string;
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

/** Send long text to a topic, split at Telegram's 4096-char limit. */
async function post(env: SupportEnv, chatId: string, topicId: number, text: string) {
  for (let i = 0; i < text.length; i += 3900) {
    await tg(env, "sendMessage", { chat_id: chatId, message_thread_id: topicId, text: text.slice(i, i + 3900),
      parse_mode: "HTML", disable_web_page_preview: true });
  }
}

const LANG_FLAG: Record<string, string> = { en: "🇬🇧", ru: "🇷🇺", uk: "🇺🇦", ka: "🇬🇪", de: "🇩🇪", fr: "🇫🇷", he: "🇮🇱" };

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
      let configured = !!env.SUPPORT_BOT_TOKEN && !!(await getConfig(env, "chat_id"));
      if (!configured && env.SUPPORT_BOT_TOKEN) configured = await autoConnect(env, url.origin);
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
    try { body = JSON.parse((await request.text()).slice(0, 40000)); } catch { return json({ error: "bad_request" }, 400); }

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

  const head = [
    mode === "live" ? "💬 <b>Live chat request</b> — the visitor is waiting in the widget. Reply in this topic." :
      "📩 <b>Request outside working hours</b> — contact the visitor, or reply here (they will see it when they reopen the widget).",
    `🌐 https://relocation.ge${html(page)} · ${lang.toUpperCase()}`,
    ...(contact ? contactLines(contact) : []),
    ...(note ? [`📝 ${html(note)}`] : []),
    "", "Commands: /close — end the chat.",
  ].join("\n");
  await post(env, chatId, topic.message_thread_id, head);
  if (transcript.length) {
    const text = transcript.map((m: any) => `${m.role === "user" ? "👤" : "🤖"} ${html(m.content.slice(0, 1500))}`).join("\n\n");
    await post(env, chatId, topic.message_thread_id, `<b>Conversation with the AI assistant:</b>\n\n${text}`);
  }
  await record(env, lang, contact ? ["handoff", "lead"] : ["handoff"]);
  return json({ id, token, mode });
}

// ------------------------------------------------------------------ webhook
async function webhook(request: Request, env: SupportEnv): Promise<Response> {
  const got = request.headers.get("x-telegram-bot-api-secret-token") || "";
  if (!same(got, await webhookSecret(env))) return new Response("forbidden", { status: 403 });
  const update = (await request.json().catch(() => null)) as any;
  const m = update?.message;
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

// ------------------------------------------------------------------ automatic setup
/**
 * Connect the support group without the admin page: when the bot token is set
 * but no group is connected, look at the bot's recent updates (at most once a
 * minute) and connect automatically if there is exactly one supergroup with
 * Topics on where the bot is an admin allowed to manage topics.
 */
async function autoConnect(env: SupportEnv, origin: string): Promise<boolean> {
  const last = Number(await getConfig(env, "last_scan")) || 0;
  if (Date.now() - last < 60_000) return false;
  await setConfig(env, "last_scan", String(Date.now()));
  try {
    const me = await tg(env, "getMe", {});
    await tg(env, "deleteWebhook", {});
    const ups = ((await tg(env, "getUpdates", { allowed_updates: ["message", "my_chat_member"], limit: 100 })) || []) as any[];
    const groups = new Map<string, any>();
    for (const u of ups) {
      const c = u.message?.chat || u.my_chat_member?.chat;
      if (c?.type === "supergroup" && c.is_forum) groups.set(String(c.id), c);
    }
    const ok: string[] = [];
    for (const id of groups.keys()) {
      const m = await tg(env, "getChatMember", { chat_id: id, user_id: me.id }).catch(() => null);
      if (m && (m.status === "creator" || (m.status === "administrator" && m.can_manage_topics))) ok.push(id);
    }
    await setConfig(env, "scan_result", JSON.stringify({ at: new Date().toISOString(), forums: [...groups.keys()], usable: ok }));
    if (ok.length !== 1) return false;
    await tg(env, "setWebhook", { url: `${origin}/api/support/telegram`, secret_token: await webhookSecret(env), allowed_updates: ["message"] });
    await setConfig(env, "chat_id", ok[0]);
    await tg(env, "sendMessage", { chat_id: ok[0], text: "✅ relocation.ge support is connected. New requests from the site widget will open topics here." }).catch(() => {});
    return true;
  } catch (e) {
    await setConfig(env, "scan_result", JSON.stringify({ at: new Date().toISOString(), error: (e as Error).message })).catch(() => {});
    return false;
  }
}

// ------------------------------------------------------------------ admin setup page
export async function supportAdmin(request: Request, env: SupportEnv, origin: string): Promise<{ title: string; body: string }> {
  const msgs: string[] = [];
  const url = new URL(request.url);
  if (!env.SUPPORT_BOT_TOKEN) {
    return { title: "Support setup", body: `<h1>Support setup</h1><div class="card"><p>The Worker secret <code>SUPPORT_BOT_TOKEN</code> is not set.</p>
<p>Cloudflare → Workers &amp; Pages → <b>relocation1v</b> → Settings → Variables and Secrets → Add → type <b>Secret</b>, name <code>SUPPORT_BOT_TOKEN</code>, value = the token from @BotFather. Then reload this page.</p></div>` };
  }
  const me = await tg(env, "getMe", {}).catch((e: Error) => { msgs.push(html(e.message)); return null; });

  if (request.method === "POST") {
    const form = await request.formData();
    const chat = String(form.get("chat_id") || "");
    if (/^-100\d{5,20}$/.test(chat)) {
      try {
        await tg(env, "setWebhook", { url: `${origin}/api/support/telegram`, secret_token: await webhookSecret(env),
          allowed_updates: ["message"], drop_pending_updates: true });
        await setConfig(env, "chat_id", chat);
        await tg(env, "sendMessage", { chat_id: chat, text: "✅ relocation.ge support is connected. New requests from the site widget will open topics here." });
        msgs.push("✅ Connected. A test message was sent to the group.");
      } catch (e) { msgs.push("⚠️ " + html((e as Error).message)); }
    }
  }

  const current = await getConfig(env, "chat_id");
  let candidates: { id: string; title: string; forum: boolean }[] = [];
  if (url.searchParams.has("find") || !current) {
    // getUpdates only works without a webhook; it is set again when a group is chosen.
    await tg(env, "deleteWebhook", {}).catch(() => {});
    const ups = ((await tg(env, "getUpdates", { allowed_updates: ["message", "my_chat_member"], limit: 100 }).catch(() => [])) || []) as any[];
    const seen = new Map<string, { id: string; title: string; forum: boolean }>();
    for (const u of ups) {
      const c = u.message?.chat || u.my_chat_member?.chat;
      if (c && (c.type === "supergroup" || c.type === "group")) seen.set(String(c.id), { id: String(c.id), title: c.title || String(c.id), forum: !!c.is_forum });
    }
    candidates = [...seen.values()];
    if (current) { // put the webhook back if we only looked
      await tg(env, "setWebhook", { url: `${origin}/api/support/telegram`, secret_token: await webhookSecret(env), allowed_updates: ["message"] }).catch(() => {});
    }
  }
  const hook = await tg(env, "getWebhookInfo", {}).catch(() => null);

  const list = candidates.length ? candidates.map((c) => `<form method="post" action="/admin/support" class="row" style="margin:8px 0">
<input type="hidden" name="chat_id" value="${html(c.id)}"><b>${html(c.title)}</b> <span class="muted">${html(c.id)}${c.forum ? " · topics on" : " · ⚠️ topics OFF"}</span>
<button ${c.forum && c.id.startsWith("-100") ? "" : "disabled"}>Use this group</button></form>`).join("")
    : `<p class="muted">No groups found. Add the bot to the group as an admin, enable Topics, write any message in the group, then press “Find groups”.</p>`;

  return {
    title: "Support setup",
    body: `<h1>Support setup</h1>
${msgs.map((m) => `<div class="card">${m}</div>`).join("")}
<div class="card">
<p>Bot: <b>${me ? "@" + html(me.username) : "—"}</b></p>
<p>Support group: <b>${current ? html(current) : "not connected"}</b></p>
<p>Webhook: ${hook?.url ? "✅ " + html(hook.url) : "❌ not set"}${hook?.last_error_message ? ` · last error: ${html(hook.last_error_message)}` : ""}</p>
<p>Working hours: Mon–Fri ${HOURS.from}:00–${HOURS.to}:00 (${HOURS.tz}) · now: <b>${isWorkingTime(new Date(), env) ? "open — live chat" : "closed — contact form"}</b></p>
</div>
<h2>Choose the support group</h2>
<div class="card">${list}<p><a href="/admin/support?find=1">Find groups</a></p></div>
<p><a href="/admin/analytics">← Analytics</a></p>`,
  };
}
