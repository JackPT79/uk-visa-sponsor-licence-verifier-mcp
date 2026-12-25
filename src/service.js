import {
  SNAPSHOT_RECORD_NAME,
  createSnapshotPayload,
  decodeSnapshot,
  diffRegisters,
  encodeSnapshot,
} from './diff.js';
import { createRegisterStore, fetchAndBuildRegister } from './govuk.js';
import { searchSponsors, verifyCompany } from './matcher.js';

export function createSponsorService({
  registerStore = createRegisterStore(),
  snapshotStore = null,
  fetchImpl = fetch,
  charge = async () => ({ deliver: true, chargedCount: 0, limitReached: false }),
  logger = console,
} = {}) {
  async function verifySponsors(opts = {}) {
    const index = await registerStore.getRegister({ refresh: Boolean(opts.refreshRegister) });
    const companies = Array.isArray(opts.companies) && opts.companies.length
      ? opts.companies
      : opts.companyName
        ? [opts.companyName]
        : [];
    const results = [];
    for (const companyName of companies) {
      const rec = verifyCompany(index, { ...opts, companyName });
      const bill = await charge('company-check', 1);
      if (bill.deliver) results.push(rec);
      if (bill.limitReached) break;
    }
    return {
      mode: 'check',
      registerDate: index.registerDate,
      sourceUrl: index.sourceUrl,
      employerCount: index.employerCount,
      checked: results.length,
      results,
    };
  }

  async function search(opts = {}) {
    const index = await registerStore.getRegister({ refresh: Boolean(opts.refreshRegister) });
    const res = searchSponsors(index, opts);
    const bill = await charge('company-check', 1);
    if (!bill.deliver) {
      return { ...res, returned: 0, items: [] };
    }
    return res;
  }

  async function getRegisterChanges(opts = {}) {
    const currentIndex = await registerStore.getRegister({ refresh: Boolean(opts.refreshRegister) });
    let previousSnapshot = null;

    if (opts.previousRegisterCsvUrl) {
      const prevIndex = await fetchAndBuildRegister({ fetchImpl, csvUrl: opts.previousRegisterCsvUrl });
      previousSnapshot = createSnapshotPayload(prevIndex);
    } else if (snapshotStore) {
      try {
        const raw = await snapshotStore.getValue(SNAPSHOT_RECORD_NAME);
        previousSnapshot = decodeSnapshot(raw);
      } catch (err) {
        logger.warn?.(`Could not read previous sponsor snapshot: ${err.message}`);
      }
    }

    const diff = diffRegisters(previousSnapshot, currentIndex, opts);

    // Save updated snapshot if no previous snapshot exists or if current registerDate is newer
    if (!opts.previousRegisterCsvUrl && snapshotStore) {
      const shouldSave =
        !previousSnapshot ||
        !previousSnapshot.registerDate ||
        currentIndex.registerDate > previousSnapshot.registerDate;
      if (shouldSave) {
        try {
          const buf = encodeSnapshot(createSnapshotPayload(currentIndex));
          await snapshotStore.setValue(SNAPSHOT_RECORD_NAME, buf, { contentType: 'application/gzip' });
        } catch (err) {
          logger.warn?.(`Could not save sponsor snapshot: ${err.message}`);
        }
      }
    }

    const deliveredItems = [];
    for (const item of diff.items) {
      const isBillableChange = item.changeType === 'added' || item.changeType === 'removed' || item.changeType === 'changed';
      if (isBillableChange) {
        const bill = await charge('change-row', 1);
        if (bill.deliver) deliveredItems.push(item);
        if (bill.limitReached) break;
      } else {
        deliveredItems.push(item);
      }
    }

    return { ...diff, items: deliveredItems };
  }

  function getStatus() {
    return registerStore.getCachedMeta();
  }

  return {
    verifySponsors,
    searchSponsors: search,
    getRegisterChanges,
    getStatus,
    getRegister: (opts) => registerStore.getRegister(opts),
  };
}
