#!/usr/bin/env bash
# Provision an AWS GPU worker host (run on a fresh Deep Learning Base Ubuntu 22.04 GPU
# AMI as user ubuntu). Expects /opt/aerobeat/src to already hold the repos (copied by
# ops/build-worker-ami.sh) and the bsgen model snapshot in ~/.cache/huggingface.
#
# Result: /opt/aerobeat with node, a Python venv with torch, bsgen's native rules built,
# static ffmpeg, and a systemd unit that runs the worker at boot.
set -euo pipefail
R=/opt/aerobeat
sudo mkdir -p $R && sudo chown ubuntu:ubuntu $R
cd $R

# Node 22 and static ffmpeg
[ -x node/bin/node ] || { mkdir -p node && curl -sSL https://nodejs.org/dist/v22.22.0/node-v22.22.0-linux-x64.tar.xz | tar xJ -C node --strip-components=1; }
[ -x bin/ffmpeg ] || { mkdir -p bin && curl -sSL https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz | tar xJ -C bin --strip-components=1 --wildcards '*/ffmpeg' '*/ffprobe'; }
export PATH=$R/bin:$R/node/bin:$PATH

# Python: bsgen needs >=3.10 (system 3.10 is fine). torch from the CUDA 12.4 index.
sudo apt-get -qq update && sudo apt-get -qq install -y python3-venv zip unzip >/dev/null
[ -x venv/bin/python ] || python3 -m venv venv
venv/bin/pip install -q --upgrade pip
venv/bin/pip install -q torch --index-url https://download.pytorch.org/whl/cu124
venv/bin/pip install -q huggingface-hub librosa numpy pillow safetensors scipy soundfile

# bsgen native rules (Rust)
[ -x ~/.cargo/bin/cargo ] || curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal >/dev/null
. ~/.cargo/env
(cd src/gambit-bsgen && PATH=$R/venv/bin:$PATH python scripts/build_native.py >/dev/null)

# Node deps for the worker composition (AWS SDK, authoring, beatsaver vendor)
(cd src/aerobeat-vendor-aws && npm ci --silent --omit=dev 2>/dev/null || npm install --silent --omit=dev)
(cd src/aerobeat-bsgen-service && npm install --silent --omit=dev)
(cd src/aerobeat-web-vendor-beatsaver && npm install --silent --omit=dev)
(cd src/aerobeat-web-content-authoring && npm install --silent --omit=dev)

# Worker service: env comes from /etc/aerobeat-worker.env (written at launch by user data).
sudo tee /etc/systemd/system/aerobeat-worker.service >/dev/null << EOF
[Unit]
Description=AeroBeat GPU worker
After=network-online.target
Wants=network-online.target
[Service]
User=ubuntu
EnvironmentFile=/etc/aerobeat-worker.env
Environment=PATH=$R/bin:$R/node/bin:$R/venv/bin:/usr/bin:/bin
Environment=BSGEN_ROOT=$R/src/gambit-bsgen
Environment=PYTHON=$R/venv/bin/python
Environment=VENDOR_REPO=$R/src/aerobeat-web-vendor-beatsaver
WorkingDirectory=$R/src/aerobeat-vendor-aws
ExecStart=$R/node/bin/node src/worker.js
StandardOutput=append:/var/log/aerobeat-worker.log
StandardError=append:/var/log/aerobeat-worker.log
[Install]
WantedBy=multi-user.target
EOF
sudo touch /var/log/aerobeat-worker.log && sudo chown ubuntu /var/log/aerobeat-worker.log
echo "ubuntu ALL=(root) NOPASSWD: /usr/sbin/shutdown" | sudo tee /etc/sudoers.d/aerobeat-shutdown >/dev/null
sudo systemctl daemon-reload && sudo systemctl enable aerobeat-worker >/dev/null

# Verify
venv/bin/python -c "import torch; assert torch.cuda.is_available(); print('torch', torch.__version__, torch.cuda.get_device_name(0))"
(cd src/gambit-bsgen && PATH=$R/bin:$R/venv/bin:$PATH python scripts/generate.py --help >/dev/null && echo "bsgen cli ok")
(cd src/aerobeat-vendor-aws && node --input-type=module -e "
import { createLocalComputeRunner } from '../aerobeat-bsgen-service/src/local/compute-runner.js';
const r = createLocalComputeRunner({ bsgenRoot: '$R/src/gambit-bsgen', python: 'x', device: 'cuda' });
console.log('version', await r.version(), 'weights', await r.weightsHash());")
