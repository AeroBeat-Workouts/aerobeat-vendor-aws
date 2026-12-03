#!/bin/sh
# One isolated CPU container; no mounts, credentials, network or service entrypoint.
set -eu
if [ "$#" -ne 1 ] || [ -z "$1" ]; then
    echo "Usage: $0 IMAGE_TAG" >&2
    exit 2
fi
exec docker run --rm --network none --cpus 2 --memory 1g \
    --read-only --tmpfs /tmp:rw,size=128m \
    --env HOME=/tmp --env MPLCONFIGDIR=/tmp/matplotlib \
    --entrypoint /opt/venv/bin/python "$1" /opt/aerobeat/smoke.py
