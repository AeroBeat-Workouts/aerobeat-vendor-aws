// Temporary direct Lambda invocation only. The caller supplies single-attempt storage
// that propagates conditional conflicts; the nightly producer only sees staged puts.
export async function runRadioRecovery(event, input) {
  if (!event || typeof event !== 'object' || Array.isArray(event) || Reflect.ownKeys(event).length !== 2 ||
      !Object.hasOwn(event, 'job') || !Object.hasOwn(event, 'mode') || event.job !== 'radio-only' ||
      !['dry-measure', 'recover'].includes(event.mode)) throw new Error('Invalid Radio recovery event');
  const { mode } = event;
  const { blobs, remaining, runRadioNightly, readRadio, createRadioStorage, ...nightly } = input;
  const started = Date.now();
  const opening = Date.parse('2026-12-24T00:00:00-05:00');
  const cutoff = Date.parse('2026-12-24T20:00:00-05:00');
  const dates = ['2026-12-25', '2026-12-26'];
  const targets = dates.map(date => `stations/${date}.json`);
  const today = 'stations/2026-12-24.json';
  const converted = /^converted\/[a-f0-9]{64}(?:[./][a-f0-9]{64})?\.json\.gz$/;
  function budget() {
    const now = Date.now();
    const ms = remaining?.();
    if (now < opening || now >= cutoff || !Number.isFinite(ms) || Math.min(ms, cutoff - now) < 15000) {
      throw new Error('Outside Radio recovery window or budget');
    }
    return Math.min(ms, cutoff - now);
  }
  function rejectKey(operation, key) {
    console.error(JSON.stringify({ radioRecoveryRejected: operation, key: typeof key === 'string' ? key.slice(0, 180) : null }));
    throw new Error('Unexpected Radio recovery key');
  }
  const staged = new Map();
  const storage = {
    async get(key) {
      budget();
      const target = targets.includes(key);
      if (!target && key !== today && !(typeof key === 'string' && converted.test(key))) rejectKey('get', key);
      const bytes = await blobs.get(key);
      if (target && bytes !== null) throw new Error('Radio recovery target not absent');
      if (key === today && !bytes) throw new Error('Missing previous Radio day');
      return bytes;
    },
    async put(key, bytes, options) {
      budget();
      if (!targets.includes(key) || staged.has(key)) rejectKey('put', key);
      if (options?.ifAbsent !== true || options.contentType !== 'application/json') throw new Error('Unsafe Radio put');
      staged.set(key, Buffer.from(bytes));
    },
  };
  for (const key of targets) {
    budget();
    if (await blobs.absent(key) !== true) throw new Error('Radio recovery target not absent');
  }
  const result = await runRadioNightly({ ...nightly, blobs: storage, now: started, remaining: budget });
  const { families, playable, built } = result;
  if (result.failed || staged.size !== 2 || !Number.isInteger(families) || !Number.isInteger(playable) ||
      playable <= 0 || families < playable) throw new Error('Incomplete Radio build');

  const days = [];
  for (const [index, date] of dates.entries()) {
    budget();
    const key = targets[index];
    const radio = createRadioStorage({ get: k => {
      if (k !== key) rejectKey('validate', k);
      return staged.get(k);
    } });
    const day = await radio.readDay(date);
    const at = Date.parse(`${date}T00:00:01-05:00`);
    const list = await readRadio(radio, at);
    if (day.date !== date || Object.keys(day.stations).length !== 16 || list.date !== date ||
        list.stations.length !== 16 || new Set(list.stations.map(s => s.id)).size !== 16) throw new Error('Invalid Radio day');
    let count = 0;
    for (const { id, offAir, currentSlot } of list.stations) {
      const slots = day.stations[id];
      if (offAir || currentSlot?.i !== 0 || !Array.isArray(slots) || !slots.length ||
          slots.length !== built?.[date]?.[id]?.slots) throw new Error('Invalid Radio station');
      let next = 0;
      for (const [i, slot] of slots.entries()) {
        const { startSec, endSec } = slot;
        if (slot.i !== i || !Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 ||
            Math.abs(startSec - next) > 1e-7 || endSec <= startSec || endSec + 10 > 86400) throw new Error('Invalid Radio slot');
        next = endSec + 10;
      }
      const detail = await readRadio(radio, at, id);
      if (detail.date !== date || detail.stationId !== id || JSON.stringify(detail.slots) !== JSON.stringify(slots)) {
        throw new Error('Radio detail mismatch');
      }
      count += slots.length;
    }
    days.push({ date, stations: list.stations.length, slots: count });
  }
  let writes = 0;
  if (mode === 'recover') {
    for (const key of targets) {
      budget();
      await blobs.put(key, staged.get(key), { ifAbsent: true, contentType: 'application/json' });
      writes++;
    }
  }
  return { mode, families, playable, days, writes, elapsedMs: Date.now() - started, remainingMs: remaining() };
}
