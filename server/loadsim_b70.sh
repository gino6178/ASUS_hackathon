#!/usr/bin/env bash
# Scheduling experiment on the B70 (needs sc-llm started with --scheduling-policy priority, see server/b70.sh).
# Same arrivals in every run: live coaching questions at LAMBDA/s for DURATION s, plus BG proactive jobs.
#   bash server/loadsim_b70.sh          results in bench/loadsim-<timestamp>/
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/bench/loadsim-$(date +%Y%m%d-%H%M)"; mkdir -p "$OUT"
NODE="$ROOT/node/bin/node"
BG="${BG:-300}"; LAMBDA="${LAMBDA:-0.7}"; DURATION="${DURATION:-240}"; K="${K:-16}"
run() { # name json
  echo "$(date +%T) $1 start"
  ROWS=1 "$NODE" "$ROOT/server/loadsim.mjs" "$2" > "$OUT/$1.json" 2> "$OUT/$1.err"
  echo "$(date +%T) $1 done"; sleep 20
}
xpu-smi dump --device 0 --metrics POWER,CLOCK,MEMORY --interval 1 > "$OUT/xpu_gpu0.csv" 2>&1 &
XPU=$!
common="\"lambda\":$LAMBDA,\"duration\":$DURATION"
run 0-baseline        "{\"name\":\"baseline\",\"bgN\":0,$common}"
run 1-fcfs-burst      "{\"name\":\"fcfs-burst\",\"bgN\":$BG,\"bgConc\":0,\"bgPrio\":0,\"intPrio\":0,$common}"
run 2-priority-burst  "{\"name\":\"priority-burst\",\"bgN\":$BG,\"bgConc\":0,\"bgPrio\":10,\"intPrio\":0,$common}"
run 3-paced           "{\"name\":\"paced\",\"bgN\":$BG,\"bgConc\":$K,\"bgPrio\":0,\"intPrio\":0,$common}"
run 4-paced-priority  "{\"name\":\"paced-priority\",\"bgN\":$BG,\"bgConc\":$K,\"bgPrio\":10,\"intPrio\":0,$common}"
kill $XPU 2>/dev/null
echo "ALL DONE $OUT"
