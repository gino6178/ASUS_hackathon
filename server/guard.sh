#!/usr/bin/env bash
# The safety guards on the CPU (agent/src/safety/guard.js), so they take no memory from the L4:
#   Llama Guard 3 1B in its own Ollama on 127.0.0.1:11436 (CUDA hidden: CPU only)
#   Prompt Guard 2 86M: a Python worker the gateway starts itself (agent/src/safety/guard_worker.py), from the
#   venv in $CPU_DIR/guard; its weights are gated on Hugging Face (see docs/safety.md)
#   server/guard.sh setup                 one time: Ollama (no system service), the Prompt Guard venv, pull llama-guard3:1b
#   server/guard.sh start | stop | status
#   HF_TOKEN=<your read token> server/guard.sh prompt-guard   download Prompt Guard 2 once you have accepted its licence
# Ported from Serve's ops/guard.sh (github.com/gino6178/serve-meta-hackathon, MIT, the same author).
set -u
CPU_DIR="${CPU_DIR:-$HOME/sc-cpu}"
OLLAMA_BIN="${OLLAMA_BIN:-$CPU_DIR/ollama/bin/ollama}"
export OLLAMA_MODELS="${GUARD_OLLAMA_MODELS:-$CPU_DIR/ollama-models}"
PORT="${GUARD_PORT:-11436}"; MODEL="${GUARD_MODEL:-llama-guard3:1b}"
PG_REV="${PROMPT_GUARD_REVISION:-a8ded8e697ce7c355e395a0df51f94adb4a2fd27}"
LOG="$CPU_DIR/guard-ollama.log"

running() { pgrep -u "$USER" -f "[o]llama serve" >/dev/null && curl -s -m 2 "127.0.0.1:$PORT/api/version" >/dev/null; }

setup() {
  mkdir -p "$CPU_DIR" "$OLLAMA_MODELS"
  if [ ! -x "$CPU_DIR/uv" ]; then curl -fsSL https://github.com/astral-sh/uv/releases/download/0.8.22/uv-x86_64-unknown-linux-gnu.tar.gz | tar -xz -C "$CPU_DIR" --strip-components=1; fi
  if [ ! -x "$OLLAMA_BIN" ]; then
    local v; v=$(curl -fsSLI -o /dev/null -w '%{url_effective}' https://github.com/ollama/ollama/releases/latest | sed 's#.*/tag/##')
    mkdir -p "$CPU_DIR/ollama"
    curl -fsSL "https://github.com/ollama/ollama/releases/download/$v/ollama-linux-amd64.tar.zst" | tar --zstd -x -C "$CPU_DIR/ollama"
  fi
  [ -x "$CPU_DIR/guard/bin/python" ] || "$CPU_DIR/uv" venv -q -p 3.10 "$CPU_DIR/guard"
  VIRTUAL_ENV="$CPU_DIR/guard" "$CPU_DIR/uv" pip install -q --index-url https://download.pytorch.org/whl/cpu torch==2.8.0
  VIRTUAL_ENV="$CPU_DIR/guard" "$CPU_DIR/uv" pip install -q transformers==4.56.2 sentencepiece numpy huggingface_hub
  start && OLLAMA_HOST="127.0.0.1:$PORT" "$OLLAMA_BIN" pull "$MODEL"
}

start() {
  if running; then echo "guard: Llama Guard already on :$PORT"; return 0; fi
  [ -x "$OLLAMA_BIN" ] || { echo "guard: no Ollama at $OLLAMA_BIN (server/guard.sh setup)"; return 1; }
  # CPU only: CUDA and Vulkan hidden. Two checks at once; the model stays loaded (it is about 1.6 GB of RAM)
  CUDA_VISIBLE_DEVICES="" GGML_VK_VISIBLE_DEVICES=-1 OLLAMA_VULKAN=0 OLLAMA_HOST="127.0.0.1:$PORT" OLLAMA_NUM_PARALLEL="${GUARD_PARALLEL:-2}" \
    OLLAMA_MAX_LOADED_MODELS=1 OLLAMA_KEEP_ALIVE=24h setsid nohup "$OLLAMA_BIN" serve > "$LOG" 2>&1 < /dev/null &
  for _ in $(seq 1 30); do running && break; sleep 1; done
  running || { echo "guard: Ollama did not start, see $LOG"; return 1; }
  # load the model now, so the first player's message does not wait for it
  curl -s -m 120 "127.0.0.1:$PORT/api/generate" -d "{\"model\":\"$MODEL\",\"prompt\":\"hi\",\"keep_alive\":\"24h\",\"options\":{\"num_predict\":1}}" >/dev/null
  echo "guard: Llama Guard 3 1B on :$PORT (CPU), log: $LOG"
}

stop() { pkill -u "$USER" -f "[o]llama serve" && echo "guard: stopped" || echo "guard: not running"; }

status() {
  printf 'llama guard :%s ' "$PORT"; running && curl -s -m 3 "127.0.0.1:$PORT/api/ps" | grep -o '"name":"[^"]*"\|"size_vram":[0-9]*' | tr '\n' ' '; echo
  printf 'prompt guard: '; ls "$HOME/.cache/huggingface/hub" 2>/dev/null | grep -q "Llama-Prompt-Guard-2-86M" && echo "weights in the cache" || echo "weights not downloaded (gated: see docs/safety.md)"
}

# Prompt Guard 2 is gated: accept Meta's licence on https://huggingface.co/meta-llama/Llama-Prompt-Guard-2-86M,
# then run this once with your own read token in HF_TOKEN (it is not stored)
prompt_guard() {
  [ -n "${HF_TOKEN:-}" ] || { echo "set HF_TOKEN to a Hugging Face read token from an account that accepted the licence"; return 1; }
  "$CPU_DIR/guard/bin/python" -c "from huggingface_hub import snapshot_download; print(snapshot_download('meta-llama/Llama-Prompt-Guard-2-86M', revision='$PG_REV'))"
}

case "${1:-status}" in
  setup) setup ;; start) start ;; stop) stop ;; status) status ;; prompt-guard) prompt_guard ;;
  *) echo "usage: $0 setup|start|stop|status|prompt-guard"; exit 1 ;;
esac
