import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { GetCommand, PutCommand, DeleteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

const TableName = 'aerobeat-meta';

// One persistent file for the whole run. Exclusive locking survives commits,
// not process death. A pending payload is durable BEFORE sending its Put.
export function openInventory(path, run) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL;
      BEGIN EXCLUSIVE;
      CREATE TABLE IF NOT EXISTS identity (run TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS pins (song TEXT PRIMARY KEY, outcome TEXT, payload TEXT);
      COMMIT`);
    const prior = db.prepare('SELECT run FROM identity').get();
    if (!prior) db.prepare('INSERT INTO identity VALUES (?)').run(run);
    else if (prior.run !== run) throw new Error('Inventory run mismatch');
    // Version zero predates absent-tag and ExpertPlus support. Revisit only
    // those incomplete skips once, even if the next pass is interrupted.
    if (db.prepare('PRAGMA user_version').get().user_version === 0) {
      db.exec(`BEGIN EXCLUSIVE;
        DELETE FROM pins WHERE payload IS NULL AND outcome='incomplete';
        PRAGMA user_version=1;
        COMMIT`);
    }
    // Only the old safety-only skips need a second provider lookup. Retain
    // existing keys, pending writes and every undo payload across restarts.
    db.exec(`DELETE FROM pins WHERE payload IS NULL AND outcome IN ('excluded','missingSafety','explicit')`);
    const lookup = db.prepare('SELECT * FROM pins WHERE song=?');
    const save = db.prepare('INSERT INTO pins VALUES (?,?,?)');
    const finish = db.prepare('UPDATE pins SET outcome=? WHERE song=? AND outcome IS NULL');
    return {
      close: () => db.close(),
      counts: () => db.prepare('SELECT outcome, count(*) AS n FROM pins GROUP BY outcome').all(),
      undoItems: () => db.prepare("SELECT payload FROM pins WHERE outcome='inserted' OR outcome IS NULL").all().map(row => JSON.parse(row.payload)),
      async repairUnknown(send) {
        let repaired = 0, conflicts = 0;
        for (const { song, payload } of db.prepare("SELECT song,payload FROM pins WHERE outcome='inserted'").all()) {
          const item = JSON.parse(payload);
          if (item.info.explicit !== 'unknown' || item.info.nsfw !== true) continue;
          if (item.fillRun !== run || item.pk !== `songinfo#${song}`) throw new Error('Unexpected inventory item');
          const guard = undoCommand(item).input;
          const corrected = structuredClone(item);
          delete corrected.info.nsfw;
          try {
            await send(new UpdateCommand({ ...guard, UpdateExpression: 'REMOVE #info.#deny',
              ExpressionAttributeNames: { ...guard.ExpressionAttributeNames, '#deny': 'nsfw' } }));
          } catch (error) {
            if (error.name !== 'ConditionalCheckFailedException') throw error;
            const current = await send(new GetCommand({ TableName, Key: guard.Key, ConsistentRead: true }));
            if (!isDeepStrictEqual(current.Item, corrected)) { conflicts++; continue; }
          }
          db.prepare('UPDATE pins SET payload=? WHERE song=?').run(JSON.stringify(corrected), song);
          repaired++;
        }
        return { repaired, conflicts };
      },
      async fill(song, load, send) {
        const prior = lookup.get(song);
        if (prior?.outcome) return prior.outcome;
        const Key = { pk: `songinfo#${song}` };
        const skip = reason => { save.run(song, reason, null); return reason; };
        let Item;
        if (prior) Item = JSON.parse(prior.payload);
        else {
          const { Item: existing } = await send(new GetCommand({ TableName, Key, ConsistentRead: false }));
          if (existing) return skip('existing');
          const result = await load();
          if (result.skip) return skip(result.skip);
          const payload = JSON.stringify({ ...Key, fillRun: run, info: result.info });
          if (Buffer.byteLength(payload) > 2048) return skip('oversize');
          Item = JSON.parse(payload);
          save.run(song, null, payload);
        }
        let outcome = 'inserted';
        try {
          await send(new PutCommand({ TableName, Item, ConditionExpression: 'attribute_not_exists(pk)' }));
        } catch (error) {
          if (error.name !== 'ConditionalCheckFailedException') throw error;
          // A lost success response and a concurrent writer both fail the retry.
          const current = await send(new GetCommand({ TableName, Key, ConsistentRead: true }));
          if (!isDeepStrictEqual(current.Item, Item)) outcome = 'conflict';
        }
        finish.run(outcome, song);
        return outcome;
      },
    };
  } catch (error) { db.close(); throw error; }
}

export function undoCommand({ pk, fillRun, info }) {
  return new DeleteCommand({ TableName, Key: { pk }, ConditionExpression: 'fillRun = :run AND #info = :payload',
    ExpressionAttributeNames: { '#info': 'info' }, ExpressionAttributeValues: { ':run': fillRun, ':payload': info } });
}
