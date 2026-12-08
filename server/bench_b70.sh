#!/usr/bin/env bash
# Performance validation on the Intel Arc Pro B70 instance. Needs server/b70.sh start to be running.
#   bash server/bench_b70.sh        results in bench/<timestamp>/ : vLLM serving benchmark (vllm bench serve, 1/4/8
#                                    concurrent users), app benchmark (server/bench_app.mjs), GPU telemetry (xpu-smi)
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/bench/$(date +%Y%m%d-%H%M)"; mkdir -p "$OUT"
HFB="$HOME/.cache/huggingface/bench"; mkdir -p "$HFB"
IN="${IN_LEN:-1024}"; OUTLEN="${OUT_LEN:-256}"   # about one coaching turn: fact sheet + memory in, a 260-token reply out

{ echo "date: $(date -Is)"; uname -r; xpu-smi discovery 2>&1 | grep -E "Device Name|Device ID" ; docker ps --format '{{.Names}} {{.Image}} {{.Status}}'; } > "$OUT/env.txt"
xpu-smi discovery -d 0 > "$OUT/gpu0.txt" 2>&1

# power, clock and memory (utilization counters read N/A on this driver, xpu-smi 2.0)
xpu-smi dump --device 0 --metrics POWER,CLOCK,MEMORY --interval 1 > "$OUT/xpu_gpu0.csv" 2>&1 &
XPU=$!

for c in 1 4 8; do
  n=$((c * 8)); [ "$c" = 1 ] && n=8
  docker exec sc-llm bash -c "source /opt/intel/oneapi/setvars.sh --force >/dev/null 2>&1; vllm bench serve \
    --backend vllm --base-url http://127.0.0.1:8000 --model Qwen/Qwen3-8B --served-model-name qwen3-8b \
    --dataset-name random --random-input-len $IN --random-output-len $OUTLEN --ignore-eos \
    --num-prompts $n --max-concurrency $c --num-warmups 2 \
    --percentile-metrics ttft,tpot,itl,e2el --metric-percentiles 50,90,99 \
    --save-result --result-dir /root/.cache/huggingface/bench --result-filename c$c.json" > "$OUT/vllm_c$c.txt" 2>&1
  cp "$HFB/c$c.json" "$OUT/" 2>/dev/null
  echo "vllm bench c=$c done"
done

"$ROOT/node/bin/node" "$ROOT/server/bench_app.mjs" > "$OUT/app.json" 2> "$OUT/app.err"
echo "app bench done"

kill $XPU 2>/dev/null
echo "results: $OUT"; ls "$OUT"
