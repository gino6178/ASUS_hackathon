#!/usr/bin/env bash
# Inference optimization study on the B70: serve Qwen3-8B on GPU 0 in one variant at a time and measure each the same way.
#   variants  bf16 baseline, prefix caching off, FP8 / INT4 weights, FP8 KV cache, speculative decoding (n-gram, EAGLE3),
#             graph mode (no --enforce-eager), and Intel's llm-scaler-vllm image (bf16, FP8, INT4)
#   per variant  startup time and KV cache size from the vLLM log
#                vllm bench serve, random 1,024 in / 256 out, 1, 8 and 32 users (model throughput)
#                GSM8K 200 problems, greedy (does the variant change answers?) and one user on real text (tok/s)
#                gateway web chat at 1 question/s, 150 s (coach replies passing the number check first time)
#                Telegram end to end at 3, 4 and 6 questions/s, 240 s each (the capacity measure of capacity_b70.md)
#   GPU power is logged throughout (xpu_gpu0.csv) with phase times in phases.csv.
# Stops the production LLM (sc-llm) while it runs and restarts it at the end with server/b70.sh start.
#   bash server/opt_bench_b70.sh                 all variants (about 7 h)
#   ONLY=base,fp8 bash server/opt_bench_b70.sh   some of them
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$ROOT/node/bin/node"
OUT="$ROOT/bench/opt-$(date +%Y%m%d-%H%M)"; mkdir -p "$OUT"
UP="${VLLM_IMAGE:-vllm/vllm-openai-xpu:v0.26.0}"; SCALER="${SCALER_IMAGE:-intel/llm-scaler-vllm:1.5}"
ONLY="${ONLY:-}"
HFB="$HOME/.cache/huggingface/bench"; mkdir -p "$HFB"
log() { echo "$(date +%T) $*" | tee -a "$OUT/run.log"; }
phase() { echo "$(date +%s),$1,$2" >> "$OUT/phases.csv"; }

{ date -Is; df -h "$HOME" /var/lib/docker 2>/dev/null; docker images --format '{{.Repository}}:{{.Tag}} {{.Size}}'; } > "$OUT/env.txt"
xpu-smi dump --device 0 --metrics POWER,CLOCK,MEMORY --interval 2 > "$OUT/xpu_gpu0.csv" 2>&1 &
XPU=$!
docker pull "$SCALER" > "$OUT/pull.log" 2>&1 &
PULL=$!

serve() { # image model eager(1|0) priority(1|0) extra vLLM args...
  local image=$1 model=$2 eager=$3 prio=$4; shift 4
  docker rm -f opt-llm sc-llm >/dev/null 2>&1
  local a=(--model "$model" --served-model-name qwen3-8b --host 127.0.0.1 --port 8000 --block-size 64 --max-model-len 16384
    --gpu-memory-utilization 0.85 --default-chat-template-kwargs '{"enable_thinking": false}')
  [ "$eager" = 1 ] && a+=(--enforce-eager)
  [ "$prio" = 1 ] && a+=(--scheduling-policy priority)
  a+=("$@")
  local args; args=$(printf ' %q' "${a[@]}")
  docker run -d --name opt-llm --net=host --ipc=host --shm-size=16g --privileged \
    --device /dev/dri:/dev/dri -v /dev/dri/by-path:/dev/dri/by-path \
    -e ZE_AFFINITY_MASK=0 -e VLLM_WORKER_MULTIPROC_METHOD=spawn -e VLLM_ALLOW_LONG_MAX_MODEL_LEN=1 \
    -v "$HOME/.cache/huggingface:/root/.cache/huggingface" --entrypoint bash "$image" -c \
    "source /opt/intel/oneapi/setvars.sh --force >/dev/null 2>&1 || source /root/.bashrc 2>/dev/null; exec python -m vllm.entrypoints.openai.api_server$args" >/dev/null
  for i in $(seq 1 360); do # up to 30 min: downloads, compilation
    curl -sf -m 3 127.0.0.1:8000/v1/models >/dev/null && return 0
    [ -n "$(docker ps -q -f name=^opt-llm$)" ] || return 1
    sleep 5
  done
  return 1
}

scale() { # dir name json
  "$NODE" "$ROOT/server/scale_test.mjs" "$3" > "$1/$2.json" 2> "$1/$2.err"; sleep 10
}

variant() { # name image model eager priority extra...
  local name=$1; shift
  if [ -n "$ONLY" ] && ! echo ",$ONLY," | grep -q ",$name,"; then return 0; fi
  local D="$OUT/$name"; mkdir -p "$D"; printf '%s\n' "$@" > "$D/args.txt"
  [ "$1" = "$SCALER" ] && wait $PULL 2>/dev/null
  log "$name start"; phase "$name" start
  local t0; t0=$(date +%s)
  if ! serve "$@"; then
    docker logs --tail 120 opt-llm > "$D/fail.log" 2>&1
    if [ "$4" = 1 ]; then # some features refuse priority scheduling: try once more without it
      log "$name failed to start, retrying without priority scheduling"
      set -- "$1" "$2" "$3" 0 "${@:5}"
      if ! serve "$@"; then docker logs --tail 120 opt-llm > "$D/fail2.log" 2>&1; log "$name FAILED"; echo '{"failed":true}' > "$D/failed.json"; phase "$name" failed; return 1; fi
    else log "$name FAILED"; echo '{"failed":true}' > "$D/failed.json"; phase "$name" failed; return 1; fi
  fi
  local prio=$4
  echo "{\"startup_s\":$(( $(date +%s) - t0 )),\"priority\":$prio}" > "$D/meta.json"
  docker logs opt-llm > "$D/vllm_start.log" 2>&1

  for c in 1 8 32; do
    phase "$name" "bench_c$c"
    docker exec opt-llm bash -c "source /opt/intel/oneapi/setvars.sh --force >/dev/null 2>&1; vllm bench serve \
      --backend vllm --base-url http://127.0.0.1:8000 --model Qwen/Qwen3-8B --served-model-name qwen3-8b \
      --dataset-name random --random-input-len 1024 --random-output-len 256 --ignore-eos \
      --num-prompts $((c * 8)) --max-concurrency $c --num-warmups 2 \
      --percentile-metrics ttft,tpot,itl,e2el --metric-percentiles 50,90,99 \
      --save-result --result-dir /root/.cache/huggingface/bench --result-filename opt_${name}_c$c.json" > "$D/vllm_c$c.txt" 2>&1
    cp "$HFB/opt_${name}_c$c.json" "$D/c$c.json" 2>/dev/null
  done
  log "$name model benchmark done"

  phase "$name" gsm8k
  "$NODE" "$ROOT/server/gsm8k.mjs" 200 > "$D/gsm8k.json" 2> "$D/gsm8k.err"
  log "$name gsm8k: $(head -c 160 "$D/gsm8k.json")"

  phase "$name" quality
  scale "$D" quality "{\"name\":\"$name: web chat 1/s\",\"players\":5000,\"via\":\"web-varied\",\"burst\":false,\"bgConc\":16,\"priority\":$prio,\"flushMs\":500,\"lambda\":1,\"maxSeconds\":150}"
  for L in 3 4 6; do
    phase "$name" "tg$L"
    scale "$D" "tg$L" "{\"name\":\"$name: telegram $L/s\",\"players\":5000,\"via\":\"telegram\",\"burst\":false,\"bgConc\":16,\"priority\":$prio,\"flushMs\":500,\"lambda\":$L,\"maxSeconds\":240}"
    log "$name telegram $L/s done"
  done
  docker logs --tail 60 opt-llm > "$D/vllm_end.log" 2>&1
  phase "$name" end; log "$name done"
}

Q=Qwen/Qwen3-8B
variant base    "$UP" $Q 1 1 --dtype bfloat16
variant noapc   "$UP" $Q 1 1 --dtype bfloat16 --no-enable-prefix-caching
variant fp8     "$UP" $Q 1 1 --dtype bfloat16 --quantization fp8
variant fp8kv   "$UP" $Q 1 1 --dtype bfloat16 --quantization fp8 --kv-cache-dtype fp8
variant awq     "$UP" Qwen/Qwen3-8B-AWQ 1 1 --dtype float16
variant ar4     "$UP" Intel/Qwen3-8B-int4-AutoRound 1 1 --dtype float16
variant awqkv   "$UP" Qwen/Qwen3-8B-AWQ 1 1 --dtype float16 --kv-cache-dtype fp8
variant ngram   "$UP" $Q 1 1 --dtype bfloat16 --speculative-config '{"method":"ngram","num_speculative_tokens":4,"prompt_lookup_max":4,"prompt_lookup_min":2}'
variant eagle3  "$UP" $Q 1 1 --dtype bfloat16 --speculative-config '{"method":"eagle3","model":"RedHatAI/Qwen3-8B-speculator.eagle3","num_speculative_tokens":3}' \
  || variant eagle3b "$UP" $Q 1 1 --dtype bfloat16 --speculative-config '{"method":"eagle3","model":"AngelSlim/Qwen3-8B_eagle3","num_speculative_tokens":3}'
variant graph   "$UP" $Q 0 1 --dtype bfloat16
variant sc-bf16   "$SCALER" $Q 1 1 --dtype bfloat16
variant sc-fp8    "$SCALER" $Q 1 1 --dtype bfloat16 --quantization fp8
variant sc-int4   "$SCALER" $Q 1 1 --dtype float16 --quantization sym_int4
variant sc-int4kv "$SCALER" $Q 1 1 --dtype float16 --quantization sym_int4 --kv-cache-dtype fp8_e4m3

docker rm -f opt-llm >/dev/null 2>&1
bash "$ROOT/server/b70.sh" start >> "$OUT/run.log" 2>&1
kill $XPU 2>/dev/null
log "OPT DONE $OUT"
