#!/usr/bin/env bash
# Nightly backfill on DGX Sparks (00:00-06:00 ET, window granted by the Spark Center).
# Run from pico. Copies the current service code to each Spark, enqueues the backfill
# batch, starts N worker processes per Spark under setsid, and stops them at the deadline.
#
#   AWS_PROFILE=aerobeat ops/spark-backfill.sh start  [--hosts "dgx-spark-a dgx-spark-b"] [--procs 4] [--ids ids.txt] [--until 05:40]
#   ops/spark-backfill.sh stop   [--hosts ...]      # SIGTERM all workers now
#   ops/spark-backfill.sh status [--hosts ...]
#
# Spark workers use the narrow profile `aerobeat-spark-worker` (queue, catalog, takedowns,
# chart bucket only) and NO_SHUTDOWN=1 (never power off a Spark). Backfill jobs are
# enqueued at priority 0 (below athletes' requests), purpose "backfill".
set -euo pipefail
cd "$(dirname "$0")/../.."
CMD="${1:?start|stop|status}"; shift
HOSTS="derrick@100.100.104.55 derrick@dgx-spark-b"; PROCS=4; IDS=""; UNTIL="05:40"
while [ $# -gt 0 ]; do case "$1" in --hosts) HOSTS="$2"; shift 2;; --procs) PROCS="$2"; shift 2;; --ids) IDS="$2"; shift 2;; --until) UNTIL="$2"; shift 2;; *) echo "unknown $1"; exit 2;; esac; done
W='~/aerobeat-worker'

case "$CMD" in
stop)
  for h in $HOSTS; do ssh "$h" "pkill -TERM -f 'aerobeat-worker/src/aerobeat-vendor-aws/src/worker.js' || true; sleep 5; pgrep -fc 'aerobeat-vendor-aws/src/worker.js' || true" | sed "s|^|$h running after stop: |"; done ;;
status)
  for h in $HOSTS; do ssh "$h" "pgrep -fc 'aerobeat-vendor-aws/src/worker.js' || true; tail -n 3 $W/backfill-*.log 2>/dev/null | tail -n 6; nvidia-smi --query-gpu=utilization.gpu,memory.used --format=csv,noheader" | sed "s|^|$h: |"; done ;;
start)
  CONV="$(cd aerobeat-bsgen-service && node -e "import('./src/pipeline/convert.js').then(async m=>console.log(await m.converterSourceHash()))")"
  if [ -n "$IDS" ]; then
    (cd aerobeat-vendor-aws && node ops/enqueue-backfill.mjs "../$IDS")
  fi
  for h in $HOSTS; do
    ssh "$h" "mkdir -p $W/src"
    for r in aerobeat-bsgen-service aerobeat-vendor-aws aerobeat-web-content-authoring aerobeat-web-vendor-beatsaver aerobeat-web-contracts aerobeat-web-hash; do
      rsync -a --delete --exclude .git --exclude node_modules --exclude dist --exclude .tmp --exclude .work "$r/" "$h:aerobeat-worker/src/$r/"
    done
    ssh "$h" "export PATH=\$HOME/aerobeat-worker/node/bin:\$PATH; for r in aerobeat-bsgen-service aerobeat-vendor-aws aerobeat-web-content-authoring aerobeat-web-vendor-beatsaver; do (cd $W/src/\$r && npm install --silent --omit=dev --no-audit --no-fund >/dev/null 2>&1); done; echo deps ok"
    ssh "$h" "cd $W/src/aerobeat-vendor-aws && for i in \$(seq 1 $PROCS); do
      AWS_PROFILE=aerobeat-spark-worker AWS_REGION=us-east-1 BUCKET=aerobeat-charts-843645575621 TABLE_PREFIX=aerobeat- \
      BSGEN_ROOT=\$HOME/aerobeat-worker/bsgen PYTHON=\$HOME/aerobeat-worker/.venv/bin/python VENDOR_REPO=$W/src/aerobeat-web-vendor-beatsaver \
      STABLE_VERSION=1.5.3 STABLE_WEIGHTS=9616d0e03c4e370e68a45b9d247322a814e54dc9d121a448c67b0dc7198f235c CONVERTER_VERSION='$CONV' \
      IDLE_MINUTES=10 NO_SHUTDOWN=1 PATH=\$HOME/aerobeat-worker/bin:\$HOME/aerobeat-worker/node/bin:\$HOME/aerobeat-worker/.venv/bin:/usr/bin:/bin \
      setsid nohup node src/worker.js > $W/backfill-\$i.log 2>&1 < /dev/null & disown; done
      # Hard stop at the end of the window, whatever happens.
      setsid nohup bash -c 'sleep \$(( \$(date -d \"$UNTIL\" +%s) - \$(date +%s) + (\$(date -d \"$UNTIL\" +%s) < \$(date +%s) ? 86400 : 0) )); pkill -TERM -f aerobeat-vendor-aws/src/worker.js' >/dev/null 2>&1 < /dev/null & disown
      sleep 3; pgrep -fc aerobeat-vendor-aws/src/worker.js" | sed "s|^|$h workers: |"
  done ;;
esac
