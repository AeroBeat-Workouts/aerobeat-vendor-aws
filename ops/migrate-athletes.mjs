// One-off (2026-11-30): copy athletes from Cognito's custom:tier into aerobeat-athletes.
// The athlete id is the Cognito sub, so existing Stripe subscriptions (metadata.sub)
// keep pointing at the right athlete. Idempotent.
import { CognitoIdentityProviderClient, ListUsersCommand } from "@aws-sdk/client-cognito-identity-provider";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand, GetCommand } from "@aws-sdk/lib-dynamodb";
const POOL = process.argv[2] ?? "us-east-1_5vfqfRKzQ";
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: "us-east-1" }));
const users = (await new CognitoIdentityProviderClient({ region: "us-east-1" }).send(new ListUsersCommand({ UserPoolId: POOL }))).Users ?? [];
for (const u of users) {
  const at = Object.fromEntries((u.Attributes ?? []).map((a) => [a.Name, a.Value]));
  const id = at.sub, email = at.email?.toLowerCase(), now = new Date().toISOString();
  if ((await doc.send(new GetCommand({ TableName: "aerobeat-athletes", Key: { athleteId: id } }))).Item) { console.log("exists", email); continue; }
  await doc.send(new PutCommand({ TableName: "aerobeat-athletes", Item: { athleteId: id, kind: "athlete", tier: at["custom:tier"] ?? "free", identities: [`cognito:${id}`], ...(email ? { email } : {}), createdAt: now, updatedAt: now } }));
  await doc.send(new PutCommand({ TableName: "aerobeat-athletes", Item: { athleteId: `ident#cognito:${id}`, kind: "identity", target: id } }));
  if (email) await doc.send(new PutCommand({ TableName: "aerobeat-athletes", Item: { athleteId: `email#${email}`, kind: "email", target: id } }));
  console.log("migrated", email, at["custom:tier"] ?? "free");
}
