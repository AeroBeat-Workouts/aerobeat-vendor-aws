# Generic one-shot CLI image. No Lambda runtime, server, queue poller or GPU runtime.
FROM node:22-bookworm-slim AS node-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM python:3.12-slim-bookworm
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg libglib2.0-0 libgomp1 libportaudio2 libegl1 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=node-deps /usr/local/bin/node /usr/local/bin/node
COPY --from=node-deps /app/node_modules /app/node_modules
COPY package.json /app/package.json
COPY requirements.txt /opt/aerobeat/requirements.txt
RUN python -m venv /opt/venv \
 && /opt/venv/bin/python -m pip install --no-cache-dir --no-deps -r /opt/aerobeat/requirements.txt
COPY model/pose_landmarker_lite.task /opt/aerobeat/models/pose_landmarker_lite.task
RUN /opt/venv/bin/python -c "import hashlib; from pathlib import Path; assert hashlib.sha256(Path('/opt/aerobeat/models/pose_landmarker_lite.task').read_bytes()).hexdigest() == '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a'"
COPY source/ /app/
COPY smoke.py /opt/aerobeat/smoke.py
# A host may stage with umask0077. Runtime code/model must remain readable by USER.
RUN chmod -R a+rX /app /opt/aerobeat
ENV PATH="/opt/venv/bin:${PATH}" \
    PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    HOME=/tmp MPLCONFIGDIR=/tmp/matplotlib \
    OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2 \
    AEROBEAT_RECORDING_PYTHON=/opt/venv/bin/python \
    AEROBEAT_RECORDING_MODEL_PATH=/opt/aerobeat/models/pose_landmarker_lite.task
WORKDIR /app/aerobeat-vendor-aws
USER 10001:10001
# Batch Command replaces CMD; keep ENTRYPOINT empty so shell overrides work.
ENTRYPOINT []
CMD ["node", "/app/aerobeat-vendor-aws/src/recording-worker.js"]
