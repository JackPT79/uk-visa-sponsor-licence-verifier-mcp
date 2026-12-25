import { normalizeText, similarityScore, stripLegalSuffixes, tokenize } from './normalize.js';

function matchesFilters(emp, filters) {
  if (filters.town && !emp.normTown.includes(filters.town)) return false;
  if (filters.county && !emp.normCounty.includes(filters.county)) return false;
  if (filters.rating && !emp.normRating.includes(filters.rating)) return false;
  if (filters.route && !emp.normRoutes.some((r) => r.includes(filters.route))) return false;
  return true;
}

function formatEmployerMatch(emp, confidence, matchType) {
  return {
    organisationName: emp.organisationName,
    townCity: emp.townCity,
    county: emp.county,
    typeAndRating: emp.typeAndRating,
    routes: emp.routes,
    primaryRoute: emp.primaryRoute,
    rowCount: emp.rowCount,
    confidence,
    matchType,
  };
}

export function verifyCompany(index, opts) {
  const rawQuery = String(opts.companyName || opts.query || '').trim();
  const minConfidence = typeof opts.minConfidence === 'number' ? opts.minConfidence : 0.72;
  const maxMatches = typeof opts.maxMatches === 'number' ? opts.maxMatches : 3;
  const filters = {
    town: normalizeText(opts.town),
    county: normalizeText(opts.county),
    route: normalizeText(opts.route),
    rating: normalizeText(opts.rating),
  };
  const checkedAt = new Date().toISOString();

  const normFull = normalizeText(rawQuery);
  const normCore = stripLegalSuffixes(normFull);
  const queryTokens = tokenize(normCore);

  if (!normFull) {
    return {
      mode: 'check',
      query: rawQuery,
      licensed: false,
      status: 'NOT_FOUND',
      confidence: 0,
      organisationName: '',
      townCity: '',
      county: '',
      typeAndRating: '',
      primaryRoute: '',
      routes: [],
      bestMatch: null,
      matches: [],
      registerDate: index.registerDate,
      sourceUrl: index.sourceUrl,
      checkedAt,
    };
  }

  const scored = new Map();
  const addCandidate = (idx, confidence, matchType) => {
    const emp = index.employers[idx];
    if (!matchesFilters(emp, filters)) return;
    const prev = scored.get(idx);
    if (!prev || confidence > prev.confidence) {
      scored.set(idx, { emp, confidence, matchType });
    }
  };

  // 1. Exact full normalized name match
  for (const idx of index.exactMap.get(normFull) || []) {
    addCandidate(idx, 1, 'exact');
  }

  // 2. Core legal-suffix-stripped exact match (e.g. "Monzo Bank Limited" -> "Monzo Bank Ltd")
  for (const idx of index.coreMap.get(normCore) || []) {
    addCandidate(idx, 0.97, 'normalized-exact');
  }

  // 3. Trading-as alias exact match (e.g. "Deliveroo" -> "Roofoods Ltd t/a Deliveroo")
  for (const idx of index.aliasMap.get(normFull) || []) {
    addCandidate(idx, 0.95, 'trading-alias');
  }
  if (normCore !== normFull) {
    for (const idx of index.aliasMap.get(normCore) || []) {
      addCandidate(idx, 0.95, 'trading-alias');
    }
  }

  // 4. Fuzzy candidate retrieval via token index (only if we don't already have >= maxMatches exact hits)
  if (scored.size < maxMatches) {
    const candidateIndices = new Set();
    for (const token of queryTokens) {
      const list = index.tokenIndex.get(token);
      if (list) {
        for (const idx of list) candidateIndices.add(idx);
      }
    }

    // Typo fallback: if exact tokens produced few candidates, check 3-char prefixes
    if (candidateIndices.size < 25) {
      for (const token of queryTokens) {
        if (token.length >= 3) {
          const list = index.prefixIndex.get(token.slice(0, 3));
          if (list) {
            for (const idx of list) {
              candidateIndices.add(idx);
              if (candidateIndices.size >= 4000) break;
            }
          }
        }
      }
    }

    for (const idx of candidateIndices) {
      if (scored.has(idx)) continue;
      const emp = index.employers[idx];
      if (!matchesFilters(emp, filters)) continue;
      let score = similarityScore(normCore, emp.normCore, queryTokens, emp.tokens);
      for (const alias of emp.aliases) {
        const aliasScore = similarityScore(normCore, alias, queryTokens, tokenize(alias));
        if (aliasScore > score) score = aliasScore;
      }
      if (score >= Math.max(0.45, minConfidence - 0.15)) {
        addCandidate(idx, score, 'fuzzy');
      }
    }
  }

  const ranked = [...scored.values()]
    .sort((a, b) => {
      if (b.confidence !== a.confidence) return b.confidence - a.confidence;
      if (b.emp.routes.length !== a.emp.routes.length) return b.emp.routes.length - a.emp.routes.length;
      return a.emp.organisationName.localeCompare(b.emp.organisationName);
    })
    .slice(0, maxMatches)
    .map((x) => formatEmployerMatch(x.emp, x.confidence, x.matchType));

  const top = ranked[0] || null;
  const licensed = Boolean(top && top.confidence >= minConfidence);
  const bestMatch = licensed ? top : null;

  return {
    mode: 'check',
    query: rawQuery,
    licensed,
    status: licensed ? 'LICENSED' : 'NOT_FOUND',
    confidence: top ? top.confidence : 0,
    organisationName: bestMatch ? bestMatch.organisationName : '',
    townCity: bestMatch ? bestMatch.townCity : '',
    county: bestMatch ? bestMatch.county : '',
    typeAndRating: bestMatch ? bestMatch.typeAndRating : '',
    primaryRoute: bestMatch ? bestMatch.primaryRoute : '',
    routes: bestMatch ? bestMatch.routes : [],
    bestMatch,
    matches: ranked,
    registerDate: index.registerDate,
    sourceUrl: index.sourceUrl,
    checkedAt,
  };
}

export function searchSponsors(index, opts = {}) {
  const rawQuery = String(opts.query || '').trim();
  const limit = Math.min(500, Math.max(1, Number(opts.limit) || 25));
  const filters = {
    town: normalizeText(opts.town),
    county: normalizeText(opts.county),
    route: normalizeText(opts.route),
    rating: normalizeText(opts.rating),
  };
  const normQuery = normalizeText(rawQuery);
  const normCore = stripLegalSuffixes(normQuery);
  const queryTokens = tokenize(normCore);
  const checkedAt = new Date().toISOString();

  const matches = [];
  for (const emp of index.employers) {
    if (!matchesFilters(emp, filters)) continue;
    if (!normQuery) {
      matches.push({ emp, confidence: 1 });
      continue;
    }
    if (emp.normFull === normQuery || emp.normCore === normCore) {
      matches.push({ emp, confidence: 1 });
    } else if (emp.normFull.includes(normQuery) || emp.aliases.some((a) => a.includes(normQuery))) {
      matches.push({ emp, confidence: 0.9 });
    } else if (queryTokens.length > 0 && queryTokens.every((t) => emp.normFull.includes(t))) {
      matches.push({ emp, confidence: 0.85 });
    }
  }

  matches.sort((a, b) => {
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    if (b.emp.routes.length !== a.emp.routes.length) return b.emp.routes.length - a.emp.routes.length;
    return a.emp.organisationName.localeCompare(b.emp.organisationName);
  });

  const totalMatches = matches.length;
  const items = matches.slice(0, limit).map(({ emp, confidence }) => ({
    mode: 'search',
    query: rawQuery || filters.town || filters.route || filters.rating || '*',
    licensed: true,
    status: 'LICENSED',
    confidence,
    organisationName: emp.organisationName,
    townCity: emp.townCity,
    county: emp.county,
    typeAndRating: emp.typeAndRating,
    primaryRoute: emp.primaryRoute,
    routes: emp.routes,
    rowCount: emp.rowCount,
    registerDate: index.registerDate,
    sourceUrl: index.sourceUrl,
    checkedAt,
  }));

  return {
    mode: 'search',
    query: rawQuery,
    filters: {
      town: opts.town || '',
      county: opts.county || '',
      route: opts.route || '',
      rating: opts.rating || '',
    },
    totalMatches,
    returned: items.length,
    registerDate: index.registerDate,
    sourceUrl: index.sourceUrl,
    items,
  };
}
