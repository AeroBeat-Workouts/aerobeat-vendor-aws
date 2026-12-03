#!/opt/venv/bin/python
"""Offline real-runtime blank-video smoke; negative boundary only, not athlete proof."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

os.environ.setdefault("HOME", "/tmp")
os.environ.setdefault("MPLCONFIGDIR", "/tmp/matplotlib")

SERVICE = Path("/app/aerobeat-bsgen-service")
PYTHON = "/opt/venv/bin/python"
MODEL_SHA256 = "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def run(args, timeout=125):
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=timeout).stdout


def check_result(dto):
    require(dto["schemaVersion"] == 1 and dto["metricVersion"] == "modest2d-v1", "wrong schema/metrics version")
    require(dto["status"] == "insufficient_visibility" and dto["reason"] == "no_usable_pose_measurements", "blank video must have no usable pose")
    require(dto["view"] == "front" and dto["observations"] == [], "unexpected view/observations")
    require(dto["modelVersion"] == "mediapipe-pose-task-sha256:" + MODEL_SHA256, "analyzer model mismatch")
    require(bool(dto["metrics"]) and all(metric["value"] is None for metric in dto["metrics"].values()), "expected nonempty null metrics")
    sampling = dto["sampling"]
    require(sampling["decodedFrames"] == 10 and 3 <= sampling["sampledFrames"] <= 10, "unexpected frame counts")
    require(sampling["truncated"] is False and sampling["stopReason"] is None, "analysis truncated")
    return {key: dto[key] for key in ("status", "reason", "modelVersion", "runtimeVersion", "sampling")}


def main():
    require(sys.version_info[:2] == (3, 12), "Python 3.12 required")
    import cv2
    import mediapipe as mp
    import numpy as np
    from mediapipe.tasks.python import vision
    from mediapipe.tasks.python.core.base_options import BaseOptions

    require(callable(vision.PoseLandmarker.create_from_options) and BaseOptions.Delegate.CPU is not None, "CPU pose API unavailable")
    node_version = run(["node", "--version"]).strip()
    require(node_version.startswith("v22."), "Node 22 required")
    versions = {"python": sys.version.split()[0], "node": node_version, "opencv": cv2.__version__,
                "mediapipe": mp.__version__, "numpy": np.__version__,
                "ffmpeg": run(["ffmpeg", "-version"]).splitlines()[0],
                "ffprobe": run(["ffprobe", "-version"]).splitlines()[0]}
    model = Path(os.environ.get("AEROBEAT_RECORDING_MODEL_PATH", "/opt/aerobeat/models/pose_landmarker_lite.task"))
    require(hashlib.sha256(model.read_bytes()).hexdigest() == MODEL_SHA256, "model SHA256 mismatch")
    with tempfile.TemporaryDirectory(prefix="aerobeat-recording-smoke-") as directory:
        video = Path(directory) / "silent-blank.mp4"
        run(["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i",
             "color=c=black:s=160x120:r=10:d=1", "-an", "-c:v", "mpeg4", str(video)], timeout=20)
        probe = json.loads(run(["ffprobe", "-v", "error", "-count_frames", "-show_streams", "-show_format", "-of", "json", str(video)], timeout=20))
        streams = probe["streams"]
        require(len(streams) == 1 and streams[0]["codec_type"] == "video", "fixture must contain video only, no audio")
        stream = streams[0]
        require((stream["width"], stream["height"]) == (160, 120) and stream["r_frame_rate"] == "10/1", "wrong fixture dimensions/rate")
        require(int(stream["nb_read_frames"]) == 10 and abs(float(probe["format"]["duration"]) - 1) < 0.01, "wrong fixture duration/frame count")
        cli = json.loads(run([PYTHON, str(SERVICE / "scripts/analyze-workout-video.py"),
                              "--media-path", str(video), "--view", "front", "--model-path", str(model)]))
        source = ("import {createWorkoutVideoAnalyzer} from " + json.dumps((SERVICE / "src/domain/workout-video-analysis.js").as_uri()) + ";"
                  "const worker=createWorkoutVideoAnalyzer(" + json.dumps({"python": PYTHON, "modelPath": str(model)}) + ");"
                  "console.log(JSON.stringify(await worker.analyze(" + json.dumps({"mediaPath": str(video), "view": "front"}) + ")));" )
        wrapper = json.loads(run(["node", "--input-type=module", "-e", source]))
        results = {"pythonCli": check_result(cli), "nodeWrapper": check_result(wrapper)}
    print(json.dumps({"status": "pass", "scope": "negative-boundary-only", "positivePersonProof": False,
                      "versions": versions, "fixture": {"container": "mp4", "audioStreams": 0, "frames": 10},
                      "results": results}, separators=(",", ":"), allow_nan=False))


if __name__ == "__main__":
    main()
