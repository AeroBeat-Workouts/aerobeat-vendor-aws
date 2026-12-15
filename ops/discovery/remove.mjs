// Separate operator action only: AWS_PROFILE=aerobeat node ops/discovery/remove.mjs --remove
import { AdminDeleteUserCommand } from '@aws-sdk/client-cognito-identity-provider';
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { accounts, activity, athletes, check, cli, lookup, meta, pool } from './fixtures.mjs';

export function deletes({ testAccount, email }, { sub, athlete }) {
  const { athleteId, discoveryPick, discoveryEvents } = athlete;
  check(discoveryPick.startsWith(`pick#${athleteId}#beatsaver:`) && discoveryEvents.length &&
    discoveryEvents.every(id => id.includes(`#${testAccount}-`)), 'history scope');
  const del = (TableName, Key, condition = '', values = {}, names) => ({ Delete: { TableName, Key,
    ConditionExpression: `testAccount = :marker${condition}`, ExpressionAttributeValues: { ':marker': testAccount, ...values },
    ...(names && { ExpressionAttributeNames: names }) } });
  return [del(athletes, { athleteId }, ' AND identities = :ident AND tier = :free AND attribute_not_exists(billingRef)',
    { ':ident': [`cognito:${sub}`], ':free': 'free' }),
    ...[`ident#cognito:${sub}`, `email#${email}`].map(key => del(athletes, { athleteId: key },
      ' AND #target = :aid', { ':aid': athleteId }, { '#target': 'target' })),
    ...discoveryEvents.map(sk => del(activity, { athleteId, sk })), del(meta, { pk: discoveryPick })];
}

async function remove(io) {
  let removed = 0;
  for (const account of accounts) {
    const owner = await lookup(io, account);
    if (!owner) continue;
    if (owner.athlete) await io.doc.send(new TransactWriteCommand({ TransactItems: deletes(account, owner) }));
    await io.cognito.send(new AdminDeleteUserCommand({ UserPoolId: pool, Username: owner.sub }));
    removed++;
  }
  return { removed };
}

await cli(import.meta.url, '--remove', remove);
