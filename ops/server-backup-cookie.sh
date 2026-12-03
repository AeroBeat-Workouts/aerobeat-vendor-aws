#!/usr/bin/env bash
# Run on pico with its existing AWS profile. Transfer sanitized data, never credentials.
set -euo pipefail
umask 077
HERE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
CACHE=${BACKUP_CACHE:-"$HOME/.dsh/state/aerobeat-server-backup"}
REMOTE=cookie
DEST=/home/derrick/aerobeat-backup
mkdir -p "$CACHE"
exec 9>"$CACHE/run.lock"
flock -n 9 || { echo 'An AeroBeat backup is already running.' >&2; exit 1; }

# Derrick chose the internal NVMe. Fail rather than silently writing onto an Apex USB disk.
ssh -o BatchMode=yes "$REMOTE" 'set -eu
  test "$(findmnt -n -o SOURCE -T /home/derrick)" = /dev/nvme0n1p2
  available=$(df -Pk /home/derrick | awk "NR==2 {print \$4}")
  test "$available" -ge 115343360
  mkdir -p /home/derrick/aerobeat-backup
  chmod 700 /home/derrick/aerobeat-backup
  test "$(findmnt -n -o SOURCE -T /home/derrick/aerobeat-backup)" = /dev/nvme0n1p2
'

# Streaming sequential I/O, not GPU work. Leave AWS credentials where they already live.
snapshot=$(readlink "$CACHE/pending" || true)
if [[ -z "$snapshot" ]]; then
  reuse=()
  prior=$(readlink "$CACHE/latest" || true)
  if [[ -n "$prior" ]]; then reuse=(--previous "$prior"); fi
  snapshot=$(AWS_PROFILE=${AWS_PROFILE:-aerobeat} "${NODE_BIN:-node}" "$HERE/server-backup.mjs" backup \
    --root "$CACHE" --bucket aerobeat-charts-843645575621 --prefix aerobeat- --region us-east-1 "${reuse[@]}")
  ln -sfn "$snapshot" "$CACHE/latest"
  ln -sfn "$snapshot" "$CACHE/pending"
fi
id=$(basename -- "$snapshot")
[[ "$id" =~ ^[0-9TZ.-]+-[0-9a-f-]+$ ]] || { echo 'Unexpected snapshot name.' >&2; exit 1; }
previous=$(ssh -o BatchMode=yes "$REMOTE" "readlink '$DEST/latest' || true")
links=()
if [[ "$previous" =~ ^[0-9TZ.-]+-[0-9a-f-]+$ ]]; then links=("--link-dest=$DEST/$previous"); fi
# A transfer remains visibly incomplete until rsync succeeds. No destructive sync.
if ! ssh -o BatchMode=yes "$REMOTE" "test -f '$DEST/$id/manifest.json'"; then
  rsync -a --partial --checksum --bwlimit=10240 "${links[@]}" --rsync-path='nice -n 15 ionice -c 3 rsync' \
    "$snapshot/" "$REMOTE:$DEST/.transfer-$id/"
  ssh -o BatchMode=yes "$REMOTE" "mv '$DEST/.transfer-$id' '$DEST/$id'"
fi
ssh -o BatchMode=yes "$REMOTE" "set -eu; ln -sfn '$id' '$DEST/latest'; du -sh '$DEST'; df -h '$DEST'"
rm -- "$CACHE/pending"
printf 'Complete snapshot: %s:%s/%s\n' "$REMOTE" "$DEST" "$id"
