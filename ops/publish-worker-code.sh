#!/usr/bin/env bash
# Upload the service source the GPU worker runs (pulled at each boot; no AMI rebuild).
# Only source files: node_modules and the Python/bsgen environment stay in the AMI.
set -euo pipefail
cd "$(dirname "$0")/../.."
AWS="${AWS:-aws}"; ACCT="$($AWS sts get-caller-identity --query Account --output text)"
tar czf /tmp/aerobeat-src.tgz --exclude node_modules --exclude .git --exclude dist --exclude test \
  aerobeat-bsgen-service/src aerobeat-bsgen-service/package.json aerobeat-vendor-aws/src aerobeat-vendor-aws/package.json aerobeat-web-content-authoring/src aerobeat-web-content-authoring/package.json aerobeat-web-vendor-beatsaver/src aerobeat-web-vendor-beatsaver/scripts aerobeat-vendor-youtube/src gambit-bsgen/scripts gambit-bsgen/bsgen/*.py
$AWS s3 cp /tmp/aerobeat-src.tgz "s3://aerobeat-charts-$ACCT/worker-code/src.tgz" --region us-east-1 --only-show-errors
rm /tmp/aerobeat-src.tgz; echo "published worker code"
