import { gunzipSync, gzipSync } from 'node:zlib';
import { normalizeText } from './normalize.js';

export const SNAPSHOT_STORE_NAME = 'uk-visa-sponsor-snapshots';
export const SNAPSHOT_RECORD_NAME = 'LATEST_SNAPSHOT.json.gz';

export function createSnapshotPayload(index) {
  const entries = {};
  for (const emp of index.employers) {
    entries[emp.canonicalKey] = [
      emp.organisationName,
      emp.townCity,
      emp.county,
      emp.typeAndRating,
      emp.routes,
    ];
  }
  return {
    version: 1,
    registerDate: index.registerDate,
    sourceUrl: index.sourceUrl,
    employerCount: index.employerCount,
    savedAt: new Date().toISOString(),
    entries,
  };
}

export function encodeSnapshot(payload) {
  return gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
}

export function decodeSnapshot(raw) {
  if (!raw) return null;
  if (Buffer.isBuffer(raw) || raw instanceof Uint8Array) {
    const buf = Buffer.from(raw);
    const jsonText = buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf).toString('utf8') : buf.toString('utf8');
    return JSON.parse(jsonText);
  }
  if (typeof raw === 'string') return JSON.parse(raw);
  if (typeof raw === 'object' && raw.entries) return raw;
  return null;
}

function entryToRecord(arr) {
  const [organisationName = '', townCity = '', county = '', typeAndRating = '', routes = []] = arr || [];
  return {
    organisationName,
    townCity,
    county,
    typeAndRating,
    routes: Array.isArray(routes) ? routes : [],
    primaryRoute: Array.isArray(routes) && routes.includes('Skilled Worker') ? 'Skilled Worker' : (routes[0] || ''),
  };
}

function matchesDiffFilters(rec, townFilter, routeFilter) {
  if (townFilter && !normalizeText(rec.townCity).includes(townFilter)) return false;
  if (routeFilter && !rec.routes.some((r) => normalizeText(r).includes(routeFilter))) return false;
  return true;
}

export function diffRegisters(previousSnapshot, currentIndex, opts = {}) {
  const checkedAt = new Date().toISOString();
  const limit = Math.min(500, Math.max(1, Number(opts.limit) || 25));
  const allowedTypes = new Set(
    Array.isArray(opts.changeTypes) && opts.changeTypes.length
      ? opts.changeTypes.map((t) => String(t).toLowerCase())
      : ['added', 'removed', 'changed'],
  );
  const townFilter = normalizeText(opts.town);
  const routeFilter = normalizeText(opts.route);

  if (!previousSnapshot || !previousSnapshot.entries) {
    return {
      mode: 'changes',
      baseline: true,
      previousRegisterDate: null,
      registerDate: currentIndex.registerDate,
      sourceUrl: currentIndex.sourceUrl,
      summary: { added: 0, removed: 0, changed: 0, totalChanges: 0 },
      items: [
        {
          mode: 'changes',
          query: 'register-baseline',
          licensed: true,
          status: 'BASELINE_SAVED',
          confidence: 1,
          organisationName: `Baseline snapshot (${currentIndex.employerCount} licensed sponsors)`,
          townCity: '',
          county: '',
          typeAndRating: '',
          primaryRoute: '',
          routes: [],
          changeType: 'baseline',
          registerDate: currentIndex.registerDate,
          sourceUrl: currentIndex.sourceUrl,
          checkedAt,
        },
      ],
    };
  }

  const prevEntries = previousSnapshot.entries;
  const seenKeys = new Set();
  const added = [];
  const removed = [];
  const changed = [];

  for (const emp of currentIndex.employers) {
    seenKeys.add(emp.canonicalKey);
    const prevRaw = prevEntries[emp.canonicalKey];
    if (!prevRaw) {
      if (allowedTypes.has('added') && matchesDiffFilters(emp, townFilter, routeFilter)) {
        added.push({
          mode: 'changes',
          query: emp.organisationName,
          licensed: true,
          status: 'ADDED',
          confidence: 1,
          organisationName: emp.organisationName,
          townCity: emp.townCity,
          county: emp.county,
          typeAndRating: emp.typeAndRating,
          primaryRoute: emp.primaryRoute,
          routes: emp.routes,
          changeType: 'added',
          previous: null,
          current: {
            typeAndRating: emp.typeAndRating,
            routes: emp.routes,
            county: emp.county,
          },
          registerDate: currentIndex.registerDate,
          sourceUrl: currentIndex.sourceUrl,
          checkedAt,
        });
      }
      continue;
    }

    const prev = entryToRecord(prevRaw);
    const ratingChanged = prev.typeAndRating !== emp.typeAndRating;
    const routesChanged = prev.routes.join('|') !== emp.routes.join('|');
    const countyChanged = prev.county !== emp.county;
    if ((ratingChanged || routesChanged || countyChanged) && allowedTypes.has('changed')) {
      if (matchesDiffFilters(emp, townFilter, routeFilter) || matchesDiffFilters(prev, townFilter, routeFilter)) {
        changed.push({
          mode: 'changes',
          query: emp.organisationName,
          licensed: true,
          status: 'CHANGED',
          confidence: 1,
          organisationName: emp.organisationName,
          townCity: emp.townCity,
          county: emp.county,
          typeAndRating: emp.typeAndRating,
          primaryRoute: emp.primaryRoute,
          routes: emp.routes,
          changeType: 'changed',
          previous: {
            typeAndRating: prev.typeAndRating,
            routes: prev.routes,
            county: prev.county,
          },
          current: {
            typeAndRating: emp.typeAndRating,
            routes: emp.routes,
            county: emp.county,
          },
          registerDate: currentIndex.registerDate,
          sourceUrl: currentIndex.sourceUrl,
          checkedAt,
        });
      }
    }
  }

  if (allowedTypes.has('removed')) {
    for (const [key, prevRaw] of Object.entries(prevEntries)) {
      if (seenKeys.has(key)) continue;
      const prev = entryToRecord(prevRaw);
      if (!matchesDiffFilters(prev, townFilter, routeFilter)) continue;
      removed.push({
        mode: 'changes',
        query: prev.organisationName,
        licensed: false,
        status: 'REMOVED',
        confidence: 1,
        organisationName: prev.organisationName,
        townCity: prev.townCity,
        county: prev.county,
        typeAndRating: prev.typeAndRating,
        primaryRoute: prev.primaryRoute,
        routes: prev.routes,
        changeType: 'removed',
        previous: {
          typeAndRating: prev.typeAndRating,
          routes: prev.routes,
          county: prev.county,
        },
        current: null,
        registerDate: currentIndex.registerDate,
        sourceUrl: currentIndex.sourceUrl,
        checkedAt,
      });
    }
  }

  const allChanges = [...added, ...removed, ...changed];
  const items = allChanges.length
    ? allChanges.slice(0, limit)
    : [
        {
          mode: 'changes',
          query: 'register-diff',
          licensed: true,
          status: 'NO_CHANGES',
          confidence: 1,
          organisationName: `No changes between ${previousSnapshot.registerDate || 'previous'} and ${currentIndex.registerDate}`,
          townCity: '',
          county: '',
          typeAndRating: '',
          primaryRoute: '',
          routes: [],
          changeType: 'none',
          registerDate: currentIndex.registerDate,
          sourceUrl: currentIndex.sourceUrl,
          checkedAt,
        },
      ];

  return {
    mode: 'changes',
    baseline: false,
    previousRegisterDate: previousSnapshot.registerDate || null,
    registerDate: currentIndex.registerDate,
    sourceUrl: currentIndex.sourceUrl,
    summary: {
      added: added.length,
      removed: removed.length,
      changed: changed.length,
      totalChanges: allChanges.length,
    },
    items,
  };
}
