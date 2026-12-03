// Existing synthetic fixture setup, not game-menu sign-in acceptance.
// Default output is safe metadata. --token writes a one-hour ID token ONLY to
// the caller's private in-memory pipe; never invoke it into chat/logs/files.
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { CognitoIdentityProviderClient, InitiateAuthCommand } from '@aws-sdk/client-cognito-identity-provider';

process.env.AWS_PROFILE = 'aerobeat';
const region = 'us-east-1';
const clientId = '7nrgqs49odsj1g0lf8n9h0m5rr';
const target = 'https://api.aerobeat-workouts.com';
const args = process.argv.slice(2);
const emitToken = args[0] === '--token';
const role = args[emitToken ? 1 : 0];

try {
  if (!['free', 'paid'].includes(role) || args.length !== (emitToken ? 2 : 1)) throw Object.assign(new Error(), { name: 'UsageFreeOrPaid' });
  const response = await new SecretsManagerClient({ region }).send(new GetSecretValueCommand({ SecretId: 'aerobeat-dev-accounts' }));
  const secret = JSON.parse(response.SecretString);
  if (secret.clientId !== clientId) throw Object.assign(new Error(), { name: 'UnexpectedFixtureClient' });
  const accounts = Array.isArray(secret.accounts) ? secret.accounts : Object.values(secret.accounts ?? {});
  const matches = accounts.filter((a) => role === 'free' ? a.tier === 'free' : /\+dev2@/.test(a.email ?? ''));
  if (matches.length !== 1 || !matches[0].password) throw Object.assign(new Error(), { name: 'AmbiguousFixture' });
  const account = matches[0];
  const auth = await new CognitoIdentityProviderClient({ region }).send(new InitiateAuthCommand({
    ClientId: clientId, AuthFlow: 'USER_PASSWORD_AUTH',
    AuthParameters: { USERNAME: account.email, PASSWORD: account.password },
  }));
  const token = auth.AuthenticationResult?.IdToken;
  if (!token || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) throw Object.assign(new Error(), { name: 'FixtureAuthenticationFailed' });
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  if (claims.aud !== clientId || claims.token_use !== 'id' || claims.exp * 1000 < Date.now() + 50 * 60_000) throw Object.assign(new Error(), { name: 'UnexpectedFixtureToken' });
  const headers = { authorization: `Bearer ${token}` };
  const whoResponse = await fetch(`${target}/v1/me`, { headers });
  const who = await whoResponse.json();
  if (whoResponse.status !== 200 || who.tier !== role) throw Object.assign(new Error(), { name: 'AuthoritativeFixtureTierMismatch' });
  const friends = await fetch(`${target}/v1/friends/me`, { headers });
  // No fixture writes, age correction, entitlement changes, global toggles or
  // source credentials transferred. The game still obtains its real API /me.
  if (emitToken) process.stdout.write(`${token}\n`);
  else console.log(JSON.stringify({ role, authoritativeTier: who.tier, target, friendsProfileReady: friends.status === 200, expiresAt: new Date(claims.exp * 1000).toISOString(), credentialsPersisted: false }));
} catch (error) {
  console.error(`Fixture authentication failed: ${error?.name ?? 'Error'}; sensitive details suppressed.`);
  process.exitCode = 1;
}
