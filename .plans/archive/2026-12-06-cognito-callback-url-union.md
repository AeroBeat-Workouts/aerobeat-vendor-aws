# Restore Cognito sign-in return URLs

Status: COMPLETE — actual production configuration read back December6 00:33 ET.
Owner: Backend2, assigned and explicitly approved by C4.
Bead: aerobeat-web-assembly-zffk.3.69.14.8.1, under Integration's original-tab sign-in repair.

## Purpose and approved scope
The live browser client's callback list lacked the pages used by the integration
app. Its auth.js explicitly registers the review pages themselves, not an
additional auth/callback suffix. C4 requested a read, approved this exact additive
union, then explicitly said GO before the write. This is configuration repair only,
not proof that sign-in returns to the correct browser tab.

Add to BOTH CallbackURLs and LogoutURLs, preserving every existing URL:
- https://www.aerobeat-workouts.com/link/
- https://www.aerobeat-workouts.com/review/integration/
- http://localhost:5173/review/integration/

Production pool: us-east-1_5vfqfRKzQ. Browser client: aerobeat-game,
5muqonff85cduklpdd0941qftn. The separate aerobeat-dev-tests client was untouched.
Use the existing aerobeat AWS profile in us-east-1. No credential or secret value
belongs in this plan, its receipt or chat.

## Actual change and result
Read the full current browser client in process memory. Select only fields the
installed update-user-pool-client schema supports. Preserve every reported value,
union the three URLs into the two lists, then call update-user-pool-client once.
ClientSecret and read-only timestamps were never part of the update or output.
The full read was repeated immediately before the update, not built from an old
snapshot. A fresh describe after the update compared every supplied field,
normalizing unordered arrays; all matched. No secret changed or was printed.

Both lists now contain six entries. Existing callback URLs remain localhost5173,
apex HTTPS and www HTTPS with /auth/callback. Existing logout URLs remain those
three origins with /. The three additions above are present in both lists.
AllowedOAuthFlows remains [code]. AllowedOAuthScopes remains
[email, openid, profile]. AllowedOAuthFlowsUserPoolClient remains true.

Actual AWS CLI returned exit0. Only the five requested OAuth fields were sent to
C4 and Integration as the receipt. No Lambda/API deployment, identity/account
change, permission weakening or other vendor setting was performed.

## Next owner and limits
Integration owns the genuine original-tab/popup flow and parent Bead .14.8.
This configuration result does not pass browser sign-in, PKCE/state, age/account
or private-data acceptance. Future E2E setup must preserve existing URLs instead
of replacing the entire list. Do not remove legacy callbacks as part of this fix.

Documentation is this completed record; no new product code or test framework.
Existing backend477/136/25 source results and installed production1wSV are unchanged.
ui_fidelity: not_applicable — AWS configuration only.
