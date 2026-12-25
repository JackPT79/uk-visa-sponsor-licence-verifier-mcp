import { Actor, log } from 'apify';

export const COMPANY_CHECK_EVENT = 'company-check';
export const CHANGE_ROW_EVENT = 'change-row';

export async function chargeEvent(eventName, count = 1) {
  const free = { deliver: true, chargedCount: 0, limitReached: false };
  if (count <= 0) return free;
  let isPayPerEvent = false;
  try {
    isPayPerEvent = Boolean(Actor.getChargingManager().getPricingInfo().isPayPerEvent);
  } catch {
    return free;
  }
  if (!isPayPerEvent) return free;
  try {
    const res = await Actor.charge({ eventName, count });
    return {
      deliver: res.chargedCount > 0,
      chargedCount: res.chargedCount,
      limitReached: Boolean(res.eventChargeLimitReached),
    };
  } catch (err) {
    log.warning(`Charge failed for ${eventName}: ${err.message}`);
    return free;
  }
}
