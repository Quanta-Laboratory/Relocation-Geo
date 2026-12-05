// Monthly GA4 + Google Search Console -> Telegram report.
//
// Sends two messages for one calendar month (default: the previous month):
//   1. GA4 — totals vs the month before, 3-month trend, top pages, landing
//      pages, channels, countries, new vs returning, AI referrals.
//   2. Search Console — clicks / impressions / CTR / position vs the month
//      before, 3-month trend, top queries, top pages, and "quick wins":
//      queries on positions 5–20 with the most impressions.
//
// Same secrets and zero-dependency approach as scripts/ga4-telegram-report.mjs:
//   GA4_PROPERTY_ID, GA_SERVICE_ACCOUNT_JSON, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
// Optional:
//   REPORT_MONTH   YYYY-MM to report on (default: previous calendar month, UTC);
//                  "all" = compact table of every month with data (GA4 + GSC)
//   GSC_SITE_URL   default "sc-domain:relocation.ge"
//   DRY_RUN=1      print the messages instead of sending them

import crypto from 'node:crypto';

const { GA4_PROPERTY_ID, GA_SERVICE_ACCOUNT_JSON, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID } = process.env;
const GSC_SITE_URL = process.env.GSC_SITE_URL || 'sc-domain:relocation.ge';
const DRY_RUN = process.env.DRY_RUN === '1';

for (const [k, v] of Object.entries({ GA4_PROPERTY_ID, GA_SERVICE_ACCOUNT_JSON })) {
  if (!v) { console.error(`Missing required env var: ${k}`); process.exit(1); }
}
if (!DRY_RUN && (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID)) {
  console.error('Missing TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID'); process.exit(1);
}

// --- Periods ---------------------------------------------------------------
const MONTHS_RU = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август',
  'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

export function monthRange(ym) {
  const [y, m] = ym.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 0));
  return { ym, y, m, start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}
export function shiftMonth(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
export function previousMonth(now = new Date()) {
  return shiftMonth(now.toISOString().slice(0, 7), -1);
}

const HISTORY = process.env.REPORT_MONTH?.trim() === 'all';
// "ctr-export": print page- and page+query-level Search Console data for the
// last 90 days as JSON to the log (nothing is sent to Telegram). Used to pick
// snippets to rewrite.
const CTR_EXPORT = process.env.REPORT_MONTH?.trim() === 'ctr-export';
const target = (HISTORY || CTR_EXPORT) ? previousMonth() : (process.env.REPORT_MONTH?.trim() || previousMonth());
if (!/^\d{4}-\d{2}$/.test(target)) { console.error(`Bad REPORT_MONTH: ${target}`); process.exit(1); }
const cur = monthRange(target);
const prev = monthRange(shiftMonth(target, -1));
const first3 = monthRange(shiftMonth(target, -2));
const label = (r) => `${MONTHS_RU[r.m - 1]} ${r.y}`;
const shortLabel = (ym) => MONTHS_SHORT[Number(ym.slice(5, 7)) - 1];

// --- Google auth --------------------------------------------------------------
async function getAccessToken() {
  const sa = JSON.parse(GA_SERVICE_ACCOUNT_JSON);
  const now = Math.floor(Date.now() / 1000);
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const input = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/webmasters.readonly',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  })}`;
  const sig = crypto.createSign('RSA-SHA256').update(input).sign(sa.private_key).toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${input}.${sig}` }),
  });
  if (!res.ok) throw new Error(`Token exchange failed: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

// --- GA4 ------------------------------------------------------------------------
async function ga4Batch(token, requests) {
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${GA4_PROPERTY_ID}:batchRunReports`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests }),
  });
  if (!res.ok) throw new Error(`GA4 API failed: ${res.status} ${await res.text()}`);
  return (await res.json()).reports || [];
}

const TOTAL_METRICS = ['sessions', 'activeUsers', 'newUsers', 'screenPageViews', 'engagementRate', 'averageSessionDuration'];

async function runGa4(token) {
  const range = [{ startDate: cur.start, endDate: cur.end }];
  const top = (dim, metric, limit) => ({
    dateRanges: range, dimensions: [{ name: dim }], metrics: [{ name: metric }],
    orderBys: [{ metric: { metricName: metric }, desc: true }], limit,
  });
  const requests = [
    // 0: totals, current + previous month (dateRange dimension added automatically)
    { dateRanges: [{ startDate: cur.start, endDate: cur.end, name: 'cur' }, { startDate: prev.start, endDate: prev.end, name: 'prev' }],
      metrics: TOTAL_METRICS.map((name) => ({ name })) },
    // 1: 3-month trend
    { dateRanges: [{ startDate: first3.start, endDate: cur.end }], dimensions: [{ name: 'yearMonth' }],
      metrics: [{ name: 'sessions' }, { name: 'activeUsers' }], orderBys: [{ dimension: { dimensionName: 'yearMonth' } }] },
    top('pagePath', 'screenPageViews', 10),                   // 2
    top('landingPage', 'sessions', 10),                       // 3
    top('sessionDefaultChannelGroup', 'sessions', 8),         // 4
    top('country', 'sessions', 8),                            // 5
    top('newVsReturning', 'activeUsers', 3),                  // 6
    top('language', 'sessions', 6),                           // 7
  ];
  const reports = [];
  for (let i = 0; i < requests.length; i += 5) reports.push(...await ga4Batch(token, requests.slice(i, i + 5)));

  let ai = null;
  try {
    [ai] = await ga4Batch(token, [{
      dateRanges: range, dimensions: [{ name: 'customEvent:ai_source' }], metrics: [{ name: 'eventCount' }],
      dimensionFilter: { filter: { fieldName: 'eventName', stringFilter: { value: 'ai_referral' } } },
      orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }], limit: 8,
    }]);
  } catch (err) {
    console.error('AI referrals query failed (skipping section):', err.message);
  }
  return { reports, ai };
}

// --- Search Console -------------------------------------------------------------
async function gsc(token, body) {
  const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(GSC_SITE_URL)}/searchAnalytics/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataState: 'all', ...body }),
  });
  if (!res.ok) throw new Error(`GSC API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()).rows || [];
}

async function runGsc(token) {
  const total = async (r) => (await gsc(token, { startDate: r.start, endDate: r.end }))[0] || null;
  const [c, p, byDate, queries, pages, wide] = await Promise.all([
    total(cur), total(prev),
    gsc(token, { startDate: first3.start, endDate: cur.end, dimensions: ['date'], rowLimit: 120 }),
    gsc(token, { startDate: cur.start, endDate: cur.end, dimensions: ['query'], rowLimit: 10 }),
    gsc(token, { startDate: cur.start, endDate: cur.end, dimensions: ['page'], rowLimit: 10 }),
    gsc(token, { startDate: cur.start, endDate: cur.end, dimensions: ['query'], rowLimit: 1000 }),
  ]);
  const months = {};
  for (const r of byDate) {
    const ym = r.keys[0].slice(0, 7);
    months[ym] ??= { clicks: 0, impressions: 0 };
    months[ym].clicks += r.clicks;
    months[ym].impressions += r.impressions;
  }
  const lastDay = byDate.map((r) => r.keys[0]).filter((d) => d <= cur.end).sort().at(-1) || null;
  const wins = wide.filter((r) => r.position >= 5 && r.position <= 20)
    .sort((a, b) => b.impressions - a.impressions).slice(0, 7);
  return { c, p, months, queries, pages, wins, lastDay };
}

// --- Formatting -----------------------------------------------------------------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const num = (n) => Math.round(Number(n || 0)).toLocaleString('ru-RU');
export function change(curV, prevV) {
  const a = Number(curV || 0), b = Number(prevV || 0);
  if (!b) return a ? ' (новое)' : '';
  const pct = ((a - b) / b) * 100;
  if (Math.abs(pct) < 0.5) return ' (=)';
  return ` (${pct > 0 ? '▲' : '▼'}${Math.abs(pct).toFixed(0)}%)`;
}
const dur = (s) => { const t = Math.round(Number(s || 0)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
const path = (u) => esc(u.replace(/^https?:\/\/[^/]+/, '') || '/');

function rowsBlock(title, report, fmt = (label, v) => `• ${esc(label || '(not set)')}: ${num(v)}`) {
  let out = `\n<b>${title}</b>\n`;
  const rows = report?.rows || [];
  out += rows.length ? rows.map((r, i) => fmt(r.dimensionValues[0].value, r.metricValues[0].value, i)).join('\n') + '\n' : '— нет данных\n';
  return out;
}

function totalsByRange(report) {
  const out = { cur: {}, prev: {} };
  for (const r of report?.rows || []) {
    const key = r.dimensionValues?.[0]?.value;
    if (!out[key]) continue;
    TOTAL_METRICS.forEach((m, i) => { out[key][m] = Number(r.metricValues[i].value); });
  }
  return out;
}

function buildGa4Message({ reports, ai }) {
  const [totals, trend, pages, landing, channels, countries, nvr, langs] = reports;
  const t = totalsByRange(totals);
  const line = (icon, name, m, f = num) => `${icon} ${name}: <b>${f(t.cur[m])}</b>${change(t.cur[m], t.prev[m])}\n`;

  let m = `📊 <b>relocation.ge — ${label(cur)}</b>\n<i>Google Analytics · сравнение с: ${label(prev)}</i>\n\n`;
  m += line('👥', 'Сессии', 'sessions');
  m += line('🧑', 'Пользователи', 'activeUsers');
  m += line('🆕', 'Новые пользователи', 'newUsers');
  m += line('📄', 'Просмотры страниц', 'screenPageViews');
  m += `🎯 Вовлечённость: <b>${((t.cur.engagementRate || 0) * 100).toFixed(1)}%</b>`
    + ` (было ${((t.prev.engagementRate || 0) * 100).toFixed(1)}%)\n`;
  m += `⏱ Средняя сессия: <b>${dur(t.cur.averageSessionDuration)}</b> (было ${dur(t.prev.averageSessionDuration)})\n`;

  if (trend?.rows?.length) {
    m += `\n<b>📈 3 месяца (сессии · пользователи):</b>\n`;
    m += trend.rows.map((r) => `• ${shortLabel(r.dimensionValues[0].value.replace(/^(\d{4})(\d{2})$/, '$1-$2'))}: `
      + `${num(r.metricValues[0].value)} · ${num(r.metricValues[1].value)}`).join('\n') + '\n';
  }
  m += rowsBlock('🔝 Топ страниц (просмотры):', pages, (l, v, i) => `${i + 1}. <code>${esc(l)}</code> — ${num(v)}`);
  m += rowsBlock('🛬 Точки входа (сессии):', landing, (l, v, i) => `${i + 1}. <code>${esc(l || '(not set)')}</code> — ${num(v)}`);
  m += rowsBlock('🚦 Каналы (сессии):', channels);
  m += rowsBlock('🌍 Страны (сессии):', countries);
  m += rowsBlock('🗣 Языки браузера (сессии):', langs);
  m += rowsBlock('🔁 Новые / вернувшиеся:', nvr);

  const aiRows = (ai?.rows || []).filter((r) => r.dimensionValues[0].value && r.dimensionValues[0].value !== '(not set)');
  m += `\n<b>🤖 Переходы из ИИ-ассистентов:</b>\n`;
  m += aiRows.length
    ? aiRows.map((r) => `• ${esc(r.dimensionValues[0].value)}: ${num(r.metricValues[0].value)}`).join('\n') + '\n'
    : '— нет\n';
  return m.slice(0, 4090);
}

function buildGscMessage(g) {
  const pct = (x) => `${((x || 0) * 100).toFixed(1)}%`;
  let m = `🔎 <b>Google Search — ${label(cur)}</b>\n<i>Search Console · сравнение с: ${label(prev)}</i>\n\n`;
  if (!g.c) return m + '— нет данных за месяц';
  m += `🖱 Клики: <b>${num(g.c.clicks)}</b>${change(g.c.clicks, g.p?.clicks)}\n`;
  m += `👁 Показы: <b>${num(g.c.impressions)}</b>${change(g.c.impressions, g.p?.impressions)}\n`;
  m += `🎯 CTR: <b>${pct(g.c.ctr)}</b> (было ${pct(g.p?.ctr)})\n`;
  m += `📍 Средняя позиция: <b>${g.c.position.toFixed(1)}</b> (было ${g.p ? g.p.position.toFixed(1) : '—'})\n`;

  const yms = [first3.ym, prev.ym, cur.ym];
  m += `\n<b>📈 3 месяца (клики · показы):</b>\n`;
  m += yms.map((ym) => `• ${shortLabel(ym)}: ${num(g.months[ym]?.clicks)} · ${num(g.months[ym]?.impressions)}`).join('\n') + '\n';

  m += `\n<b>🔤 Топ запросов (клики / показы · позиция):</b>\n`;
  m += g.queries.length
    ? g.queries.map((r, i) => `${i + 1}. ${esc(r.keys[0])} — ${num(r.clicks)} / ${num(r.impressions)} · ${r.position.toFixed(1)}`).join('\n') + '\n'
    : '— нет данных\n';
  m += `\n<b>📄 Топ страниц (клики / показы):</b>\n`;
  m += g.pages.length
    ? g.pages.map((r, i) => `${i + 1}. <code>${path(r.keys[0])}</code> — ${num(r.clicks)} / ${num(r.impressions)}`).join('\n') + '\n'
    : '— нет данных\n';
  m += `\n<b>🚀 Быстрый рост: позиции 5–20, больше всего показов</b>\n`;
  m += g.wins.length
    ? g.wins.map((r) => `• ${esc(r.keys[0])} — ${num(r.impressions)} показов · поз. ${r.position.toFixed(1)} · CTR ${pct(r.ctr)}`).join('\n') + '\n'
    : '— нет\n';
  if (g.lastDay && g.lastDay < cur.end) {
    m += `\n<i>Search Console пока отдаёт данные по ${g.lastDay}; последние дни месяца догрузятся через 2–3 дня.</i>`;
  }
  return m.slice(0, 4090);
}

// --- Telegram -------------------------------------------------------------------
async function send(text) {
  if (DRY_RUN) { console.log(text + '\n' + '-'.repeat(40)); return; }
  const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text, parse_mode: 'HTML', disable_web_page_preview: true }),
  });
  if (!res.ok) throw new Error(`Telegram send failed: ${res.status} ${await res.text()}`);
}

// --- History: every month with data, compact -------------------------------------
const pad = (v, n) => String(v).padStart(n);
const k = (n) => { n = Number(n || 0); return n >= 10000 ? `${(n / 1000).toFixed(0)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)); };
const ymLabel = (ym) => `${MONTHS_SHORT[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;

async function runHistory(token) {
  const today = new Date().toISOString().slice(0, 10);
  const thisMonth = today.slice(0, 7);
  const [ga] = await ga4Batch(token, [{
    dateRanges: [{ startDate: '2015-08-14', endDate: 'yesterday' }],
    dimensions: [{ name: 'yearMonth' }],
    metrics: ['sessions', 'activeUsers', 'newUsers', 'screenPageViews', 'engagementRate', 'averageSessionDuration']
      .map((name) => ({ name })),
    orderBys: [{ dimension: { dimensionName: 'yearMonth' } }],
    limit: 200,
  }]);
  const gaRows = (ga?.rows || []).map((r) => {
    const v = r.metricValues.map((x) => Number(x.value));
    return { ym: r.dimensionValues[0].value.replace(/^(\d{4})(\d{2})$/, '$1-$2'),
      sessions: v[0], users: v[1], newUsers: v[2], views: v[3], eng: v[4], dur: v[5] };
  }).filter((r) => r.sessions > 0);

  let gscRows = [];
  try {
    const start = new Date(); start.setUTCMonth(start.getUTCMonth() - 16, 1);
    const byDate = await gsc(token, { startDate: start.toISOString().slice(0, 10), endDate: today, dimensions: ['date'], rowLimit: 600 });
    const acc = {};
    for (const r of byDate) {
      const ym = r.keys[0].slice(0, 7);
      acc[ym] ??= { ym, clicks: 0, impressions: 0, posW: 0 };
      acc[ym].clicks += r.clicks; acc[ym].impressions += r.impressions; acc[ym].posW += r.position * r.impressions;
    }
    gscRows = Object.values(acc).sort((a, b) => a.ym.localeCompare(b.ym))
      .map((r) => ({ ...r, ctr: r.impressions ? r.clicks / r.impressions : 0, pos: r.impressions ? r.posW / r.impressions : 0 }));
  } catch (err) {
    console.error('Search Console history failed:', err.message);
  }

  const mark = (ym) => (ym === thisMonth ? '*' : ' ');
  let m = `📊 <b>relocation.ge — по месяцам</b>\n`;
  m += `\n<b>Посещаемость</b> (GA4)\n<pre>`;
  m += `Мес     Сесс  Польз  Нов  Просм\n`;
  m += gaRows.map((r) => `${ymLabel(r.ym)}${mark(r.ym)}${pad(k(r.sessions), 5)}${pad(k(r.users), 7)}${pad(k(r.newUsers), 5)}${pad(k(r.views), 7)}`).join('\n');
  m += `</pre>\n<b>Вовлечённость</b> (GA4)\n<pre>`;
  m += `Мес     Вовл  Время  Стр/с\n`;
  m += gaRows.map((r) => `${ymLabel(r.ym)}${mark(r.ym)}${pad((r.eng * 100).toFixed(0) + '%', 5)}${pad(dur(r.dur), 7)}${pad(r.sessions ? (r.views / r.sessions).toFixed(1) : '—', 7)}`).join('\n');
  m += `</pre>\n`;
  if (gscRows.length) {
    m += `<b>Поиск Google</b> (Search Console)\n<pre>`;
    m += `Мес    Клики Показы  CTR   Поз\n`;
    m += gscRows.map((r) => `${ymLabel(r.ym)}${mark(r.ym)}${pad(k(r.clicks), 5)}${pad(k(r.impressions), 7)}${pad((r.ctr * 100).toFixed(1) + '%', 6)}${pad(r.pos.toFixed(1), 6)}`).join('\n');
    m += `</pre>\n`;
  }
  m += `<i>* текущий месяц — неполный. Вовл. — доля вовлечённых сессий, Время — средняя сессия, Стр/с — просмотров на сессию.</i>`;
  return m.slice(0, 4090);
}

// --- Main -----------------------------------------------------------------------
if (CTR_EXPORT) {
  try {
    const token = await getAccessToken();
    const end = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
    const start = new Date(Date.now() - 92 * 864e5).toISOString().slice(0, 10);
    const [pages, pairs] = await Promise.all([
      gsc(token, { startDate: start, endDate: end, dimensions: ['page'], rowLimit: 500 }),
      gsc(token, { startDate: start, endDate: end, dimensions: ['page', 'query'], rowLimit: 5000 }),
    ]);
    const lines = [`CTR_EXPORT_BEGIN ${start} ${end}`,
      ...pages.map((r) => 'P\t' + JSON.stringify(r)),
      ...pairs.map((r) => 'Q\t' + JSON.stringify(r)),
      'CTR_EXPORT_END'];
    await new Promise((resolve) => process.stdout.write(lines.join('\n') + '\n', resolve));
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
  process.exit(0);
}

if (HISTORY) {
  try {
    const msg = await runHistory(await getAccessToken());
    console.log(msg);
    await send(msg);
    console.log('History report sent.');
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
  process.exit(0);
}

try {
  console.log(`Monthly report for ${cur.ym} (${cur.start}..${cur.end}), compared with ${prev.ym}.`);
  const token = await getAccessToken();
  await send(buildGa4Message(await runGa4(token)));
  console.log('GA4 monthly report sent.');
  try {
    await send(buildGscMessage(await runGsc(token)));
    console.log('Search Console monthly report sent.');
  } catch (err) {
    console.error('Search Console section failed:', err.message);
  }
} catch (err) {
  console.error(err);
  process.exit(1);
}
