import { Actor, log } from 'apify';
import { chargeEvent } from './billing.js';
import { SNAPSHOT_STORE_NAME } from './diff.js';
import { normalizeRunInput } from './schema.js';
import { createSponsorService } from './service.js';
import { startStandby } from './standby.js';

await Actor.init();

async function openSnapshotStore() {
  try {
    return await Actor.openKeyValueStore(SNAPSHOT_STORE_NAME);
  } catch (err) {
    log.warning(`Could not open snapshot store (${err.message}); changes mode will run without persistent snapshots.`);
    return null;
  }
}

const snapshotStore = await openSnapshotStore();
const svc = createSponsorService({
  snapshotStore,
  charge: chargeEvent,
  logger: log,
});

const STANDBY_IDLE_MS = Number(process.env.STANDBY_IDLE_SECS || 240) * 1000;

if (process.env.APIFY_META_ORIGIN === 'STANDBY') {
  const port = Number(process.env.ACTOR_STANDBY_PORT || process.env.APIFY_CONTAINER_PORT || 4321);
  let server;
  let closing = false;

  const shutdown = async (reason) => {
    if (closing) return;
    closing = true;
    log.info(`Standby shutting down: ${reason}`);
    server?.close();
    await Actor.exit({ statusMessage: `Standby stopped: ${reason}` });
  };

  Actor.on('aborting', () => shutdown('aborting'));
  Actor.on('migrating', () => shutdown('migrating'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  server = await startStandby({
    svc,
    log,
    port,
    idleMs: STANDBY_IDLE_MS,
    onIdle: () => shutdown('idle'),
  });
} else {
  let rawInput = null;
  try {
    rawInput = await Actor.getInput();
  } catch (err) {
    log.warning(`Could not read input (${err.message}); using default example companies.`);
  }

  const input = normalizeRunInput(rawInput);
  for (const w of input.warnings) log.warning(w);

  if (input.mode === 'check') {
    const res = await svc.verifySponsors(input);
    for (const item of res.results) {
      await Actor.pushData(item);
    }
    const licensedCount = res.results.filter((r) => r.licensed).length;
    log.info(`Checked ${res.results.length} companies (${licensedCount} licensed) against GOV.UK register ${res.registerDate}.`);
    await Actor.exit({ statusMessage: `Checked ${res.results.length} companies (${licensedCount} licensed)` });
  } else if (input.mode === 'search') {
    const res = await svc.searchSponsors(input);
    for (const item of res.items) {
      await Actor.pushData(item);
    }
    log.info(`Search returned ${res.items.length} of ${res.totalMatches} matching licensed sponsors (register ${res.registerDate}).`);
    await Actor.exit({ statusMessage: `Returned ${res.items.length} of ${res.totalMatches} matching sponsors` });
  } else {
    const res = await svc.getRegisterChanges(input);
    for (const item of res.items) {
      await Actor.pushData(item);
    }
    log.info(`Register changes (${res.registerDate}): added=${res.summary.added}, removed=${res.summary.removed}, changed=${res.summary.changed}.`);
    await Actor.exit({ statusMessage: `Register changes: ${res.summary.totalChanges} total` });
  }
}
