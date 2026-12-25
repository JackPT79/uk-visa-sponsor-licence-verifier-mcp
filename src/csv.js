/**
 * Fast RFC 4180 CSV parser tailored for the GOV.UK Home Office Sponsor Register (~140k+ rows).
 * Handles UTF-8 BOM, quoted fields with embedded commas/newlines, and escaped quotes ("").
 */
export function parseCsv(text) {
  if (!text) return [];
  let src = text;
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const len = src.length;

  for (let i = 0; i < len; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && i + 1 < len && src[i + 1] === '\n') i += 1;
      row.push(field.trim());
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }

  return rows;
}

export function parseSponsorRegisterCsv(csvText) {
  const rawRows = parseCsv(csvText);
  if (rawRows.length < 2) return [];

  const headers = rawRows[0].map((h) => h.toLowerCase().trim());
  const findCol = (candidates, fallback) => {
    for (const c of candidates) {
      const idx = headers.findIndex((h) => h === c || h.includes(c));
      if (idx !== -1) return idx;
    }
    return fallback;
  };

  const orgIdx = findCol(['organisation name', 'organization name', 'organisation'], 0);
  const townIdx = findCol(['town/city', 'town', 'city'], 1);
  const countyIdx = findCol(['county'], 2);
  const ratingIdx = findCol(['type & rating', 'type and rating', 'rating'], 3);
  const routeIdx = findCol(['route'], 4);

  const records = [];
  for (let i = 1; i < rawRows.length; i += 1) {
    const r = rawRows[i];
    const organisationName = (r[orgIdx] || '').replace(/\s+/g, ' ').trim();
    if (!organisationName) continue;
    records.push({
      organisationName,
      townCity: (r[townIdx] || '').replace(/\s+/g, ' ').trim(),
      county: (r[countyIdx] || '').replace(/\s+/g, ' ').trim(),
      typeAndRating: (r[ratingIdx] || '').replace(/\s+/g, ' ').trim(),
      route: (r[routeIdx] || '').replace(/\s+/g, ' ').trim(),
    });
  }
  return records;
}
