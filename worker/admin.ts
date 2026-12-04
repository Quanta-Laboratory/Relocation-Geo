/**
 * Admin analytics cabinet — /admin/*
 *
 *   GET  /admin, /admin/login        → email form
 *   POST /admin/login  {email}       → emails a 6-digit code (only to ADMIN_EMAILS)
 *   POST /admin/verify {email,code}  → session cookie (30 days) → /admin/analytics
 *   POST /admin/logout
 *   GET  /admin/analytics            → dashboard (needs session)
 *   GET  /admin/api/data?period=…    → JSON from GA4 + Search Console (needs session, cached 1 h)
 *
 * Nothing is stored: login codes are HMAC(email, 5-minute window) and the
 * session is an HMAC-signed cookie. Key = ADMIN_SECRET, or derived from
 * ANTHROPIC_API_KEY when that is not set. Login and verify are rate-limited per IP.
 *
 * Secrets (Worker): GA_SERVICE_ACCOUNT_JSON, GA4_PROPERTY_ID, RESEND_API_KEY,
 * optional ADMIN_EMAILS (comma list, default dev@quanta.ge), ADMIN_MAIL_FROM, GSC_SITE_URL.
 */

import { assistantStats, type StatsEnv } from "./stats";
import { supportAdmin, type SupportEnv } from "./support";

export interface AdminEnv extends StatsEnv, SupportEnv {
  ANTHROPIC_API_KEY?: string;
  ADMIN_SECRET?: string;
  ADMIN_EMAILS?: string;
  ADMIN_MAIL_FROM?: string;
  RESEND_API_KEY?: string;
  GA_SERVICE_ACCOUNT_JSON?: string;
  GA4_PROPERTY_ID?: string;
  GSC_SITE_URL?: string;
  ADMIN_LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

const COOKIE = "rg_admin";
const SESSION_DAYS = 30;
const OTP_WINDOW = 300; // seconds; a code is valid for 5–10 minutes
const enc = new TextEncoder();

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const allowed = (env: AdminEnv) =>
  (env.ADMIN_EMAILS || "dev@quanta.ge").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

// ---------------------------------------------------------------- crypto helpers

async function hmacHex(env: AdminEnv, msg: string): Promise<string> {
  const secret = env.ADMIN_SECRET || env.ANTHROPIC_API_KEY;
  if (!secret) throw new Error("ADMIN_SECRET / ANTHROPIC_API_KEY not set");
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(`relocation-admin:v1:${secret}`));
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function otp(env: AdminEnv, email: string, window: number) {
  const h = await hmacHex(env, `otp:${email}:${window}`);
  return String(parseInt(h.slice(0, 12), 16) % 1_000_000).padStart(6, "0");
}

async function makeSession(env: AdminEnv, email: string) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const body = `${btoa(email).replace(/=+$/, "")}.${exp}`;
  return `${body}.${(await hmacHex(env, `session:${body}`)).slice(0, 48)}`;
}

async function sessionEmail(env: AdminEnv, req: Request): Promise<string | null> {
  const m = (req.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return null;
  const [b64, exp, sig] = m[1].split(".");
  if (!b64 || !exp || !sig || Number(exp) < Date.now() / 1000) return null;
  const want = (await hmacHex(env, `session:${b64}.${exp}`)).slice(0, 48);
  if (!same(want, sig)) return null;
  let email: string;
  try { email = atob(b64); } catch { return null; }
  return allowed(env).includes(email) ? email : null;
}

async function limited(env: AdminEnv, req: Request, what: string) {
  if (!env.ADMIN_LIMITER) return false;
  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  return !(await env.ADMIN_LIMITER.limit({ key: `${what}:${ip}` })).success;
}

// ---------------------------------------------------------------- pages

const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
};

const BASE_CSS = `
:root{color-scheme:light;--bg:#f6f6f4;--surface:#fff;--text:#191919;--muted:#666;--line:#e4e4e0;--accent:#257de0;--good:#008a17;--bad:#c62828}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#111;--surface:#191919;--text:#efefef;--muted:#9c9c9c;--line:#2c2c2c;--accent:#338ced;--good:#0aac23;--bad:#eb6263}}
*{box-sizing:border-box}body{margin:0;font:15px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--text)}
a{color:var(--accent)}input,button,select{font:inherit}
.card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:20px}
button{background:var(--accent);color:#fff;border:0;border-radius:8px;padding:10px 16px;cursor:pointer}
button.ghost{background:none;color:var(--muted);border:1px solid var(--line)}
input{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--text)}
.muted{color:var(--muted)}`;

function page(title: string, body: string, status = 200, extra: Record<string, string> = {}) {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(title)}</title><style>${BASE_CSS}</style></head><body>${body}</body></html>`,
    { status, headers: { ...HEADERS, ...extra } },
  );
}

function loginPage(msg = "", email = "", step: "email" | "code" = "email") {
  const form = step === "email"
    ? `<form method="post" action="/admin/login"><label>Email<br><input name="email" type="email" required autofocus value="${esc(email)}"></label>
       <p><button>Send code</button></p></form>`
    : `<form method="post" action="/admin/verify"><input type="hidden" name="email" value="${esc(email)}">
       <label>Code from the email<br><input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required autofocus autocomplete="one-time-code"></label>
       <p><button>Sign in</button> <a href="/admin/login" class="muted">use another email</a></p></form>`;
  return page("Sign in — relocation.ge", `<main style="max-width:380px;margin:12vh auto;padding:0 16px">
    <div class="card"><h1 style="font-size:20px;margin:0 0 12px">relocation.ge analytics</h1>
    ${msg ? `<p>${msg}</p>` : ""}${form}</div></main>`);
}

async function sendCode(env: AdminEnv, email: string, code: string) {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: env.ADMIN_MAIL_FROM || "relocation.ge <noreply@relocation.ge>",
      to: [email],
      subject: `Your sign-in code: ${code}`,
      text: `Your code for relocation.ge analytics: ${code}\n\nIt is valid for 5–10 minutes. If you did not request it, ignore this email.`,
    }),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

// ---------------------------------------------------------------- Google APIs

let gToken: { v: string; exp: number } | null = null;

async function googleToken(env: AdminEnv): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (gToken && gToken.exp - 60 > now) return gToken.v;
  const sa = JSON.parse(env.GA_SERVICE_ACCOUNT_JSON || "{}");
  const b64u = (b: ArrayBuffer | string) =>
    btoa(typeof b === "string" ? b : String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const input = `${b64u(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64u(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/webmasters.readonly",
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
  }))}`;
  const der = Uint8Array.from(atob(String(sa.private_key).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(input));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${input}.${b64u(sig)}` }),
  });
  const j = (await r.json()) as { access_token?: string; expires_in?: number };
  if (!r.ok || !j.access_token) throw new Error(`Google token ${r.status}`);
  gToken = { v: j.access_token, exp: now + (j.expires_in ?? 3600) };
  return gToken.v;
}

type GaReport = { rows?: { dimensionValues?: { value: string }[]; metricValues: { value: string }[] }[] };

async function ga(env: AdminEnv, token: string, requests: unknown[]): Promise<GaReport[]> {
  const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${env.GA4_PROPERTY_ID}:batchRunReports`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ requests }),
  });
  if (!r.ok) throw new Error(`GA4 ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return ((await r.json()) as { reports?: GaReport[] }).reports || [];
}

type GscRow = { keys?: string[]; clicks: number; impressions: number; ctr: number; position: number };

async function gsc(env: AdminEnv, token: string, body: Record<string, unknown>): Promise<GscRow[]> {
  const site = env.GSC_SITE_URL || "sc-domain:relocation.ge";
  const r = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ dataState: "all", ...body }),
  });
  if (!r.ok) throw new Error(`GSC ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return ((await r.json()) as { rows?: GscRow[] }).rows || [];
}

// ---------------------------------------------------------------- data

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => iso(new Date(Date.parse(`${s}T00:00:00Z`) + n * 864e5));

export function periodRange(period: string, today = new Date()) {
  const y = addDays(iso(today), -1);
  const t = new Date(`${y}T00:00:00Z`);
  if (period === "month") return { start: `${y.slice(0, 8)}01`, end: y };
  if (period === "prev_month") {
    const s = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1));
    const e = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 0));
    return { start: iso(s), end: iso(e) };
  }
  const days = period === "90d" ? 90 : period === "7d" ? 7 : 28;
  return { start: addDays(y, -(days - 1)), end: y };
}

export function previousRange(r: { start: string; end: string }) {
  const len = Math.round((Date.parse(r.end) - Date.parse(r.start)) / 864e5) + 1;
  return { start: addDays(r.start, -len), end: addDays(r.start, -1) };
}

const METRICS = ["sessions", "activeUsers", "newUsers", "screenPageViews", "engagementRate", "averageSessionDuration"];

async function collect(env: AdminEnv, period: string) {
  const token = await googleToken(env);
  const cur = periodRange(period);
  const prev = previousRange(cur);
  const range = [{ startDate: cur.start, endDate: cur.end }];
  const top = (dim: string, metric: string, limit: number) => ({
    dateRanges: range, dimensions: [{ name: dim }], metrics: [{ name: metric }],
    orderBys: [{ metric: { metricName: metric }, desc: true }], limit,
  });

  const gaP = ga(env, token, [
    { dateRanges: [{ ...range[0], name: "cur" }, { startDate: prev.start, endDate: prev.end, name: "prev" }], metrics: METRICS.map((name) => ({ name })) },
    { dateRanges: range, dimensions: [{ name: "date" }], metrics: [{ name: "sessions" }, { name: "activeUsers" }], orderBys: [{ dimension: { dimensionName: "date" } }], limit: 400 },
    { dateRanges: [{ startDate: "2015-08-14", endDate: "yesterday" }], dimensions: [{ name: "yearMonth" }], metrics: METRICS.map((name) => ({ name })), orderBys: [{ dimension: { dimensionName: "yearMonth" } }], limit: 200 },
    top("pagePath", "screenPageViews", 10),
    top("sessionDefaultChannelGroup", "sessions", 8),
  ]);
  const gaP2 = ga(env, token, [top("country", "sessions", 8), top("landingPage", "sessions", 10),
    // Assistant widget events (only from visitors who accepted analytics cookies).
    { dateRanges: range, dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }],
      dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: ["assistant_open", "assistant_message"] } } } },
  ]);
  // Complete, consent-free counters from D1 (worker/stats.ts).
  const aiP = assistantStats(env, cur.start, cur.end, prev.start, prev.end).catch((e) => { console.error("assistant stats failed", e); return null; });

  const sixteen = new Date(); sixteen.setUTCMonth(sixteen.getUTCMonth() - 16, 1);
  const gscP = Promise.all([
    gsc(env, token, { startDate: cur.start, endDate: cur.end }),
    gsc(env, token, { startDate: prev.start, endDate: prev.end }),
    gsc(env, token, { startDate: cur.start, endDate: cur.end, dimensions: ["date"], rowLimit: 400 }),
    gsc(env, token, { startDate: iso(sixteen), endDate: cur.end, dimensions: ["date"], rowLimit: 600 }),
    gsc(env, token, { startDate: cur.start, endDate: cur.end, dimensions: ["query"], rowLimit: 15 }),
    gsc(env, token, { startDate: cur.start, endDate: cur.end, dimensions: ["page"], rowLimit: 10 }),
    gsc(env, token, { startDate: cur.start, endDate: cur.end, dimensions: ["query"], rowLimit: 1000 }),
  ]).catch((e) => { console.error("GSC failed", e); return null; });

  const [[totals, daily, monthly, pages, channels], [countries, landing, aiEvents], g, ai] = await Promise.all([gaP, gaP2, gscP, aiP]);

  const tot: Record<string, Record<string, number>> = { cur: {}, prev: {} };
  for (const r of totals?.rows || []) {
    const k = r.dimensionValues?.[0]?.value || "";
    if (tot[k]) METRICS.forEach((m, i) => { tot[k][m] = Number(r.metricValues[i].value); });
  }
  const list = (rep?: GaReport) => (rep?.rows || []).map((r) => ({ name: r.dimensionValues?.[0]?.value || "(not set)", value: Number(r.metricValues[0].value) }));

  const gscMonths: Record<string, { clicks: number; impressions: number; posW: number }> = {};
  for (const r of g?.[3] || []) {
    const ym = r.keys![0].slice(0, 7);
    gscMonths[ym] ??= { clicks: 0, impressions: 0, posW: 0 };
    gscMonths[ym].clicks += r.clicks; gscMonths[ym].impressions += r.impressions; gscMonths[ym].posW += r.position * r.impressions;
  }
  const months = (monthly?.rows || []).map((r) => {
    const v = r.metricValues.map((x) => Number(x.value));
    const ym = r.dimensionValues![0].value.replace(/^(\d{4})(\d{2})$/, "$1-$2");
    const s = gscMonths[ym];
    return { ym, sessions: v[0], users: v[1], newUsers: v[2], views: v[3], engagement: v[4], duration: v[5],
      clicks: s?.clicks ?? null, impressions: s?.impressions ?? null, position: s && s.impressions ? s.posW / s.impressions : null };
  }).filter((m) => m.sessions > 0);

  const gscDaily = Object.fromEntries((g?.[2] || []).map((r) => [r.keys![0], r]));
  const days = (daily?.rows || []).map((r) => {
    const d = r.dimensionValues![0].value.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
    return { date: d, sessions: Number(r.metricValues[0].value), users: Number(r.metricValues[1].value), clicks: gscDaily[d]?.clicks ?? null, impressions: gscDaily[d]?.impressions ?? null };
  });
  const gscLastDay = Object.keys(gscDaily).sort().at(-1) || null;

  const totalOf = (rows?: GscRow[]) => (rows && rows[0]) ? { clicks: rows[0].clicks, impressions: rows[0].impressions, ctr: rows[0].ctr, position: rows[0].position } : null;
  return {
    generated: new Date().toISOString(),
    period, range: cur, prevRange: prev,
    ga: { cur: tot.cur, prev: tot.prev },
    search: { cur: totalOf(g?.[0]), prev: totalOf(g?.[1]), lastDay: gscLastDay },
    days, months,
    topPages: list(pages), channels: list(channels), countries: list(countries), landing: list(landing),
    assistant: ai && { ...ai, ga: Object.fromEntries(list(aiEvents).map((x) => [x.name, x.value])) },
    queries: (g?.[4] || []).map((r) => ({ q: r.keys![0], clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position })),
    searchPages: (g?.[5] || []).map((r) => ({ page: r.keys![0].replace(/^https?:\/\/[^/]+/, ""), clicks: r.clicks, impressions: r.impressions, position: r.position })),
    wins: (g?.[6] || []).filter((r) => r.position >= 5 && r.position <= 20).sort((a, b) => b.impressions - a.impressions).slice(0, 10)
      .map((r) => ({ q: r.keys![0], impressions: r.impressions, ctr: r.ctr, position: r.position })),
  };
}

// ---------------------------------------------------------------- router

export async function handleAdmin(request: Request, env: AdminEnv): Promise<Response | null> {
  const url = new URL(request.url);
  const p = url.pathname.replace(/\/+$/, "") || "/";
  if (!p.startsWith("/admin")) return null;

  if (p === "/admin/login" && request.method === "POST") {
    if (await limited(env, request, "login")) return loginPage("Too many attempts. Please wait a minute.");
    const email = String((await request.formData()).get("email") || "").trim().toLowerCase();
    if (allowed(env).includes(email)) {
      try {
        await sendCode(env, email, await otp(env, email, Math.floor(Date.now() / 1000 / OTP_WINDOW)));
      } catch (e) {
        console.error("admin code email failed", e);
        return loginPage("Could not send the email. Please try again later.", email);
      }
    }
    // Same answer for any address — don't reveal which emails have access.
    return loginPage(`If <b>${esc(email)}</b> has access, a code is on its way.`, email, "code");
  }

  if (p === "/admin/verify" && request.method === "POST") {
    if (await limited(env, request, "verify")) return loginPage("Too many attempts. Please wait a minute.");
    const f = await request.formData();
    const email = String(f.get("email") || "").trim().toLowerCase();
    const code = String(f.get("code") || "").trim();
    const w = Math.floor(Date.now() / 1000 / OTP_WINDOW);
    const ok = allowed(env).includes(email) && /^\d{6}$/.test(code) &&
      (same(code, await otp(env, email, w)) || same(code, await otp(env, email, w - 1)));
    if (!ok) return loginPage("Wrong or expired code.", email, "code");
    return new Response(null, {
      status: 303,
      headers: {
        location: "/admin/analytics",
        "set-cookie": `${COOKIE}=${await makeSession(env, email)}; Path=/admin; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`,
        "cache-control": "no-store",
      },
    });
  }

  if (p === "/admin/logout" && request.method === "POST") {
    return new Response(null, {
      status: 303,
      headers: { location: "/admin/login", "set-cookie": `${COOKIE}=; Path=/admin; Max-Age=0; HttpOnly; Secure; SameSite=Lax` },
    });
  }

  const email = await sessionEmail(env, request).catch(() => null);
  if (!email) {
    if (p.startsWith("/admin/api/")) return Response.json({ error: "unauthorized" }, { status: 401, headers: { "cache-control": "no-store" } });
    return loginPage();
  }

  if (p === "/admin/api/data") {
    const period = ["7d", "28d", "90d", "month", "prev_month"].includes(url.searchParams.get("period") || "") ? url.searchParams.get("period")! : "28d";
    const cacheKey = new Request(`https://relocation.ge/__admin-cache/v2/${period}/${new Date().toISOString().slice(0, 13)}`);
    const cache = (caches as unknown as { default: Cache }).default;
    const hit = url.searchParams.has("fresh") ? null : await cache.match(cacheKey);
    if (hit) return new Response(hit.body, { headers: { "content-type": "application/json", "cache-control": "no-store" } });
    try {
      const data = JSON.stringify(await collect(env, period));
      await cache.put(cacheKey, new Response(data, { headers: { "content-type": "application/json", "cache-control": "max-age=3600" } }));
      return new Response(data, { headers: { "content-type": "application/json", "cache-control": "no-store" } });
    } catch (e) {
      console.error("admin data failed", e);
      return Response.json({ error: (e as Error).message }, { status: 502, headers: { "cache-control": "no-store" } });
    }
  }

  if (p === "/admin/support") {
    const r = await supportAdmin(request, env, url.origin).catch((e: Error) => ({ title: "Support setup", body: `<h1>Support setup</h1><div class="card">⚠️ ${esc(e.message)}</div>` }));
    return page(`${r.title} — relocation.ge`, `<main style="max-width:760px;margin:0 auto;padding:24px 16px">${r.body}</main>`);
  }

  if (p === "/admin" || p === "/admin/login" || p === "/admin/analytics") {
    if (p !== "/admin/analytics") return Response.redirect(`${url.origin}/admin/analytics`, 303);
    return page("Analytics — relocation.ge", dashboardHtml(email));
  }
  return page("Not found", `<p style="padding:24px">Not found. <a href="/admin/analytics">Back to analytics</a></p>`, 404);
}

// ---------------------------------------------------------------- dashboard

function dashboardHtml(email: string) {
  return `<style>
header{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid var(--line);background:var(--surface)}
header h1{font-size:18px;margin:0}main{max-width:1100px;margin:0 auto;padding:20px 16px 48px}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.seg button{background:none;color:var(--text);border:1px solid var(--line);padding:6px 12px;border-radius:999px}
.seg button[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:#fff}
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:12px;margin:16px 0}
.tile{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
.tile .l{font-size:13px;color:var(--muted)}.tile .v{font-size:26px;font-weight:600;margin:2px 0;font-variant-numeric:tabular-nums}
.tile .d{font-size:13px}.up{color:var(--good)}.down{color:var(--bad)}
h2{font-size:16px;margin:28px 0 10px}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px}
.chart{position:relative}.chart svg{width:100%;height:auto;display:block}
.tip{position:absolute;pointer-events:none;background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:6px 10px;font-size:13px;box-shadow:0 2px 8px rgba(0,0,0,.12);display:none;white-space:nowrap}
table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}
th,td{padding:7px 8px;border-bottom:1px solid var(--line);text-align:right}th{color:var(--muted);font-weight:500}
td:first-child,th:first-child{text-align:left;max-width:360px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.scroll{overflow-x:auto}.note{font-size:13px;color:var(--muted)}
</style>
<header><h1>relocation.ge analytics</h1>
<div class="row"><a href="/admin/support" style="font-size:13px">Support setup</a><span class="muted" style="font-size:13px">${esc(email)}</span>
<form method="post" action="/admin/logout" style="margin:0"><button class="ghost">Sign out</button></form></div></header>
<main>
<div class="row seg" id="periods" role="group" aria-label="Period">
 <button data-p="7d">7 days</button><button data-p="28d">28 days</button><button data-p="90d">90 days</button>
 <button data-p="month">This month</button><button data-p="prev_month">Last month</button>
</div>
<p class="note" id="range"></p>
<div id="err" class="card" style="display:none"></div>
<div class="tiles" id="tiles"></div>
<h2>AI assistant</h2>
<div class="tiles" id="ai-tiles"></div>
<div class="grid2">
 <div class="card"><b>Questions per day</b><div class="chart" id="c-ai"></div></div>
 <div class="card"><b>By language</b><div class="scroll" id="ai-langs"></div></div>
</div>
<h2>Claude API cost</h2>
<div class="tiles" id="cost-tiles"></div>
<div class="grid2">
 <div class="card"><b>Cost per day, USD</b><div class="chart" id="c-cost"></div></div>
 <div class="card"><b>By feature</b><div class="scroll" id="cost-features"></div></div>
</div>
<p class="note" id="cost-note"></p>
<div class="grid2">
 <div><h2>Pages where chats start</h2><div class="card scroll" id="ai-pages"></div></div>
 <div><h2>About these numbers</h2><div class="card note" id="ai-note"></div></div>
</div>
<div class="grid2">
 <div class="card"><b>Sessions per day</b><div class="chart" id="c-sessions"></div></div>
 <div class="card"><b>Google clicks per day</b><div class="chart" id="c-clicks"></div></div>
</div>
<h2>By month</h2><div class="card scroll" id="months"></div>
<div class="grid2">
 <div><h2>Google search queries</h2><div class="card scroll" id="queries"></div></div>
 <div><h2>Quick wins: positions 5–20</h2><div class="card scroll" id="wins"></div></div>
</div>
<div class="grid2">
 <div><h2>Pages (views)</h2><div class="card scroll" id="pages"></div></div>
 <div><h2>Pages in Google search</h2><div class="card scroll" id="spages"></div></div>
</div>
<div class="grid2">
 <div><h2>Channels</h2><div class="card scroll" id="channels"></div></div>
 <div><h2>Countries</h2><div class="card scroll" id="countries"></div></div>
</div>
<p class="note" id="gen"></p>
</main>
<script>
const $ = (id) => document.getElementById(id);
const nf = new Intl.NumberFormat('en-US');
const n = (v) => v == null ? '—' : nf.format(Math.round(v));
const pct = (v) => v == null ? '—' : (v * 100).toFixed(1) + '%';
const dur = (s) => { s = Math.round(s || 0); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const e = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const fmtDay = (d) => MON[+d.slice(5, 7) - 1] + ' ' + +d.slice(8);
const fmtMonth = (ym) => MON[+ym.slice(5, 7) - 1] + ' ' + ym.slice(0, 4);

function delta(cur, prev, invert) {
  if (cur == null || !prev) return '<span class="muted">—</span>';
  const d = (cur - prev) / prev * 100;
  if (Math.abs(d) < 0.5) return '<span class="muted">no change</span>';
  const good = invert ? d < 0 : d > 0;
  return '<span class="' + (good ? 'up' : 'down') + '">' + (d > 0 ? '▲' : '▼') + ' ' + Math.abs(d).toFixed(0) + '%</span> <span class="muted">vs previous</span>';
}
function tile(label, value, d) { return '<div class="tile"><div class="l">' + label + '</div><div class="v">' + value + '</div><div class="d">' + d + '</div></div>'; }

function lineChart(el, rows, key, label, money) {
  const pts = rows.filter((r) => r[key] != null);
  if (!pts.length) { el.innerHTML = '<p class="note">No data</p>'; return; }
  const W = 560, H = 200, L = money ? 56 : 40, R = 12, T = 12, B = 26;
  const max = Math.max(money ? 0.01 : 1, ...pts.map((r) => r[key]));
  const step = Math.pow(10, Math.floor(Math.log10(max))); const top = Math.ceil(max / step) * step;
  const x = (i) => L + (pts.length === 1 ? (W - L - R) / 2 : i * (W - L - R) / (pts.length - 1));
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const grid = [0, top / 2, top].map((v) => '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="var(--line)"/><text x="' + (L - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end" font-size="11" fill="var(--muted)">' + (money ? usd(v) : v % 1 ? v.toFixed(1) : n(v)) + '</text>').join('');
  const ticks = [0, Math.floor((pts.length - 1) / 2), pts.length - 1].filter((v, i, a) => a.indexOf(v) === i)
    .map((i) => '<text x="' + x(i) + '" y="' + (H - 6) + '" text-anchor="' + (i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle') + '" font-size="11" fill="var(--muted)">' + fmtDay(pts[i].date) + '</text>').join('');
  const d = pts.map((r, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(r[key]).toFixed(1)).join('');
  el.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + label + '">' + grid + ticks +
    '<path d="' + d + '" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"/>' +
    '<line class="cross" y1="' + T + '" y2="' + (H - B) + '" stroke="var(--muted)" stroke-dasharray="3 3" style="display:none"/>' +
    '<circle class="dot" r="4" fill="var(--accent)" stroke="var(--surface)" stroke-width="2" style="display:none"/>' +
    '<rect x="' + L + '" y="0" width="' + (W - L - R) + '" height="' + H + '" fill="transparent"/></svg><div class="tip"></div>';
  const svg = el.querySelector('svg'), tip = el.querySelector('.tip'), cross = el.querySelector('.cross'), dot = el.querySelector('.dot');
  const move = (ev) => {
    const rect = svg.getBoundingClientRect(); const px = (ev.clientX - rect.left) / rect.width * W;
    const i = Math.max(0, Math.min(pts.length - 1, Math.round((px - L) / ((W - L - R) / Math.max(1, pts.length - 1)))));
    const r = pts[i];
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.style.display = '';
    dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(r[key])); dot.style.display = '';
    tip.innerHTML = fmtDay(r.date) + ': <b>' + (money ? usd(r[key]) : n(r[key])) + '</b>'; tip.style.display = 'block';
    const left = x(i) / W * rect.width; tip.style.left = Math.min(rect.width - tip.offsetWidth, Math.max(0, left - tip.offsetWidth / 2)) + 'px'; tip.style.top = '0px';
  };
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerleave', () => { tip.style.display = 'none'; cross.style.display = 'none'; dot.style.display = 'none'; });
}

function table(el, head, rows) {
  el.innerHTML = rows.length ? '<table><thead><tr>' + head.map((h) => '<th>' + h + '</th>').join('') + '</tr></thead><tbody>' +
    rows.map((r) => '<tr>' + r.map((c) => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</tbody></table>' : '<p class="note">No data</p>';
}

function renderAssistant(a) {
  if (!a) { $('ai-tiles').innerHTML = '<p class="note">Assistant statistics are not available (D1 binding STATS missing).</p>'; ['c-ai','ai-langs','ai-pages','ai-note'].forEach((id) => $(id).innerHTML = ''); return; }
  const c = a.cur || {}, p = a.prev || {};
  const per = (x) => x.chat ? (x.message || 0) / x.chat : null;
  $('ai-tiles').innerHTML =
    tile('Widget opens', n(c.open || 0), delta(c.open || 0, p.open || 0)) +
    tile('Chats started', n(c.chat || 0), delta(c.chat || 0, p.chat || 0)) +
    tile('Questions asked', n(c.message || 0), delta(c.message || 0, p.message || 0)) +
    tile('Questions per chat', per(c) == null ? '—' : per(c).toFixed(1), delta(per(c), per(p))) +
    tile('Talk to a person', n(c.handoff || 0), n(c.lead || 0) + ' contacts left') +
    tile('Errors', n(c.error || 0), delta(c.error || 0, p.error || 0, true)) +
    tile('Today so far (UTC)', n((a.today || {}).message || 0) + ' <span style="font-size:14px;font-weight:400">questions</span>', n((a.today || {}).chat || 0) + ' chats · ' + n((a.today || {}).open || 0) + ' opens');
  lineChart($('c-ai'), a.days, 'message', 'Questions per day');
  table($('ai-langs'), ['Language', 'Chats', 'Questions'], a.langs.map((x) => [e(x.lang.toUpperCase()), n(x.chats), n(x.messages)]));
  table($('ai-pages'), ['Page', 'Chats'], a.pages.map((x) => [e(x.page), n(x.n)]));
  renderCost(a, c);
  const g = a.ga || {};
  $('ai-note').innerHTML = 'Counted on the server for every visitor, without cookies or message text. Counting started on 3 Dec 2026, so earlier periods show zeros.<br><br>' +
    'Google Analytics for the same period (only visitors who accepted cookies): opens <b>' + n(g.assistant_open || 0) + '</b>, questions <b>' + n(g.assistant_message || 0) + '</b>.';
}

function usd(x) { return x == null ? '—' : '$' + (x >= 100 ? x.toFixed(0) : x >= 1 ? x.toFixed(2) : x.toFixed(3)); }
function renderCost(a, c) {
  const k = a.cost || { usd: 0, prevUsd: 0, todayUsd: 0, todayCalls: 0, rows: [] };
  const assistantUsd = k.rows.filter((r) => r.feature === 'assistant').reduce((x, r) => x + r.usd, 0);
  const perQ = c.message ? assistantUsd / c.message : null;
  // Average over the days actually counted (counting started on 3 Dec 2026).
  const daysN = Math.max(1, (a.days || []).filter((d) => d.date >= '2026-12-03').length);
  $('cost-tiles').innerHTML =
    tile('Total for period', usd(k.usd), delta(k.usd, k.prevUsd, true)) +
    tile('AI assistant', usd(assistantUsd), perQ == null ? '—' : usd(perQ) + ' per question') +
    tile('Average per day', usd(k.usd / daysN), '≈ ' + usd(k.usd / daysN * 30) + ' / month') +
    tile('Today so far (UTC)', usd(k.todayUsd), n(k.todayCalls) + ' API calls');
  lineChart($('c-cost'), a.days, 'usd', 'Cost per day, USD', true);
  const names = { 'assistant': 'AI assistant (chat)', 'support-summary': 'Hand-off summaries', 'guide-finder': 'Guide finder' };
  table($('cost-features'), ['Feature', 'Model', 'Calls', 'Tokens in / out', 'Cost'],
    k.rows.map((r) => [e(names[r.feature] || r.feature), e(r.model.replace(/-[0-9]{8}$/, '')), n(r.calls),
      n(r.input + r.cache_write + r.cache_read) + ' / ' + n(r.output), usd(r.usd)]));
  $('cost-note').innerHTML = 'Estimated from the token counts the API returns × Anthropic list prices (prompt caching included). ' +
    'Only calls made by the website are counted — not the GitHub Actions scripts (law monitor, article edits). ' +
    'The exact bill is in the Claude Console → Usage / Cost. Counting started on 3 Dec 2026.';
}

async function load(period) {
  document.querySelectorAll('#periods button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.p === period)));
  $('range').textContent = 'Loading…'; $('err').style.display = 'none';
  const r = await fetch('/admin/api/data?period=' + period, { credentials: 'same-origin' });
  if (r.status === 401) { location.href = '/admin/login'; return; }
  const d = await r.json();
  if (!r.ok) { $('err').style.display = 'block'; $('err').textContent = 'Error: ' + (d.error || r.status); $('range').textContent = ''; return; }
  $('range').textContent = d.range.start + ' — ' + d.range.end + ' · compared with ' + d.prevRange.start + ' — ' + d.prevRange.end;
  const c = d.ga.cur, p = d.ga.prev, s = d.search.cur || {}, sp = d.search.prev || {};
  $('tiles').innerHTML =
    tile('Sessions', n(c.sessions), delta(c.sessions, p.sessions)) +
    tile('Users', n(c.activeUsers), delta(c.activeUsers, p.activeUsers)) +
    tile('Page views', n(c.screenPageViews), delta(c.screenPageViews, p.screenPageViews)) +
    tile('Engagement rate', pct(c.engagementRate), delta(c.engagementRate, p.engagementRate)) +
    tile('Avg. session', dur(c.averageSessionDuration), delta(c.averageSessionDuration, p.averageSessionDuration)) +
    tile('Google clicks', n(s.clicks), delta(s.clicks, sp.clicks)) +
    tile('Google impressions', n(s.impressions), delta(s.impressions, sp.impressions)) +
    tile('Avg. Google position', s.position ? s.position.toFixed(1) : '—', delta(s.position, sp.position, true));
  renderAssistant(d.assistant);
  lineChart($('c-sessions'), d.days, 'sessions', 'Sessions per day');
  lineChart($('c-clicks'), d.days, 'clicks', 'Google clicks per day');
  table($('months'), ['Month', 'Sessions', 'Users', 'New', 'Views', 'Engaged', 'Avg. time', 'Clicks', 'Impr.', 'Pos.'],
    d.months.slice().reverse().map((m) => [fmtMonth(m.ym), n(m.sessions), n(m.users), n(m.newUsers), n(m.views), pct(m.engagement), dur(m.duration), n(m.clicks), n(m.impressions), m.position ? m.position.toFixed(1) : '—']));
  table($('queries'), ['Query', 'Clicks', 'Impr.', 'CTR', 'Pos.'], d.queries.map((q) => [e(q.q), n(q.clicks), n(q.impressions), pct(q.ctr), q.position.toFixed(1)]));
  table($('wins'), ['Query', 'Impr.', 'CTR', 'Pos.'], d.wins.map((q) => [e(q.q), n(q.impressions), pct(q.ctr), q.position.toFixed(1)]));
  table($('pages'), ['Page', 'Views'], d.topPages.map((x) => [e(x.name), n(x.value)]));
  table($('spages'), ['Page', 'Clicks', 'Impr.', 'Pos.'], d.searchPages.map((x) => [e(x.page), n(x.clicks), n(x.impressions), x.position.toFixed(1)]));
  table($('channels'), ['Channel', 'Sessions'], d.channels.map((x) => [e(x.name), n(x.value)]));
  table($('countries'), ['Country', 'Sessions'], d.countries.map((x) => [e(x.name), n(x.value)]));
  $('gen').textContent = 'Data: Google Analytics 4 and Search Console, refreshed hourly.' + (d.search.lastDay && d.search.lastDay < d.range.end ? ' Search Console data runs to ' + d.search.lastDay + ' (2–3 day delay).' : '');
  history.replaceState(null, '', '?period=' + period);
}
document.querySelectorAll('#periods button').forEach((b) => b.addEventListener('click', () => load(b.dataset.p)));
load(new URLSearchParams(location.search).get('period') || '28d');
</script>`;
}
