#!/usr/bin/env bash
# Full scheduling study on the B70 (about 3 hours). Needs server/b70.sh start (vLLM with --scheduling-policy priority).
#   Part B  the real gateway, 5,000 players training at the same time (server/scale_test.mjs, gateway on :8788)
#   Part A  model-level sweeps (server/loadsim.mjs): background concurrency, live load, repeated runs
# Results: bench/full-<timestamp>/  (one JSON per run, run.log, GPU telemetry)
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/bench/full-$(date +%Y%m%d-%H%M)"; mkdir -p "$OUT"
NODE="$ROOT/node/bin/node"
log() { echo "$(date +%T) $*" | tee -a "$OUT/run.log"; }
xpu-smi dump --device 0 --metrics POWER,CLOCK,MEMORY --interval 5 > "$OUT/xpu_gpu0.csv" 2>&1 &
XPU=$!

scale() { log "B $1 start"; "$NODE" "$ROOT/server/scale_test.mjs" "$2" > "$OUT/B-$1.json" 2> "$OUT/B-$1.err"; log "B $1 done"; sleep 20; }
sim()   { log "A $1 start"; ROWS=1 "$NODE" "$ROOT/server/loadsim.mjs" "$2" > "$OUT/A-$1.json" 2> "$OUT/A-$1.err"; log "A $1 done"; sleep 15; }

# Part B: gateway end to end, 5,000 players, live questions at 0.7/s
scale 1-today-serial        '{"name":"today: one player at a time, no priority, write per change","players":5000,"bgConc":1,"priority":0,"flushMs":0,"lambda":0.7,"maxSeconds":600}'
scale 2-pool16-oldstore     '{"name":"pool of 16 + priority, write per change","players":5000,"bgConc":16,"priority":1,"flushMs":0,"lambda":0.7,"maxSeconds":600}'
scale 3-pool32              '{"name":"pool of 32 + priority, batched writes","players":5000,"bgConc":32,"priority":1,"flushMs":500,"lambda":0.7,"maxSeconds":600}'
scale 4-pool16-full5000     '{"name":"pool of 16 + priority, batched writes (all 5,000)","players":5000,"bgConc":16,"priority":1,"flushMs":500,"lambda":0.7,"maxSeconds":9000}'

# Part A: model-level sweeps, 300 background jobs + live questions
c='"bgN":300,"duration":240'
for K in 4 8 16 32 64; do sim "K$K" "{\"name\":\"paced-priority K=$K\",$c,\"bgConc\":$K,\"bgPrio\":10,\"intPrio\":0,\"lambda\":0.7}"; done
for L in 0.35 1.4 2.1; do sim "L$L" "{\"name\":\"paced-priority K=16, live $L/s\",$c,\"bgConc\":16,\"bgPrio\":10,\"intPrio\":0,\"lambda\":$L}"; done
for S in 8 9; do
  sim "fcfs-s$S"  "{\"name\":\"fcfs-burst seed $S\",$c,\"bgConc\":0,\"bgPrio\":0,\"intPrio\":0,\"lambda\":0.7,\"seed\":$S}"
  sim "best-s$S"  "{\"name\":\"paced-priority K=16 seed $S\",$c,\"bgConc\":16,\"bgPrio\":10,\"intPrio\":0,\"lambda\":0.7,\"seed\":$S}"
done

kill $XPU 2>/dev/null
log "ALL DONE $OUT"
