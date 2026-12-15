import { CognitoIdentityProviderClient, AdminGetUserCommand } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import { pathToFileURL } from 'node:url';

export const pool = 'us-east-1_5vfqfRKzQ';
export const athletes = 'aerobeat-athletes', activity = 'aerobeat-activity', meta = 'aerobeat-meta';
export const accounts = Array.from({ length: 24 }, (_, i) => {
  const testAccount = `AB-Test-Discovery-${String(i + 1).padStart(2, '0')}`;
  return { testAccount, email: `success+${testAccount.toLowerCase()}@simulator.amazonses.com` };
});

export function check(ok, stage) {
  if (!ok) throw Object.assign(new Error(), { stage });
}

// Never infer ownership from a matching email alone. The pool uses email sign-in.
export async function lookup({ cognito, doc }, { testAccount, email }) {
  let user;
  try {
    user = await cognito.send(new AdminGetUserCommand({ UserPoolId: pool, Username: email }));
  } catch (error) {
    if (error.name !== 'UserNotFoundException') throw error;
  }
  const read = async athleteId => (await doc.send(new GetCommand({ TableName: athletes, Key: { athleteId }, ConsistentRead: true }))).Item;
  const mail = await read(`email#${email}`);
  if (!user) {
    check(!mail, 'email collision');
    return null;
  }
  const attr = key => user.UserAttributes.find(a => a.Name === key)?.Value;
  const sub = attr('sub');
  check(sub && attr('name') === testAccount && attr('email') === email && attr('email_verified') === 'true', 'Cognito ownership');
  const identity = `cognito:${sub}`;
  const link = await read(`ident#${identity}`);
  if (!link && !mail) return { sub }; // Interrupted between Cognito and the atomic Dynamo write.
  check(link?.kind === 'identity' && mail?.kind === 'email' && link.target && link.target === mail.target &&
    [link, mail].every(row => row.testAccount === testAccount), 'identity links');
  const athlete = await read(link.target);
  check(athlete?.kind === 'athlete' && athlete.testAccount === testAccount && athlete.email === email &&
    athlete.identities?.length === 1 && athlete.identities[0] === identity && athlete.tier === 'free' &&
    !athlete.roles?.length && !athlete.billingRef, 'Free athlete ownership');
  return { sub, athlete };
}

export async function cli(url, flag, run) {
  if (!process.argv[1] || url !== pathToFileURL(process.argv[1]).href) return;
  if (process.argv.length !== 3 || process.argv[2] !== flag || process.env.AWS_PROFILE !== 'aerobeat') {
    console.error(`Requires AWS_PROFILE=aerobeat and ${flag}`);
    process.exitCode = 2;
    return;
  }
  try {
    const region = 'us-east-1';
    const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
    const cognito = new CognitoIdentityProviderClient({ region });
    console.log(JSON.stringify(await run({ doc, cognito, fetch })));
  } catch (error) {
    // Never forward provider messages, request data or private response bodies.
    console.error('Discovery operation failed:', error.stage ?? 'provider request');
    process.exitCode = 1;
  }
}
