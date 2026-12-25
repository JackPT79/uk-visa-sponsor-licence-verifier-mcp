import { parseSponsorRegisterCsv } from './csv.js';
import { extractTradingAliases, normalizeText, stripLegalSuffixes, tokenize } from './normalize.js';

export const CONTENT_API_URL =
  'https://www.gov.uk/api/content/government/publications/register-of-licensed-sponsors-workers';
export const PUBLICATION_PAGE_URL =
  'https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers';
export const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;

export function extractDateFromUrl(url, fallbackIso = null) {
  if (url) {
    const m = String(url).match(/(20\d{2}-\d{2}-\d{2})/);
    if (m) return m[1];
  }
  if (fallbackIso) {
    const m = String(fallbackIso).match(/(20\d{2}-\d{2}-\d{2})/);
    if (m) return m[1];
  }
  return new Date().toISOString().slice(0, 10);
}

export async function discoverLatestCsv({ fetchImpl = fetch } = {}) {
  try {
    const res = await fetchImpl(CONTENT_API_URL, {
      headers: { accept: 'application/json', 'user-agent': 'uk-visa-sponsor-licence-verifier-mcp/1.0' },
    });
    if (res.ok) {
      const json = await res.json();
      const attachments = json?.details?.attachments || [];
      const csvAttachment =
        attachments.find((a) => a?.content_type === 'text/csv' || String(a?.url || '').toLowerCase().endsWith('.csv')) ||
        null;
      if (csvAttachment?.url) {
        return {
          csvUrl: csvAttachment.url,
          registerDate: extractDateFromUrl(csvAttachment.url, json.public_updated_at || json.updated_at),
          updatedAt: json.public_updated_at || json.updated_at || null,
          title: csvAttachment.title || 'Register of Worker and Temporary Worker licensed sponsors',
          discoveryMethod: 'govuk-content-api',
        };
      }
    }
  } catch {
    // Fall back to scraping the GOV.UK publication HTML page.
  }

  const pageRes = await fetchImpl(PUBLICATION_PAGE_URL, {
    headers: { accept: 'text/html', 'user-agent': 'uk-visa-sponsor-licence-verifier-mcp/1.0' },
  });
  if (!pageRes.ok) {
    throw new Error(`Failed to discover GOV.UK sponsor CSV (HTTP ${pageRes.status})`);
  }
  const html = await pageRes.text();
  const match = html.match(/https:\/\/assets\.publishing\.service\.gov\.uk\/[^"'\s<>]+\.csv/i);
  if (!match) {
    throw new Error('Could not find a CSV download URL on the GOV.UK sponsor register page.');
  }
  return {
    csvUrl: match[0],
    registerDate: extractDateFromUrl(match[0]),
    updatedAt: null,
    title: 'Register of Worker and Temporary Worker licensed sponsors',
    discoveryMethod: 'govuk-html-fallback',
  };
}

export function buildRegisterIndex(rows, meta = {}) {
  const grouped = new Map();

  for (const row of rows) {
    const normFull = normalizeText(row.organisationName);
    if (!normFull) continue;
    const normTown = normalizeText(row.townCity);
    const canonicalKey = `${normFull}|${normTown}`;

    let entry = grouped.get(canonicalKey);
    if (!entry) {
      const normCore = stripLegalSuffixes(normFull);
      entry = {
        canonicalKey,
        organisationName: row.organisationName,
        townCity: row.townCity,
        county: row.county,
        normFull,
        normCore,
        normTown,
        normCounty: normalizeText(row.county),
        aliases: extractTradingAliases(row.organisationName),
        tokens: tokenize(normCore),
        ratingsSet: new Set(),
        routesSet: new Set(),
        rowCount: 0,
      };
      grouped.set(canonicalKey, entry);
    }

    if (!entry.county && row.county) {
      entry.county = row.county;
      entry.normCounty = normalizeText(row.county);
    }
    if (row.typeAndRating) entry.ratingsSet.add(row.typeAndRating);
    if (row.route) entry.routesSet.add(row.route);
    entry.rowCount += 1;
  }

  const employers = [];
  const exactMap = new Map();
  const coreMap = new Map();
  const aliasMap = new Map();
  const tokenIndex = new Map();
  const prefixIndex = new Map();

  const pushMap = (map, key, idx) => {
    if (!key) return;
    let list = map.get(key);
    if (!list) {
      list = [];
      map.set(key, list);
    }
    list.push(idx);
  };

  for (const entry of grouped.values()) {
    const routes = [...entry.routesSet].sort((a, b) => a.localeCompare(b));
    const ratings = [...entry.ratingsSet].sort((a, b) => a.localeCompare(b));
    const primaryRoute = routes.includes('Skilled Worker') ? 'Skilled Worker' : routes[0] || '';
    const typeAndRating = ratings.join('; ');

    const idx = employers.length;
    const employer = {
      canonicalKey: entry.canonicalKey,
      organisationName: entry.organisationName,
      townCity: entry.townCity,
      county: entry.county,
      typeAndRating,
      ratings,
      routes,
      primaryRoute,
      rowCount: entry.rowCount,
      normFull: entry.normFull,
      normCore: entry.normCore,
      normTown: entry.normTown,
      normCounty: entry.normCounty,
      normRating: normalizeText(typeAndRating),
      normRoutes: routes.map(normalizeText),
      aliases: entry.aliases,
      tokens: entry.tokens,
    };
    employers.push(employer);

    pushMap(exactMap, employer.normFull, idx);
    pushMap(coreMap, employer.normCore, idx);
    for (const alias of employer.aliases) {
      pushMap(aliasMap, alias, idx);
    }
    for (const token of employer.tokens) {
      pushMap(tokenIndex, token, idx);
      if (token.length >= 3) {
        pushMap(prefixIndex, token.slice(0, 3), idx);
      }
    }
  }

  return {
    registerDate: meta.registerDate || extractDateFromUrl(meta.csvUrl),
    sourceUrl: meta.csvUrl || PUBLICATION_PAGE_URL,
    updatedAt: meta.updatedAt || null,
    discoveryMethod: meta.discoveryMethod || 'direct',
    loadedAt: new Date().toISOString(),
    rawRowCount: rows.length,
    employerCount: employers.length,
    employers,
    exactMap,
    coreMap,
    aliasMap,
    tokenIndex,
    prefixIndex,
  };
}

export async function fetchAndBuildRegister({ fetchImpl = fetch, csvUrl = null } = {}) {
  const meta = csvUrl
    ? { csvUrl, registerDate: extractDateFromUrl(csvUrl), updatedAt: null, discoveryMethod: 'explicit-url' }
    : await discoverLatestCsv({ fetchImpl });

  const res = await fetchImpl(meta.csvUrl, {
    headers: { 'user-agent': 'uk-visa-sponsor-licence-verifier-mcp/1.0' },
  });
  if (!res.ok) {
    throw new Error(`Failed to download GOV.UK sponsor CSV from ${meta.csvUrl} (HTTP ${res.status})`);
  }
  const csvText = await res.text();
  const rows = parseSponsorRegisterCsv(csvText);
  if (rows.length === 0) {
    throw new Error(`GOV.UK sponsor CSV at ${meta.csvUrl} contained 0 valid rows.`);
  }
  return buildRegisterIndex(rows, meta);
}

export function createRegisterStore({ fetchImpl = fetch, ttlMs = DEFAULT_TTL_MS } = {}) {
  let cached = null;
  let loadedAtMs = 0;
  let inflight = null;

  async function getRegister({ refresh = false } = {}) {
    const expired = !cached || Date.now() - loadedAtMs >= ttlMs;
    if (!refresh && !expired) return cached;
    if (inflight) return inflight;
    inflight = fetchAndBuildRegister({ fetchImpl })
      .then((index) => {
        cached = index;
        loadedAtMs = Date.now();
        return index;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  }

  function getCachedMeta() {
    if (!cached) return { registerLoaded: false, registerDate: null, employerCount: 0, rawRowCount: 0, sourceUrl: null };
    return {
      registerLoaded: true,
      registerDate: cached.registerDate,
      employerCount: cached.employerCount,
      rawRowCount: cached.rawRowCount,
      sourceUrl: cached.sourceUrl,
      loadedAt: cached.loadedAt,
    };
  }

  return { getRegister, getCachedMeta };
}
