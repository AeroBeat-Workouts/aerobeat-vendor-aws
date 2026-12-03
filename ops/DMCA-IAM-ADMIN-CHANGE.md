# Human AWS administrator: DMCA receiving and reader exceptions

These are proposed edits for Derrick, not changes made by the agent. Two actual explicit denies prevent setup. Adding Allow statements alone will NOT override them.

## 1. Receiving setup

In policy `aerobeat-agent-auth`, statement `SesOnlyAerobeatDomain`, the existing `ses:Create*` and `ses:Update*` deny includes these three required operations:

- ses:CreateReceiptRuleSet
- ses:CreateReceiptRule
- ses:UpdateReceiptRule

Narrow that deny to exclude exactly these operations. In the IAM visual editor, expand the existing Create/Update selection and leave every other currently selected Create/Update action denied; unselect only these three. This replaces the two wildcards with their current individual actions. Keep the existing Delete/Put/Send/Tag/Untag restrictions, domain/configuration NotResource list, Cognito restrictions and NoEditingAuthPolicy unchanged. Do NOT simply remove both wildcards or detach the auth policy. Future new SES Create/Update actions should be reviewed when maintaining this enumerated list.

Add this receiving setup Allow (reads/verification are included because the deployment uses them):

```json
{
  "Sid": "DmcaReceivingSetupUsEast1",
  "Effect": "Allow",
  "Action": [
    "ses:DescribeActiveReceiptRuleSet",
    "ses:DescribeReceiptRuleSet",
    "ses:DescribeReceiptRule",
    "ses:CreateReceiptRuleSet",
    "ses:CreateReceiptRule",
    "ses:UpdateReceiptRule",
    "ses:SetActiveReceiptRuleSet",
    "ses:VerifyDomainIdentity",
    "ses:GetIdentityVerificationAttributes"
  ],
  "Resource": "*",
  "Condition": {"StringEquals": {"aws:RequestedRegion": "us-east-1"}}
}
```

AWS does not support resource-level ARN scoping for these receipt-control operations. An Allow limited to a receipt-rule-set ARN will not work. This is necessarily regional receiving-control permission, not an IAM-enforced single-name grant. The approved script limits changes to rule set/rule `aerobeat-dmca-inbound` and subdomain `dmca-inbound.aerobeat-workouts.com`, refuses foreign active rules and never changes root MX. If that regional permission is unacceptable, an administrator must perform those SES operations instead; do not bypass the deny.

Intended receipt set ARN for administrator inspection (not an effective IAM Resource restriction): `arn:aws:ses:us-east-1:843645575621:receipt-rule-set/aerobeat-dmca-inbound`.

Reference: [AWS SES service authorization table](https://docs.aws.amazon.com/service-authorization/latest/reference/list_ses.html).

## 2. Query-only watchdog role

The role and reference-only local profile already exist, but STS assumption is explicitly denied by `aerobeat-agent-admin` statement `NoAssume`. Replace ONLY that statement with:

```json
{
  "Sid": "NoAssumeExceptDmcaReader",
  "Effect": "Deny",
  "Action": "sts:AssumeRole",
  "NotResource": "arn:aws:iam::843645575621:role/aerobeat-dmca-reader"
}
```

Add the matching exact-role Allow:

```json
{
  "Sid": "AssumeDmcaReaderOnly",
  "Effect": "Allow",
  "Action": "sts:AssumeRole",
  "Resource": "arn:aws:iam::843645575621:role/aerobeat-dmca-reader"
}
```

The existing reader role trusts only aerobeat-agent and has only DynamoDB Query on `arn:aws:dynamodb:us-east-1:843645575621:table/aerobeat-social`, with LeadingKeys limited to `dmca-inbound` and `dmca`. It has the existing agent permission boundary. No Scan/GetItem/writes/SES sending or receiving permissions are granted. Local profile `aerobeat-inbox-readonly` contains only this role ARN, source_profile=aerobeat and region; no keys were copied. Actual assumption/query is NOT ready until the human changes the deny and a new read-back succeeds.
