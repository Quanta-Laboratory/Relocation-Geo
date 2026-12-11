// One-off / on-demand: where does relocation.ge demand come from, by country
// and language? Prints plain-text tables to the job log (nothing is sent).
// Used to decide which site languages to add.
//
// Secrets: GA4_PROPERTY_ID, GA_SERVICE_ACCOUNT_JSON (needs GA4 + Search Console
// read access). Optional: DAYS (default 180), GSC_SITE_URL.

import crypto from 'node:crypto';

const { GA4_PROPERTY_ID, GA_SERVICE_ACCOUNT_JSON } = process.env;
const GSC_SITE_URL = process.env.GSC_SITE_URL || 'sc-domain:relocation.ge';
const DAYS = Number(process.env.DAYS || 180);
for (const [k, v] of Object.entries({ GA4_PROPERTY_ID, GA_SERVICE_ACCOUNT_JSON })) {
  if (!v) { console.error(`Missing required env var: ${k}`); process.exit(1); }
}
const end = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
const start = new Date(Date.now() - (DAYS + 2) * 864e5).toISOString().slice(0, 10);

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
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${input}.${sig}` }),
  });
  if (!res.ok) throw new Error(`Token exchange failed: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

async function gsc(token, body) {
  const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(GSC_SITE_URL)}/searchAnalytics/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataState: 'all', startDate: start, endDate: end, ...body }),
  });
  if (!res.ok) throw new Error(`GSC API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()).rows || [];
}

async function ga4(token, dim, limit) {
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${GA4_PROPERTY_ID}:runReport`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      dateRanges: [{ startDate: start, endDate: end }], dimensions: [{ name: dim }],
      metrics: [{ name: 'sessions' }, { name: 'activeUsers' }],
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit,
    }),
  });
  if (!res.ok) throw new Error(`GA4 API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return ((await res.json()).rows || []).map((r) => [r.dimensionValues[0].value, ...r.metricValues.map((m) => Number(m.value))]);
}

// Script of a query string -> rough language bucket.
function bucket(q) {
  if (/[Ⴀ-ჿ]/.test(q)) return 'Georgian script';
  if (/[԰-֏]/.test(q)) return 'Armenian script';
  if (/[֐-׿]/.test(q)) return 'Hebrew script';
  if (/[پچژگیک]/.test(q)) return 'Persian (Arabic script)';
  if (/[؀-ۿ]/.test(q)) return 'Arabic script';
  if (/[぀-ヿ]/.test(q)) return 'Japanese (kana)';
  if (/[가-힯]/.test(q)) return 'Korean';
  if (/[一-鿿]/.test(q)) return 'Chinese (Han)';
  if (/[Ѐ-ӿ]/.test(q)) return /[іїєґ]/i.test(q) ? 'Ukrainian (Cyrillic)' : 'Russian/other Cyrillic';
  if (/[฀-๿]/.test(q)) return 'Thai';
  if (/[ऀ-ॿ]/.test(q)) return 'Devanagari (Hindi)';
  if (/[ğışİĞŞ]/.test(q)) return 'Turkish';
  if (/[əƏ]/.test(q)) return 'Azerbaijani';
  if (/[äöüß]/i.test(q)) return 'German-like Latin';
  if (/[àâçéèêëîïôûùœ]/i.test(q)) return 'French-like Latin';
  if (/[ñ¿¡áíóú]/i.test(q)) return 'Spanish/Portuguese-like Latin';
  if (/[ąćęłńśźż]/i.test(q)) return 'Polish';
  return 'Plain Latin (mostly English)';
}

const pad = (s, n) => String(s).slice(0, n).padEnd(n);
const num = (v, n = 9) => String(Math.round(v)).padStart(n);
function table(title, head, rows) {
  console.log(`\n=== ${title} ===`);
  console.log(head);
  for (const r of rows) console.log(r);
}

const token = await getAccessToken();
console.log(`Period: ${start} .. ${end} (${DAYS} days), site ${GSC_SITE_URL}`);

const [countries, queries, pages, gaCountry, gaLang] = await Promise.all([
  gsc(token, { dimensions: ['country'], rowLimit: 60 }),
  gsc(token, { dimensions: ['query'], rowLimit: 25000 }),
  gsc(token, { dimensions: ['page'], rowLimit: 25000 }),
  ga4(token, 'country', 40),
  ga4(token, 'language', 40),
]);

const tot = countries.reduce((a, r) => a + r.impressions, 0) || 1;
table('Search Console: countries by impressions', `${pad('country', 8)}${num('impr')}${num('clicks')}   share`,
  countries.sort((a, b) => b.impressions - a.impressions).slice(0, 40)
    .map((r) => `${pad(r.keys[0], 8)}${num(r.impressions)}${num(r.clicks)}   ${(100 * r.impressions / tot).toFixed(1)}%`));

const qb = {};
for (const r of queries) {
  const b = bucket(r.keys[0]);
  (qb[b] ||= { impressions: 0, clicks: 0, n: 0, top: [] });
  qb[b].impressions += r.impressions; qb[b].clicks += r.clicks; qb[b].n++;
  if (qb[b].top.length < 5) qb[b].top.push(r.keys[0]);
}
table('Search Console: queries by script/language (anonymised long tail excluded by Google)', `${pad('bucket', 32)}${num('queries')}${num('impr')}${num('clicks')}  examples`,
  Object.entries(qb).sort((a, b) => b[1].impressions - a[1].impressions)
    .map(([k, v]) => `${pad(k, 32)}${num(v.n)}${num(v.impressions)}${num(v.clicks)}  ${v.top.slice(0, 3).join(' | ')}`));

const pl = {};
for (const r of pages) {
  const m = new URL(r.keys[0]).pathname.match(/^\/([a-z]{2})\//);
  const l = m ? m[1] : '(root/other)';
  (pl[l] ||= { impressions: 0, clicks: 0, pages: 0 });
  pl[l].impressions += r.impressions; pl[l].clicks += r.clicks; pl[l].pages++;
}
table('Search Console: site language section', `${pad('lang', 14)}${num('pages')}${num('impr')}${num('clicks')}`,
  Object.entries(pl).sort((a, b) => b[1].impressions - a[1].impressions)
    .map(([k, v]) => `${pad(k, 14)}${num(v.pages)}${num(v.impressions)}${num(v.clicks)}`));

table('GA4: sessions by country', `${pad('country', 28)}${num('sessions')}${num('users')}`,
  gaCountry.map(([k, s, u]) => `${pad(k, 28)}${num(s)}${num(u)}`));
table('GA4: sessions by browser language', `${pad('language', 28)}${num('sessions')}${num('users')}`,
  gaLang.map(([k, s, u]) => `${pad(k, 28)}${num(s)}${num(u)}`));
