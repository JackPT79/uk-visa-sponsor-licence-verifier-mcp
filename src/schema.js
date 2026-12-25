export const DEFAULT_COMPANIES = [
  'Monzo Bank Ltd',
  'Revolut Ltd',
  'Stripe Payments UK Ltd',
];

export const VALID_MODES = ['check', 'search', 'changes'];
export const VALID_CHANGE_TYPES = ['added', 'removed', 'changed'];
const KNOWN_FIELDS = new Set([
  'mode', 'companies', 'companyName', 'query', 'town', 'county', 'route', 'rating',
  'minConfidence', 'maxMatches', 'limit', 'previousRegisterCsvUrl', 'changeTypes', 'refreshRegister',
]);

function clampNumber(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function cleanString(val) {
  return typeof val === 'string' ? val.trim() : '';
}

export function normalizeRunInput(rawInput) {
  const warnings = [];
  if (rawInput == null || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    if (rawInput != null) warnings.push('Input was not a JSON object; using default example companies.');
    return {
      mode: 'check',
      companies: [...DEFAULT_COMPANIES],
      query: '',
      town: '',
      county: '',
      route: '',
      rating: '',
      minConfidence: 0.72,
      maxMatches: 3,
      limit: 25,
      previousRegisterCsvUrl: '',
      changeTypes: [...VALID_CHANGE_TYPES],
      refreshRegister: false,
      warnings,
    };
  }

  for (const field of Object.keys(rawInput)) {
    if (!KNOWN_FIELDS.has(field)) {
      warnings.push(`Ignored unknown input field: "${field}"`);
    }
  }

  const rawMode = cleanString(rawInput.mode).toLowerCase();
  const mode = VALID_MODES.includes(rawMode) ? rawMode : 'check';
  if (rawMode && !VALID_MODES.includes(rawMode)) {
    warnings.push(`Unknown mode "${rawMode}"; defaulted to "check".`);
  }

  const companies = [];
  if (Array.isArray(rawInput.companies)) {
    for (const item of rawInput.companies) {
      const s = cleanString(item);
      if (s) companies.push(s);
    }
  } else if (typeof rawInput.companies === 'string' && rawInput.companies.trim()) {
    companies.push(rawInput.companies.trim());
  }
  const singleCompany = cleanString(rawInput.companyName);
  if (singleCompany && !companies.includes(singleCompany)) {
    companies.push(singleCompany);
  }
  if (mode === 'check' && companies.length === 0) {
    companies.push(...DEFAULT_COMPANIES);
    if (Object.keys(rawInput).length > 0) {
      warnings.push('No company names provided for check mode; using default example companies.');
    }
  }

  const rawChangeTypes = Array.isArray(rawInput.changeTypes)
    ? rawInput.changeTypes.map((c) => cleanString(c).toLowerCase()).filter((c) => VALID_CHANGE_TYPES.includes(c))
    : [];
  const changeTypes = rawChangeTypes.length ? [...new Set(rawChangeTypes)] : [...VALID_CHANGE_TYPES];

  const prevUrl = cleanString(rawInput.previousRegisterCsvUrl);
  let previousRegisterCsvUrl = '';
  if (prevUrl) {
    try {
      const parsed = new URL(prevUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        previousRegisterCsvUrl = parsed.toString();
      } else {
        warnings.push('Ignored previousRegisterCsvUrl because it must use http or https.');
      }
    } catch {
      warnings.push('Ignored invalid previousRegisterCsvUrl.');
    }
  }

  return {
    mode,
    companies: companies.slice(0, 500),
    query: cleanString(rawInput.query),
    town: cleanString(rawInput.town),
    county: cleanString(rawInput.county),
    route: cleanString(rawInput.route),
    rating: cleanString(rawInput.rating),
    minConfidence: clampNumber(rawInput.minConfidence, 0.72, 0.1, 1),
    maxMatches: Math.round(clampNumber(rawInput.maxMatches, 3, 1, 20)),
    limit: Math.round(clampNumber(rawInput.limit, 25, 1, 500)),
    previousRegisterCsvUrl,
    changeTypes,
    refreshRegister: Boolean(rawInput.refreshRegister),
    warnings,
  };
}
