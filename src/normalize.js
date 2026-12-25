const LEGAL_SUFFIXES = new Set([
  'limited', 'ltd', 'plc', 'llp', 'lp', 'cic', 'inc', 'corp', 'corporation',
  'uk', 'u k', 'group', 'holdings', 'holding', 'co', 'company',
]);

export function normalizeText(value) {
  if (value == null) return '';
  return String(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function stripLegalSuffixes(norm) {
  if (!norm) return '';
  const parts = norm.split(' ');
  while (parts.length > 1 && LEGAL_SUFFIXES.has(parts[parts.length - 1])) {
    parts.pop();
  }
  return parts.join(' ');
}

export function extractTradingAliases(rawName) {
  if (!rawName) return [];
  const aliases = [];
  const match = String(rawName).match(/(?:\bt\/a\b|\btrading as\b|\bformerly\b)\s+(.+)$/i);
  if (match && match[1]) {
    const aliasNorm = normalizeText(match[1]);
    if (aliasNorm) {
      aliases.push(aliasNorm);
      const core = stripLegalSuffixes(aliasNorm);
      if (core && core !== aliasNorm) aliases.push(core);
    }
  }
  return aliases;
}

export function tokenize(norm) {
  if (!norm) return [];
  const seen = new Set();
  const out = [];
  for (const t of norm.split(' ')) {
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

function bigrams(str) {
  const s = str.replace(/\s+/g, '');
  if (s.length < 2) return [s];
  const out = [];
  for (let i = 0; i < s.length - 1; i += 1) {
    out.push(s.slice(i, i + 2));
  }
  return out;
}

export function diceSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const bgA = bigrams(a);
  const bgB = bigrams(b);
  const counts = new Map();
  for (const g of bgA) counts.set(g, (counts.get(g) || 0) + 1);
  let matches = 0;
  for (const g of bgB) {
    const c = counts.get(g) || 0;
    if (c > 0) {
      matches += 1;
      counts.set(g, c - 1);
    }
  }
  return (2 * matches) / (bgA.length + bgB.length);
}

export function levenshteinSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > Math.max(lenA, lenB) * 0.6) return 0;
  const prev = new Uint16Array(lenB + 1);
  const curr = new Uint16Array(lenB + 1);
  for (let j = 0; j <= lenB; j += 1) prev[j] = j;
  for (let i = 1; i <= lenA; i += 1) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lenB; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      curr[j] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
    }
    prev.set(curr);
  }
  return 1 - prev[lenB] / Math.max(lenA, lenB);
}

export function tokenJaccard(tokensA, tokensB) {
  if (!tokensA.length || !tokensB.length) return 0;
  const setB = new Set(tokensB);
  let inter = 0;
  for (const t of tokensA) {
    if (setB.has(t)) inter += 1;
  }
  const union = tokensA.length + tokensB.length - inter;
  return union === 0 ? 0 : inter / union;
}

export function similarityScore(queryCore, targetCore, queryTokens, targetTokens) {
  if (!queryCore || !targetCore) return 0;
  if (queryCore === targetCore) return 1;
  const dice = diceSimilarity(queryCore, targetCore);
  const jaccard = tokenJaccard(queryTokens, targetTokens);
  const lev = queryCore.length <= 40 && targetCore.length <= 40 ? levenshteinSimilarity(queryCore, targetCore) : dice;
  let score = 0.4 * dice + 0.25 * jaccard + 0.35 * lev;
  if (lev >= 0.82) score = Math.max(score, lev * 0.92);

  // Boost clean prefix or whole-word containment
  if (targetCore.startsWith(queryCore + ' ') || queryCore.startsWith(targetCore + ' ')) {
    const ratio = Math.min(queryCore.length, targetCore.length) / Math.max(queryCore.length, targetCore.length);
    score = Math.max(score, 0.78 + 0.14 * ratio);
  } else if (
    queryCore.length >= 4 &&
    (targetCore.includes(' ' + queryCore + ' ') || targetCore.endsWith(' ' + queryCore))
  ) {
    const ratio = queryCore.length / targetCore.length;
    score = Math.max(score, 0.74 + 0.14 * ratio);
  }

  return Math.min(0.94, Math.round(score * 1000) / 1000);
}
