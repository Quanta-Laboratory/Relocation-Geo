/**
 * Never show an empty 404. When the static assets have no page for a URL, send
 * the visitor to the closest page that does exist:
 *
 *   1. a known renamed/mistyped address (REDIRECTS)          → 301
 *   2. the nearest existing parent path (/ru/x/garbage → /ru/x/)  → 301
 *   3. the same page in English, if this language lacks it    → 302
 *   4. the language home if it exists, otherwise /en/          → 302
 *
 * Temporary (302) for 3–4 so that browsers and search engines do not cache a
 * guess permanently; once a translation or hub appears it takes over at once.
 * Files (anything with an extension) and non-GET requests keep a plain 404.
 */

const LOCALES = ["en", "ka", "ru", "uk", "de", "fr", "he", "zh", "ja", "ko", "tr", "ar"];
const DEFAULT_HOME = "/en/";

/** Old or mistyped slugs → correct slug. Applies in every language. */
const REDIRECTS: Record<string, string> = {
  "study-residence-permit-georgia": "student-visa-and-residence-georgia",
  "health-insurance-in-georgia": "health-insurance-in-georgia-for-foreigners",
  "property-tax-declaration-georgia-2026": "property-tax-declaration-georgia",
};

type Assets = { fetch(input: Request | string): Promise<Response> };

async function exists(assets: Assets, origin: string, path: string): Promise<boolean> {
  const res = await assets.fetch(new Request(origin + path, { method: "HEAD", redirect: "manual" }));
  return res.status >= 200 && res.status < 400;
}

function redirect(origin: string, path: string, search: string, status: 301 | 302): Response {
  return new Response(null, {
    status,
    headers: {
      location: origin + path + search,
      "cache-control": status === 301 ? "public, max-age=86400" : "no-store",
    },
  });
}

export async function handleNotFound(request: Request, assets: Assets): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const url = new URL(request.url);
  const { origin, search } = url;

  // Collapse "//", drop trailing junk like "/." and lowercase the path.
  const parts = decodeURIComponent(url.pathname)
    .toLowerCase()
    .split("/")
    .filter((p) => p && p !== "." && p !== "..");

  // Real files (images, .json, .xml…) stay a normal 404.
  if (parts.length && /\.[a-z0-9]{1,5}$/.test(parts[parts.length - 1])) return null;

  const lang = LOCALES.includes(parts[0]) ? parts[0] : null;
  const rest = lang ? parts.slice(1) : parts;
  const prefix = lang ? `/${lang}/` : "/en/";

  // 1. Known renamed slugs.
  if (rest.length && REDIRECTS[rest[0]]) {
    const target = prefix + REDIRECTS[rest[0]] + "/";
    if (await exists(assets, origin, target)) return redirect(origin, target, search, 301);
    const en = "/en/" + REDIRECTS[rest[0]] + "/";
    if (await exists(assets, origin, en)) return redirect(origin, en, search, 302);
  }

  // 2. Nearest existing parent: /ru/car-insurance-in-georgia/jhg → /ru/car-insurance-in-georgia/
  //    Also fixes case and double slashes when the cleaned path itself exists.
  //    Without a language prefix (/car-insurance-in-georgia) try it under /en/.
  for (let n = rest.length; n >= 1; n--) {
    const candidate = prefix + rest.slice(0, n).join("/") + "/";
    if (candidate !== url.pathname && (await exists(assets, origin, candidate))) {
      return redirect(origin, candidate, search, 301);
    }
  }

  // 3. Page not translated into this language yet → English version.
  if (lang && lang !== "en" && rest.length) {
    for (let n = rest.length; n >= 1; n--) {
      const candidate = "/en/" + rest.slice(0, n).join("/") + "/";
      if (await exists(assets, origin, candidate)) return redirect(origin, candidate, search, 302);
    }
  }

  // 4. Home page of the language, or the English home.
  const home = lang ? `/${lang}/` : DEFAULT_HOME;
  if (home !== url.pathname && (await exists(assets, origin, home))) {
    return redirect(origin, home, "", 302);
  }
  if (url.pathname === DEFAULT_HOME) return null; // never loop
  return redirect(origin, DEFAULT_HOME, "", 302);
}
