// Post-deploy metadata check for scheduled, pending and approved playlists.
import { checkedMapPath } from './guard-predeploy-daily.mjs';
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
const B = process.env.API ?? "https://api.aerobeat-workouts.com";
const tok = (await new SecretsManagerClient({ region: "us-east-1" }).send(new GetSecretValueCommand({ SecretId: "aerobeat-admin-token" }))).SecretString;
const { playlists } = await (await fetch(`${B}/v1/admin/playlists`, { headers: { authorization: `Bearer ${tok}` } })).json();
const songs = [...new Set(playlists.filter((p) => ["scheduled", "derrick_pending", "approved"].includes(p.status)).flatMap((p) => p.songs.map(checkedMapPath)))];
const bad = [];
for (const path of songs) {
  const r = await fetch(`${B}${path}?readOnly=1`, { redirect: 'error', headers: { authorization: `Bearer ${tok}` } });
  if (r.status !== 200) bad.push(`${path} ${r.status}`);
}
console.log(`guard: ${songs.length - bad.length}/${songs.length} playlist songs serve${bad.length ? `; failing: ${bad.join(", ")}` : ""}`);
process.exit(bad.length ? 1 : 0);
