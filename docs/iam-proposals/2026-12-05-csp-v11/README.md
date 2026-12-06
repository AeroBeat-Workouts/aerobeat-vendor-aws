# CSP edit rights — proposed IAM v11

**Ready for Derrick's review. Nothing applied.** Live default was still v10 at20:45 ET.
Console paste file: `policy-v11-console.json` in this directory. It is **6130/6144**
non-whitespace bytes (6131 bytes including its final newline).

## What changes
Permit `cloudfront:UpdateResponseHeadersPolicy` on exactly these existing policies:
- `425690f8-3c0b-44cb-bd46-23736faaa4b5` — aerobeat-site-game-v2.
- `601311d6-bcbf-4408-ae39-0a8db51e54b6` — aerobeat-site-review-v5.
Both ARNs use account843645575621. No distribution change is authorized by this
exception. Other policy updates and policy deletion remain denied. Existing
self-edit protection is unchanged. This packet does not change CSP itself.

The original tag guard is split so its update rule excludes only these two ARNs.
A second scoped deny preserves reads but prevents the exception from permitting
other mutations on those ARNs.

### Size-only simplification
The untouched v10 document is6029 bytes; adding the strict exception alone is too
large. Two equivalent redundancies were removed:
1. The second Allow's explicit IAM list. IAM uses its global us-east-1 endpoint;
   the unchanged first Allow already grants all those calls in us-east-1, subject
   to the unchanged denials. No IAM grant or self-edit exemption was added.
2. Duplicate `ec2:DeleteTags` denial, already covered by `ec2:Delete*` with the same
   project-tag test. The special CreateTags restriction remains.
AWS documents IAM's global-region behavior in its [region policy example](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_examples_aws_deny-requested-region.html).

**Existing-policy caveat:** v10 already allows `CreateResponseHeadersPolicy`.
Read-only simulation confirms v11 leaves that existing permission unchanged;
this proposal adds no create/delete permission. If “no Create” means revoke the
existing ability, that is a separate change—not silently included here.

## Human console / CLI
Use Derrick's separate administrator identity, **not the agent credentials**.
Current versions: v10(default),v9,v8,v7,v6. Delete **v6 only** to free one slot;
keep v9 and v10. Then edit the policy JSON, paste the complete console file and
save the new version as default (expected v11).

For CloudShell, upload `policy-v11-console.json` into the current directory first.
These are the exact two mutation commands for the human administrator; agents
have NOT run them:
```sh
aws iam delete-policy-version --policy-arn arn:aws:iam::843645575621:policy/aerobeat-agent-admin --version-id v6
aws iam create-policy-version --policy-arn arn:aws:iam::843645575621:policy/aerobeat-agent-admin --policy-document file://policy-v11-console.json --set-as-default
```
Rollback (keep v10 available):
```sh
aws iam set-default-policy-version --policy-arn arn:aws:iam::843645575621:policy/aerobeat-agent-admin --version-id v10
```

## Actual read-only checks
`simulate-proposal.mjs` passed against AWS `simulate-custom-policy`:
- Both exact response-policy updates: allowed.
- Unrelated synthetic response-policy ARN: explicitly denied.
- UpdateDistribution on a distribution ARN: explicitly denied.
- DeleteResponseHeadersPolicy on both exact ARNs: explicitly denied.
- Four agent-admin self-edit/delete operations: explicitly denied.
- Existing policy/config reads and IAM policy reads: allowed.
- Existing CreateResponseHeadersPolicy: allowed in BOTH v10 and v11, not a new grant.
Full results: `simulation-summary.json` and `simulate-*.json`.
The simulator limits each policy input to2000 characters, so the whole policy
was supplied as four complete-statement inputs with identical combined
allow/explicit-deny semantics. No statements were omitted. Invalid action/resource
type pairs were also denied implicitly, not misreported as valid explicit denials.
