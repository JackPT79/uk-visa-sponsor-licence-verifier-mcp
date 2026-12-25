import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { parseSponsorRegisterCsv } from '../src/csv.js';
import { createSnapshotPayload, decodeSnapshot, diffRegisters, encodeSnapshot } from '../src/diff.js';
import { buildRegisterIndex, discoverLatestCsv, fetchAndBuildRegister } from '../src/govuk.js';
import { searchSponsors, verifyCompany } from '../src/matcher.js';
import { normalizeRunInput } from '../src/schema.js';
import { createSponsorService } from '../src/service.js';
import { startStandby } from '../src/standby.js';

const MOCK_CSV_V1 = `\uFEFFOrganisation Name,Town/City,County,Type & Rating,Route
"Monzo Bank Ltd",London,,Worker (A rating),Skilled Worker
"Monzo Bank Ltd",London ,,Worker (A rating),Global Business Mobility: Senior or Specialist Worker
"Revolut Ltd",London,,Worker (A rating),Skilled Worker
"Revolut Ltd",London,,Worker (A rating),Scale-up
"Roofoods Ltd t/a Deliveroo",London,,Worker (A rating),Skilled Worker
"Acme & Co, Robotics Limited",Manchester,Greater Manchester,Worker (A rating),Skilled Worker
"Old Co Ltd",Bristol,,Worker (A rating),Skilled Worker
`;

const MOCK_CSV_V2 = `Organisation Name,Town/City,County,Type & Rating,Route
"Monzo Bank Ltd",London,,Worker (A rating),Skilled Worker
"Monzo Bank Ltd",London,,Worker (A rating),Global Business Mobility: Senior or Specialist Worker
"Revolut Ltd",London,,Worker (B rating),Skilled Worker
"Revolut Ltd",London,,Worker (B rating),Scale-up
"Roofoods Ltd t/a Deliveroo",London,,Worker (A rating),Skilled Worker
"Acme & Co, Robotics Limited",Manchester,Greater Manchester,Worker (A rating),Skilled Worker
"New AI Labs Ltd",Edinburgh,,Worker (A rating),Skilled Worker
`;

describe('Quality & Schema checks', () => {
  test('input_schema.json contains zero sensitive-looking words', () => {
    const schema = JSON.parse(readFileSync(new URL('../.actor/input_schema.json', import.meta.url), 'utf8'));
    const forbidden = /\b(key|token|secret|auth|cookie|password|credential|id)\b/i;
    for (const [field, spec] of Object.entries(schema.properties)) {
      assert.equal(forbidden.test(field), false, `Field name "${field}" matched forbidden sensitive word`);
      assert.equal(forbidden.test(spec.title || ''), false, `Field title "${spec.title}" matched forbidden sensitive word`);
      assert.equal(forbidden.test(spec.description || ''), false, `Field description for "${field}" matched forbidden sensitive word`);
      assert.ok(spec.description && spec.description.includes('Format:') && spec.description.includes('Example:'), `Field "${field}" description should include Format and Example`);
    }
  });

  test('normalizeRunInput handles empty, unknown, and invalid inputs gracefully', () => {
    const empty = normalizeRunInput({});
    assert.equal(empty.mode, 'check');
    assert.equal(empty.companies.length, 3);
    assert.equal(empty.warnings.length, 0);

    const messy = normalizeRunInput({ mode: 'bogus', unknownFoo: 123, previousRegisterCsvUrl: 'ftp://bad' });
    assert.equal(messy.mode, 'check');
    assert.ok(messy.warnings.length >= 3);
    assert.equal(messy.previousRegisterCsvUrl, '');
  });
});

describe('CSV parsing, grouping, matching, search & diff (mock fixtures)', () => {
  const rows1 = parseSponsorRegisterCsv(MOCK_CSV_V1);
  const idx1 = buildRegisterIndex(rows1, { registerDate: '2026-12-23', csvUrl: 'https://example.gov.uk/v1.csv' });
  const rows2 = parseSponsorRegisterCsv(MOCK_CSV_V2);
  const idx2 = buildRegisterIndex(rows2, { registerDate: '2026-12-24', csvUrl: 'https://example.gov.uk/v2.csv' });

  test('parses BOM, quoted commas, and groups multi-route employers', () => {
    assert.equal(rows1.length, 7);
    assert.equal(idx1.employerCount, 5);
    const monzo = verifyCompany(idx1, { companyName: 'Monzo Bank Ltd' });
    assert.equal(monzo.licensed, true);
    assert.equal(monzo.status, 'LICENSED');
    assert.equal(monzo.confidence, 1);
    assert.deepEqual(monzo.routes, ['Global Business Mobility: Senior or Specialist Worker', 'Skilled Worker']);
    assert.equal(monzo.primaryRoute, 'Skilled Worker');
  });

  test('normalizes Ltd/Limited, punctuation, &/and, trading-as aliases, and typos', () => {
    const limited = verifyCompany(idx1, { companyName: 'Monzo Bank Limited' });
    assert.equal(limited.licensed, true);
    assert.ok(limited.confidence >= 0.95);

    const deliveroo = verifyCompany(idx1, { companyName: 'Deliveroo' });
    assert.equal(deliveroo.licensed, true);
    assert.equal(deliveroo.organisationName, 'Roofoods Ltd t/a Deliveroo');

    const amp = verifyCompany(idx1, { companyName: 'Acme and Co Robotics Ltd' });
    assert.equal(amp.licensed, true);
    assert.equal(amp.organisationName, 'Acme & Co, Robotics Limited');

    const typo = verifyCompany(idx1, { companyName: 'Monzo Bnk Ltd' });
    assert.equal(typo.licensed, true);
    assert.equal(typo.organisationName, 'Monzo Bank Ltd');

    const missing = verifyCompany(idx1, { companyName: 'Nonexistent Unicorn Widget Co 99999' });
    assert.equal(missing.licensed, false);
    assert.equal(missing.status, 'NOT_FOUND');
  });

  test('searchSponsors filters by town, route, rating, and query', () => {
    const scaleUp = searchSponsors(idx1, { town: 'London', route: 'Scale-up' });
    assert.equal(scaleUp.totalMatches, 1);
    assert.equal(scaleUp.items[0].organisationName, 'Revolut Ltd');

    const manchester = searchSponsors(idx1, { query: 'Robotics', town: 'Manchester' });
    assert.equal(manchester.totalMatches, 1);
    assert.equal(manchester.items[0].organisationName, 'Acme & Co, Robotics Limited');
  });

  test('diffRegisters computes baseline, added, removed, changed, and gzip snapshot roundtrip', () => {
    const baseline = diffRegisters(null, idx1);
    assert.equal(baseline.baseline, true);
    assert.equal(baseline.items[0].status, 'BASELINE_SAVED');

    const encoded = encodeSnapshot(createSnapshotPayload(idx1));
    const decoded = decodeSnapshot(encoded);
    assert.equal(decoded.registerDate, '2026-12-23');

    const diff = diffRegisters(decoded, idx2);
    assert.equal(diff.baseline, false);
    assert.equal(diff.summary.added, 1);
    assert.equal(diff.summary.removed, 1);
    assert.equal(diff.summary.changed, 1);
    assert.ok(diff.items.some((i) => i.changeType === 'added' && i.organisationName === 'New AI Labs Ltd'));
    assert.ok(diff.items.some((i) => i.changeType === 'removed' && i.organisationName === 'Old Co Ltd'));
    assert.ok(diff.items.some((i) => i.changeType === 'changed' && i.organisationName === 'Revolut Ltd'));
  });
});

describe('Live GOV.UK dynamic CSV discovery & verification', () => {
  let liveIndex;

  test('discovers latest CSV URL from GOV.UK Content API and parses >100k rows', async () => {
    const meta = await discoverLatestCsv();
    assert.ok(meta.csvUrl.endsWith('.csv'));
    assert.match(meta.registerDate, /^20\d{2}-\d{2}-\d{2}$/);

    liveIndex = await fetchAndBuildRegister({ csvUrl: meta.csvUrl });
    assert.ok(liveIndex.rawRowCount > 100_000, `Expected >100k rows, got ${liveIndex.rawRowCount}`);
    assert.ok(liveIndex.employerCount > 80_000, `Expected >80k employers, got ${liveIndex.employerCount}`);
  });

  test('verifies prefill companies against live GOV.UK register', () => {
    for (const name of ['Monzo Bank Ltd', 'Revolut Ltd', 'Stripe Payments UK Ltd']) {
      const res = verifyCompany(liveIndex, { companyName: name });
      assert.equal(res.licensed, true, `Expected ${name} to be LICENSED`);
      assert.equal(res.status, 'LICENSED');
      assert.ok(res.confidence >= 0.95);
      assert.ok(res.routes.length >= 1);
    }
  });
});

describe('Standby HTTP + MCP & Local Stdio MCP', () => {
  const rows1 = parseSponsorRegisterCsv(MOCK_CSV_V1);
  const idx1 = buildRegisterIndex(rows1, { registerDate: '2026-12-23', csvUrl: 'https://example.gov.uk/v1.csv' });

  test('Standby HTTP endpoints and POST /mcp JSON-RPC 2.0 work cleanly', async () => {
    const memKv = new Map();
    const svc = createSponsorService({
      registerStore: {
        getRegister: async () => idx1,
        getCachedMeta: () => ({ registerLoaded: true, registerDate: idx1.registerDate, employerCount: idx1.employerCount }),
      },
      snapshotStore: {
        getValue: async (k) => memKv.get(k) ?? null,
        setValue: async (k, v) => { memKv.set(k, v); },
      },
    });

    const server = await startStandby({ svc, log: { info() {}, error() {} }, port: 0 });
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    try {
      const probe = await fetch(`${base}/`, { headers: { 'x-apify-container-server-readiness-probe': '1' } });
      assert.equal(probe.status, 200);
      assert.match(await probe.text(), /Readiness probe OK/);

      const root = await fetch(`${base}/`).then((r) => r.json());
      assert.equal(root.mode, 'standby');

      const health = await fetch(`${base}/health`).then((r) => r.json());
      assert.equal(health.ok, true);
      assert.equal(health.employerCount, 5);

      const check = await fetch(`${base}/check`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ companies: ['Monzo Bank Limited', 'Unknown Corp XYZ'] }),
      }).then((r) => r.json());
      assert.equal(check.results.length, 2);
      assert.equal(check.results[0].licensed, true);
      assert.equal(check.results[1].licensed, false);

      const search = await fetch(`${base}/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ town: 'London', route: 'Scale-up' }),
      }).then((r) => r.json());
      assert.equal(search.totalMatches, 1);

      const init = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }),
      }).then((r) => r.json());
      assert.equal(init.result.serverInfo.name, 'uk-visa-sponsor-licence-verifier-mcp');

      const list = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      }).then((r) => r.json());
      assert.deepEqual(list.result.tools.map((t) => t.name), ['verify_sponsor', 'search_sponsors', 'register_changes']);

      const call = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'verify_sponsor', arguments: { companyName: 'Revolut Ltd' } },
        }),
      }).then((r) => r.json());
      assert.equal(call.result.isError, false);
      assert.equal(call.result.structuredContent.licensed, true);
    } finally {
      server.close();
    }
  });

  test('Local stdio MCP (src/stdio.js) responds to initialize and tools/list', async () => {
    const child = spawn(process.execPath, ['src/stdio.js'], {
      cwd: new URL('..', import.meta.url),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const lines = [];
    child.stdout.on('data', (chunk) => {
      for (const l of chunk.toString('utf8').split('\n').filter(Boolean)) lines.push(JSON.parse(l));
    });

    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
    child.stdin.end();

    const code = await new Promise((resolve) => child.on('close', resolve));
    assert.equal(code, 0);
    assert.equal(lines.length, 2);
    assert.equal(lines[0].result.serverInfo.name, 'uk-visa-sponsor-licence-verifier-mcp');
    assert.equal(lines[1].result.tools.length, 3);
  });
});
