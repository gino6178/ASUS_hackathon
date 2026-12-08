#!/usr/bin/env bash
# Part C of the scheduling study: how many live questions per second one B70 serves inside the latency targets.
# Raises the live rate until the targets break (the "goodput" method of MLPerf / vllm bench serve).
#   C-m*  model level (loadsim, streaming): first-token time and time per output token, no background work
#   C-b*  model level with background jobs paced at 16 in flight and low priority (the gateway's production setting)
#   C-g*  the real gateway end to end (/api/chat, retrieval + LLM + number check), 5,000 players on file
# Usage: bash server/capacity_b70.sh [bench dir]   (default: the newest bench/full-*; waits for its ALL DONE first)
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$(ls -d "$ROOT"/bench/full-* | sort | tail -1)}"
NODE="$ROOT/node/bin/node"
while ! grep -q "ALL DONE" "$OUT/run.log" 2>/dev/null; do sleep 60; done
log() { echo "$(date +%T) $*" | tee -a "$OUT/run.log"; }
xpu-smi dump --device 0 --metrics POWER,CLOCK,MEMORY --interval 5 >> "$OUT/xpu_gpu0.csv" 2>&1 &
XPU=$!
sim()   { log "A $1 start"; ROWS=1 "$NODE" "$ROOT/server/loadsim.mjs" "$2" > "$OUT/A-$1.json" 2> "$OUT/A-$1.err"; log "A $1 done"; sleep 15; }
scale() { log "B $1 start"; "$NODE" "$ROOT/server/scale_test.mjs" "$2" > "$OUT/B-$1.json" 2> "$OUT/B-$1.err"; log "B $1 done"; sleep 20; }

for L in 1 2 3 4 5 6 8; do sim "C-m$L" "{\"name\":\"live only $L/s\",\"bgN\":0,\"duration\":180,\"lambda\":$L,\"intPrio\":0}"; done
for L in 2.8 3.5; do sim "C-b$L" "{\"name\":\"paced-priority K=16, live $L/s\",\"bgN\":300,\"duration\":240,\"bgConc\":16,\"bgPrio\":10,\"intPrio\":0,\"lambda\":$L}"; done
for L in 1 2 3 4 5 6 8; do scale "C-g$L" "{\"name\":\"gateway, live chat $L/s\",\"players\":5000,\"burst\":false,\"bgConc\":16,\"priority\":1,\"flushMs\":500,\"lambda\":$L,\"maxSeconds\":240}"; done
# Telegram, the production path: 500 askers with their own memories and history, varied questions; each question is
# filed by the local model (life.read), answered by a coach, then mined for memories (about 3 LLM calls)
for L in 1 2 3 4; do scale "C-t$L" "{\"name\":\"telegram, live $L/s\",\"players\":5000,\"via\":\"telegram\",\"burst\":false,\"bgConc\":16,\"priority\":1,\"flushMs\":500,\"lambda\":$L,\"maxSeconds\":240}"; done
# web chat with varied questions (C-g* repeats 4 questions, which vLLM's prefix cache serves almost for free)
for L in 4 8; do scale "C-v$L" "{\"name\":\"web varied, live $L/s\",\"players\":5000,\"via\":\"web-varied\",\"burst\":false,\"bgConc\":16,\"priority\":1,\"flushMs\":500,\"lambda\":$L,\"maxSeconds\":240}"; done
# evening peak through Telegram: live 1.5/s while all 5,000 players' pre-session advice fires at once
scale "C-tpeak" '{"name":"peak: telegram live 1.5/s + 5,000 pre-session jobs","players":5000,"via":"telegram","bgConc":16,"priority":1,"flushMs":500,"lambda":1.5,"maxSeconds":1800}'
# evening peak: live chat at 2/s while all 5,000 players' pre-session advice fires at once
scale "C-peak2" '{"name":"peak: live 2/s + 5,000 pre-session jobs (pool 16, priority)","players":5000,"bgConc":16,"priority":1,"flushMs":500,"lambda":2,"maxSeconds":1800}'

kill $XPU 2>/dev/null
log "CAPACITY DONE $OUT"
