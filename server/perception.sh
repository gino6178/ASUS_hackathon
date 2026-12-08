#!/usr/bin/env bash
# The perception worker (perception/, docs/perception.md) on the station's GPU, next to the models of server/l4.sh.
# It analyses uploaded match videos one at a time; the agent gateway queues them (agent/src/perception.js) through
# the shared spool folder and copies the results into web/dist and web/public.
#   server/perception.sh build     the image (PyTorch CUDA base, ffmpeg, TrackNetV5 from GitHub, rtmlib pose models)
#   server/perception.sh start     the worker container, its PyTorch memory capped at PERC_GPU_GB (default 3)
#   server/perception.sh stop | status | logs
#   server/perception.sh run VIDEO ID [--names 'A;B' --event TEXT --corners JSON]   one video now, results to the spool
#   server/perception.sh horizon VIDEO   the court fit's horizon step: MapAnything on the CPU (the highlights image,
#                                        never the GPU), once per video, cached in the spool's horizon/ (the gateway
#                                        starts it next to each job; the worker waits for it up to HZ_TIMEOUT seconds)
# The gateway must use the same spool: PERCEPTION_SPOOL=<ROOT>/perception/spool (its default).
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IMAGE="${PERC_IMAGE:-shuttlecoach-perception}"
SPOOL="${PERCEPTION_SPOOL:-$ROOT/perception/spool}"
# PyTorch (the 2D tracker) is capped at PERC_GPU_GB; it peaks at 2.4 GB with batch 2. With the pose models (ONNX
# Runtime) and the CUDA contexts the container peaked at 3.6 GB on an L4: budget 4 GB (docs/perception.md)
GPU_GB="${PERC_GPU_GB:-3}"; TRACK_BS="${PERC_TRACK_BS:-2}"
# the live webcam mode (perception/live.py): a WebSocket in the same process, on the same models, published only on
# this host's loopback; Caddy serves it at /live/ (server/l4.sh caddy). Pages from other origins cannot connect.
LIVE_PORT="${PERC_LIVE_PORT:-8790}"
LIVE_ORIGINS="${PERC_LIVE_ORIGINS:-https://${SITE:-34-47-78-51.sslip.io},http://localhost:5190,http://localhost:5196,http://127.0.0.1:5190}"
docker() { if [ -w /var/run/docker.sock ]; then command docker "$@"; else sudo docker "$@"; fi; }
# the horizon step (docs/perception.md, "Court calibration"): the highlights image's MapAnything, on the CPU only, at
# the lowest priority, at most HZ_TIMEOUT seconds; no network, no GPU. A video is known by its size and first 8 MB.
# Its container is capped at HZ_MEM_GB of RAM (it peaks at 3.5 GB) and starts only with 1 GB more than that available:
# the VM has no swap and the model servers must never be pushed out.
HZ_IMAGE="${HL_IMAGE:-shuttlecoach-highlights}"; HZ_TIMEOUT="${HZ_TIMEOUT:-90}"; HZ_THREADS="${HZ_THREADS:-8}"; HZ_MEM_GB="${HZ_MEM_GB:-4}"
video_key() { echo "$(head -c 8388608 "$1" | sha1sum | cut -c1-16)-$(stat -c %s "$1")"; }

case "${1:-}" in
  build) docker build -t "$IMAGE" "$ROOT/perception" ;;
  start)
    mkdir -p "$SPOOL"
    pgrep -x nvidia-persistenced >/dev/null || sudo systemctl start nvidia-persistenced 2>/dev/null || sudo nvidia-persistenced
    if docker ps --format '{{.Names}}' | grep -qx sc-perception; then echo "sc-perception already running"; exit 0; fi
    docker rm -f sc-perception >/dev/null 2>&1
    docker run -d --name sc-perception --restart unless-stopped --gpus all -e PERC_GPU_GB="$GPU_GB" -e PERC_TRACK_BS="$TRACK_BS" \
      -e PERC_LIVE_ORIGINS="$LIVE_ORIGINS" -p "127.0.0.1:$LIVE_PORT:8790" \
      -v "$SPOOL:/work" "$IMAGE" serve --spool /work >/dev/null && echo "sc-perception started (PyTorch cap ${GPU_GB} GB), spool $SPOOL, live on 127.0.0.1:$LIVE_PORT"
    ;;
  stop) docker rm -f sc-perception ;;
  status) docker ps --filter name=sc-perception --format '{{.Names}}  {{.Status}}'; ls -t "$SPOOL/jobs" 2>/dev/null | head -5
    nvidia-smi --query-compute-apps=pid,used_memory --format=csv,noheader ;;
  logs) docker logs --tail 40 sc-perception ;;
  run) shift; v="$(realpath "$1")"; id="$2"; shift 2
    hz=(); if [ "${HZ:-on}" = on ]; then hz=(--horizon); bash "$0" horizon "$v" > /dev/null 2>&1 & fi   # the worker waits for it
    docker run --rm --gpus all -e PERC_GPU_GB="$GPU_GB" -e PERC_TRACK_BS="$TRACK_BS" -v "$(dirname "$v"):/in:ro" -v "$SPOOL:/work" \
      "$IMAGE" run "/in/$(basename "$v")" --id "$id" --out "/work/out/$id" "${hz[@]}" "$@" ;;
  horizon) v="$(realpath "$2")"; mkdir -p "$SPOOL/horizon"; key="$(video_key "$v")"; f="$SPOOL/horizon/$key.json"
    if grep -q '"state": "done"' "$f" 2>/dev/null; then cat "$f"; echo; exit 0; fi   # cached: this video was done before
    if grep -q '"state": "running"' "$f" 2>/dev/null && [ $(( $(date +%s) - $(stat -c %Y "$f") )) -lt $((HZ_TIMEOUT + 30)) ]; then
      echo "already running for $key"; exit 0; fi
    mark() { echo "$1" > "$f.tmp" && mv "$f.tmp" "$f"; }
    mark "{\"state\": \"running\", \"started\": $(date +%s)}"   # the worker waits while it runs
    if ! docker image inspect "$HZ_IMAGE" >/dev/null 2>&1; then mark '{"state": "failed", "error": "no highlights image"}'; exit 1; fi
    avail=$(awk '/MemAvailable/ {print int($2 / 1024)}' /proc/meminfo)
    if [ "$avail" -lt $(( (HZ_MEM_GB + 1) * 1024 )) ]; then mark "{\"state\": \"failed\", \"error\": \"only $avail MB of RAM available\"}"; exit 1; fi
    docker run --rm --network none --cpu-shares 128 --memory "${HZ_MEM_GB}g" --memory-swap "${HZ_MEM_GB}g" -e OMP_NUM_THREADS="$HZ_THREADS" \
      -v "$(dirname "$v"):/in:ro" -v "$SPOOL/horizon:/out" --entrypoint nice "$HZ_IMAGE" -n 19 \
      timeout -k 5 "$HZ_TIMEOUT" python /app/worker.py horizon "/in/$(basename "$v")" --out "/out/$key.json" --threads "$HZ_THREADS"
    grep -q '"state": "running"' "$f" && mark "{\"state\": \"failed\", \"error\": \"timed out or killed (${HZ_TIMEOUT} s)\"}"
    cat "$f"; echo ;;
  *) echo "usage: $0 build|start|stop|status|logs|run VIDEO ID|horizon VIDEO"; exit 1 ;;
esac
