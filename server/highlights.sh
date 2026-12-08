#!/usr/bin/env bash
# The highlights worker (highlights/, docs/highlights.md): slow-motion highlight clips of the best smashes and a
# frozen-time orbit (or a zoom) for each, from the match data the perception worker publishes. Ported from Serve.
#   server/highlights.sh build          the image (PyTorch CUDA base, ffmpeg, MapAnything, the model weights baked in)
#   server/highlights.sh start          the worker container sc-highlights, only with HIGHLIGHTS_LIVE=on (off by default:
#                                       the station's GPU has no room for it next to the running models)
#   server/highlights.sh stop | status | logs
#   server/highlights.sh run MATCH [--top N] [--video FILE] [--no-orbit] [--peak]    one match now -> spool out/MATCH
#   server/highlights.sh publish MATCH  copy spool out/MATCH/{data,media} into web/dist and web/public
#   server/highlights.sh calib VIDEO [--corners JSON] [--frames N]   the MapAnything calibration test (JSON on stdout)
# The gateway (agent/src/highlights.js) queues on-demand jobs in the same spool: HIGHLIGHTS_SPOOL=<ROOT>/highlights/spool.
# A job waits for the perception worker to be idle (its spool, PERCEPTION_SPOOL) and for HL_MIN_FREE_GB of free GPU
# memory, and holds <perception spool>/gpu.lock while it runs.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IMAGE="${HL_IMAGE:-shuttlecoach-highlights}"
SPOOL="${HIGHLIGHTS_SPOOL:-$ROOT/highlights/spool}"
PSPOOL="${PERCEPTION_SPOOL:-$ROOT/perception/spool}"
WEBSRC="${HL_WEB:-$ROOT/web/public}"
MIN_FREE="${HL_MIN_FREE_GB:-8.5}"
docker() { if [ -w /var/run/docker.sock ]; then command docker "$@"; else sudo docker "$@"; fi; }
# low CPU priority and at most 4 threads: the gateway and the model servers share the VM's 8 vCPUs
RUNARGS=(--gpus all --shm-size 2g --cpu-shares 256 -e ORBIT_THREADS="${HL_THREADS:-4}" -e OMP_NUM_THREADS="${HL_THREADS:-4}"
  -e HL_MIN_FREE_GB="$MIN_FREE" -v "$WEBSRC:/web:ro" -v "$SPOOL:/work" -v "$PSPOOL:/perc")

case "${1:-}" in
  build)
    ctx="$(mktemp -d)"
    cp "$ROOT"/highlights/Dockerfile "$ROOT"/highlights/requirements.txt "$ROOT"/highlights/*.py "$ctx"/
    # perception's TrackNetV5 wrapper and court fit, used as they are (perception/ is not edited)
    cp "$ROOT/perception/track.py" "$ROOT/perception/court.py" "$ctx/"
    docker build -t "$IMAGE" "$ctx"; rc=$?; rm -rf "$ctx"; exit $rc ;;
  start)
    if [ "${HIGHLIGHTS_LIVE:-off}" != on ]; then echo "highlights on demand are off (HIGHLIGHTS_LIVE=on to start the worker)"; exit 0; fi
    mkdir -p "$SPOOL" "$PSPOOL"
    if docker ps --format '{{.Names}}' | grep -qx sc-highlights; then echo "sc-highlights already running"; exit 0; fi
    docker rm -f sc-highlights >/dev/null 2>&1
    docker run -d --name sc-highlights --restart unless-stopped "${RUNARGS[@]}" "$IMAGE" serve --spool /work --web /web --perc /perc >/dev/null \
      && echo "sc-highlights started: spool $SPOOL, needs ${MIN_FREE} GB free on the GPU and an idle perception worker"
    ;;
  stop) docker rm -f sc-highlights ;;
  status) docker ps --filter name=sc-highlights --format '{{.Names}}  {{.Status}}'; ls -t "$SPOOL/jobs" 2>/dev/null | head -5
    [ -f "$PSPOOL/gpu.lock" ] && echo "gpu.lock: $(cat "$PSPOOL/gpu.lock")"
    nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader ;;
  logs) docker logs --tail 40 sc-highlights ;;
  run) shift; mid="$1"; shift; extra=()
    mkdir -p "$SPOOL/out"
    args=("$@")
    for i in "${!args[@]}"; do
      if [ "${args[$i]}" = --video ]; then v="$(realpath "${args[$((i+1))]}")"; extra=(-v "$(dirname "$v"):/in:ro"); args[$((i+1))]="/in/$(basename "$v")"; fi
    done
    docker run --rm "${RUNARGS[@]}" "${extra[@]}" "$IMAGE" run "$mid" --web /web --out "/work/out/$mid" "${args[@]}" ;;
  publish) mid="$2"; out="$SPOOL/out/$mid"
    [ -f "$out/data/highlights/$mid.json" ] || { echo "no highlights for $mid in $out"; exit 1; }
    for web in "$ROOT/web/dist" "$ROOT/web/public"; do
      [ -d "$web" ] || continue
      mkdir -p "$web/data/highlights" "$web/media/highlights"
      cp "$out/data/highlights/$mid.json" "$web/data/highlights/"
      rm -rf "$web/media/highlights/$mid" && cp -r "$out/media/highlights/$mid" "$web/media/highlights/"
    done
    echo "published $mid: $(ls "$out/media/highlights/$mid" | wc -l) files" ;;
  calib) shift; v="$(realpath "$1")"; shift
    docker run --rm "${RUNARGS[@]}" -v "$(dirname "$v"):/in:ro" "$IMAGE" calib "/in/$(basename "$v")" "$@" ;;
  *) echo "usage: $0 build|start|stop|status|logs|run MATCH|publish MATCH|calib VIDEO"; exit 1 ;;
esac
