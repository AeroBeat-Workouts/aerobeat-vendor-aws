// Post-deploy guard: every song in every scheduled playlist (and today's daily) must still
// serve its package. Exit 1 on any failure. Uses the admin token.
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
const B = process.env.API ?? "https://api.aerobeat-workouts.com";
const tok = (await new SecretsManagerClient({ region: "us-east-1" }).send(new GetSecretValueCommand({ SecretId: "aerobeat-admin-token" }))).SecretString;
const { playlists } = await (await fetch(`${B}/v1/admin/playlists`, { headers: { authorization: `Bearer ${tok}` } })).json();
const songs = [...new Set(playlists.filter((p) => ["scheduled", "derrick_pending", "approved"].includes(p.status)).flatMap((p) => p.songs.map((s) => `${s.provider}/${s.mapId}`)))];
const bad = [];
for (const s of songs) { const r = await fetch(`${B}/v1/maps/${s}`, { headers: { authorization: `Bearer ${tok}` } }); if (r.status !== 200) bad.push(`${s} ${r.status}`); }
console.log(`guard: ${songs.length - bad.length}/${songs.length} playlist songs serve${bad.length ? `; failing: ${bad.join(", ")}` : ""}`);
process.exit(bad.length ? 1 : 0);
