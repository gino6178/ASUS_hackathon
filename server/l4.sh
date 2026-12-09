#!/usr/bin/env bash
# ShuttleCoach on one NVIDIA L4 (24 GB), e.g. a Google Cloud g2-standard-8 VM (see server/gcp_l4.sh).
# The same stack as server/b70.sh, on CUDA: vLLM (Qwen3-8B AWQ + FP8 KV cache, the embedding model and the reranker
# for document retrieval, all on the one GPU), the agent gateway (:8787), the web app (:5190), and Caddy in front
# with HTTPS on 443.
#   server/l4.sh setup    one time: Node.js, Chrome, npm installs, web build (gateway on the same origin at /gw)
#   server/l4.sh start    models, gateway, web app, Caddy
#   server/l4.sh stop [all] | status | logs
# Users open https://<external IP with dashes>.sslip.io/ (Let's Encrypt certificate, issued by Caddy).
# Password-protect the site: DEMO_USER=judge DEMO_PASS=... server/l4.sh start (only the hash is stored).
# Secrets (TELEGRAM_BOT_TOKEN) go in agent/.env. One bot token can be polled by one machine only.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NODE_VER="${NODE_VER:-v22.20.0}"
IMAGE="${VLLM_IMAGE:-vllm/vllm-openai:v0.26.0}"
CADDY_IMAGE="${CADDY_IMAGE:-caddy:2.8.4}"
LLM_HF="${LLM_HF:-Qwen/Qwen3-8B-AWQ}"; LLM_NAME="${LLM_NAME:-qwen3-8b}"
LLM_DTYPE="${LLM_DTYPE:-float16}"; LLM_KV="${LLM_KV:-fp8}"
EMB_HF="${EMB_HF:-Qwen/Qwen3-Embedding-0.6B}"; EMB_NAME="${EMB_NAME:-qwen3-embedding}"
RR_HF="${RR_HF:-Qwen/Qwen3-Reranker-0.6B}"; RR_NAME="${RR_NAME:-qwen3-reranker}"
# The models share the L4 (fractions of its memory): the embedding model and the reranker start first, small, with
# short contexts (document chunks are at most about 420 tokens); the LLM takes 0.55. About 0.22 stays free for a
# small distilled model with LoRA adapters (server/distill) and the perception worker (server/perception.sh, peak 3.6 GB,
# started last so the vLLM servers have reserved theirs first); the rest is CUDA overhead per process.
EMB_MEM="${EMB_MEM:-0.08}"; RR_MEM="${RR_MEM:-0.08}"; LLM_MEM="${LLM_MEM:-0.55}"
# The distilled 1.7B (server/distill/README.md) with one LoRA adapter per promoted role, FP8 weights and a fixed
# 768 MiB KV cache (about 3.7 GB in all). Its roles' calls go to it (agent/src/llm.js, SMALL_ROLES); the others stay
# on the 8B. With it and the perception worker on the card, the 8B drops to 0.42 (SMALL=off for the old split).
SMALL="${SMALL:-on}"; ADAPTERS="$ROOT/server/distill/out/adapters"
SMALL_HF="${SMALL_HF:-Qwen/Qwen3-1.7B}"; SMALL_ROLES="${SMALL_ROLES:-technique,fitness,life}"
small_on() { [ "$SMALL" != off ] || return 1; for r in ${SMALL_ROLES//,/ }; do [ -f "$ADAPTERS/$r/adapter_config.json" ] || return 1; done; }
small_on && LLM_MEM="${LLM_MEM_WITH_SMALL:-0.42}"
# at 0.08, CUDA graphs and the default batch (8192 tokens) leave too little KV cache for one 2048-token request
# (0.19 GiB of the 0.22 needed); eager mode with smaller batches leaves 0.54 GiB
SMALL_ARGS="${SMALL_ARGS:---max-model-len 2048 --max-num-batched-tokens 2048 --max-num-seqs 32 --enforce-eager}"
NODE="$ROOT/node/bin/node"; export PATH="$ROOT/node/bin:$PATH"
# until a new login picks up the docker group, go through sudo
docker() { if [ -w /var/run/docker.sock ]; then command docker "$@"; else sudo docker "$@"; fi; }

vllm() { # name port model served-name gpu-mem extra-args...
  local name=$1 port=$2 model=$3 served=$4 mem=$5; shift 5
  if docker ps --format '{{.Names}}' | grep -qx "$name"; then echo "$name already running"; return; fi
  docker rm -f "$name" >/dev/null 2>&1
  docker run -d --name "$name" --restart unless-stopped --gpus all --net=host --ipc=host \
    -v "$HOME/.cache/huggingface:/root/.cache/huggingface" ${VLLM_VOL:+-v "$VLLM_VOL:$VLLM_VOL:ro"} "$IMAGE" \
    --model "$model" --served-model-name "$served" --host 127.0.0.1 --port "$port" --gpu-memory-utilization "$mem" "$@" >/dev/null
  echo "$name starting on :$port ($model), logs: docker logs -f $name"
}

ready() { # port: wait until the model answers (first start downloads the weights)
  printf 'waiting for :%s ' "$1"
  for _ in $(seq 1 180); do curl -sf -m 3 "127.0.0.1:$1/v1/models" >/dev/null && { echo ok; return 0; }; printf .; sleep 5; done
  echo "timed out, see docker logs"; return 1
}

site() { # <ip-with-dashes>.sslip.io from the VM's external IP, or SITE=... for your own domain
  [ -n "${SITE:-}" ] && { echo "$SITE"; return; }
  local ip; ip=$(curl -s -m 3 -H Metadata-Flavor:Google \
    http://metadata.google.internal/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip)
  [ -n "$ip" ] || ip=$(curl -s -m 5 https://api.ipify.org)
  echo "${ip//./-}.sslip.io"
}

setup() {
  if ! type -P docker >/dev/null; then curl -fsSL https://get.docker.com | sudo sh; fi
  if ! type -P nvidia-ctk >/dev/null || ! sudo grep -q nvidia /etc/docker/daemon.json 2>/dev/null; then # lets containers use the GPU (docker run --gpus)
    curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey | sudo gpg --dearmor --yes -o /usr/share/keyrings/nvidia-container-toolkit-keyring.gpg
    curl -fsSL https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list \
      | sed 's#deb https://#deb [signed-by=/usr/share/keyrings/nvidia-container-toolkit-keyring.gpg] https://#g' \
      | sudo tee /etc/apt/sources.list.d/nvidia-container-toolkit.list >/dev/null
    sudo apt-get update -q && sudo apt-get install -y -q nvidia-container-toolkit
    sudo nvidia-ctk runtime configure --runtime=docker && sudo systemctl restart docker
  fi
  sudo usermod -aG docker "$USER"
  if [ ! -x "$NODE" ]; then
    curl -fsSL "https://nodejs.org/dist/$NODE_VER/node-$NODE_VER-linux-x64.tar.xz" | tar -xJ -C "$ROOT" && mv "$ROOT/node-$NODE_VER-linux-x64" "$ROOT/node"
  fi
  echo "node $("$NODE" --version)"
  if [ ! -x /usr/bin/google-chrome ]; then # the booking agent drives a headless Chrome (puppeteer-core)
    sudo apt-get update -q && curl -fsSLo /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb && sudo apt-get install -y /tmp/chrome.deb && rm -f /tmp/chrome.deb
  fi
  (cd "$ROOT/agent" && npm install --no-audit --no-fund)
  [ -f "$ROOT/agent/.env" ] || printf 'TELEGRAM_BOT_TOKEN=\n' > "$ROOT/agent/.env"
  (cd "$ROOT/web" && npm install --no-audit --no-fund --onnxruntime-node-install-cuda=skip && VITE_AGENT_URL=/gw npx vite build --base /)
  docker pull -q "$IMAGE" && docker pull -q "$CADDY_IMAGE"
  # the video analysis worker for uploads (about 5 GB; model weights are fetched during the build)
  bash "$ROOT/server/perception.sh" build
}

caddy() {
  local s auth=""; s=$(site)
  if [ -n "${DEMO_USER:-}" ] && [ -n "${DEMO_PASS:-}" ]; then
    auth="  basic_auth {
    $DEMO_USER $(docker run --rm "$CADDY_IMAGE" caddy hash-password --plaintext "$DEMO_PASS")
  }"
  fi
  mkdir -p "$ROOT/server/caddy"
  cat > "$ROOT/server/caddy/Caddyfile" <<EOF
$s {
$auth
  # zstd for the browsers that take it, gzip for the rest (Caddy only compresses text-like types, never the films)
  encode zstd gzip
  # HTTPS only from now on, no content-type guessing, and only the origin in the Referer sent to other sites.
  # No Content-Security-Policy yet: the app has not been checked against one.
  header {
    Strict-Transport-Security "max-age=31536000"
    X-Content-Type-Options "nosniff"
    Referrer-Policy "strict-origin-when-cross-origin"
  }
  handle_path /gw/* {
    reverse_proxy 127.0.0.1:8787 {
      flush_interval -1
    }
  }
  handle_path /live/* {
    reverse_proxy 127.0.0.1:8790
  }
  handle {
    reverse_proxy 127.0.0.1:5190
  }
}
EOF
  docker rm -f sc-caddy >/dev/null 2>&1
  docker run -d --name sc-caddy --restart unless-stopped --net=host -v "$ROOT/server/caddy:/etc/caddy" \
    -v sc-caddy-data:/data "$CADDY_IMAGE" >/dev/null
  echo "open: https://$s/"
}

start() {
  mkdir -p "$HOME/.cache/huggingface"
  # keeps the driver initialised between container starts
  pgrep -x nvidia-persistenced >/dev/null || sudo systemctl start nvidia-persistenced 2>/dev/null || sudo nvidia-persistenced
  # shellcheck disable=SC2086
  vllm sc-embed 8001 "$EMB_HF" "$EMB_NAME" "$EMB_MEM" --runner pooling --convert embed $SMALL_ARGS
  ready 8001 || return 1
  # Qwen3-Reranker is a causal LM judged on its "yes"/"no" token; vLLM turns it into a classifier (/v1/rerank)
  # shellcheck disable=SC2086
  vllm sc-rerank 8002 "$RR_HF" "$RR_NAME" "$RR_MEM" --runner pooling $SMALL_ARGS \
    --hf-overrides '{"architectures": ["Qwen3ForSequenceClassification"], "classifier_from_token": ["no", "yes"], "is_original_qwen3_reranker": true}'
  ready 8002 || return 1
  # the document index for retrieval: embeds only the chunks that changed since the last build
  (cd "$ROOT/agent" && EMBED_URL=http://127.0.0.1:8001/v1 EMBED_MODEL="$EMB_NAME" "$NODE" scripts/build_rag.mjs | tail -3)
  vllm sc-llm 8000 "$LLM_HF" "$LLM_NAME" "$LLM_MEM" --dtype "$LLM_DTYPE" --kv-cache-dtype "$LLM_KV" --max-model-len 16384 \
    --default-chat-template-kwargs '{"enable_thinking": false}' --scheduling-policy priority
  ready 8000 || return 1
  if small_on; then
    local mods=(); for r in ${SMALL_ROLES//,/ }; do mods+=("$r=$ADAPTERS/$r"); done
    VLLM_VOL="$ADAPTERS" vllm sc-small 8003 "$SMALL_HF" qwen3-1.7b 0.20 --default-chat-template-kwargs '{"enable_thinking": false}' \
      --scheduling-policy priority --enable-lora --lora-modules "${mods[@]}" --max-lora-rank 16 --max-loras 4 --max-cpu-loras 4 \
      --quantization fp8 --kv-cache-dtype fp8 --kv-cache-memory 805306368 --max-model-len 4096 --max-num-batched-tokens 4096 \
      --max-num-seqs 16 --compilation-config '{"cudagraph_capture_sizes":[1,2,4,8,16]}'
    ready 8003 || return 1
    SMALL_ENV="SMALL_LLM_URL=http://127.0.0.1:8003/v1 SMALL_ROLES=$SMALL_ROLES"
  else SMALL_ENV=""; fi
  # video uploads: one analysis at a time, through the spool the gateway watches (PERCEPTION=off to leave it out)
  if [ "${PERCEPTION:-on}" != off ] && docker image inspect shuttlecoach-perception >/dev/null 2>&1; then
    bash "$ROOT/server/perception.sh" start
  fi
  # the safety guards on the CPU (server/guard.sh: Llama Guard 3 1B in its own Ollama on :11436; GUARD=off leaves them
  # out). Voice input (server/voice.sh) is on when its venv is set up, unless VOICE=off; BOOKING_DECIDER=on is passed
  # only when set here (.env may set it too)
  [ "${GUARD:-on}" != off ] && bash "$ROOT/server/guard.sh" start
  [ -x "${CPU_DIR:-$HOME/sc-cpu}/asr/bin/python" ] && VOICE="${VOICE:-on}"
  CPU_ENV="${GUARD:+GUARD=$GUARD} ${VOICE:+VOICE=$VOICE} ${BOOKING_DECIDER:+BOOKING_DECIDER=$BOOKING_DECIDER}"
  if ! pgrep -u "$USER" -f "[s]rc/server.js" >/dev/null; then
    (cd "$ROOT/agent" && LLM_URL=http://127.0.0.1:8000/v1 LLM_MODEL="$LLM_NAME" LLM_DEVICE="NVIDIA L4 (vLLM)" \
      LLM_PRIORITY=1 BG_CONCURRENCY="${BG_CONCURRENCY:-8}" \
      EMBED_URL=http://127.0.0.1:8001/v1 EMBED_MODEL="$EMB_NAME" RERANK_URL=http://127.0.0.1:8002/v1 RERANK_MODEL="$RR_NAME" \
      CHROME_PATH=/usr/bin/google-chrome env $SMALL_ENV $CPU_ENV \
      setsid nohup "$NODE" --env-file-if-exists=.env src/server.js > gateway.log 2>&1 < /dev/null &)
    echo "gateway starting on :8787, log: $ROOT/agent/gateway.log"
  else echo "gateway already running"; fi
  if ! pgrep -u "$USER" -f "[s]erver/static.mjs" >/dev/null; then
    (cd "$ROOT" && setsid nohup "$NODE" server/static.mjs web/dist 5190 > web.log 2>&1 < /dev/null &)
    echo "web app on :5190, log: $ROOT/web.log"
  else echo "web app already running"; fi
  caddy
}

stop() {
  pkill -u "$USER" -f "[s]rc/server.js"; pkill -u "$USER" -f "[s]erver/static.mjs"
  [ "${1:-}" = "all" ] && docker rm -f sc-llm sc-embed sc-rerank sc-small sc-perception sc-caddy && bash "$ROOT/server/guard.sh" stop
  echo "stopped (models, the CPU guards and Caddy keep running unless: $0 stop all)"
}

status() {
  nvidia-smi --query-gpu=name,memory.used,memory.total,utilization.gpu,power.draw --format=csv,noheader
  docker ps --filter name=sc- --format '{{.Names}}  {{.Status}}'
  for p in 8000 8001 8002 8003; do printf ':%s ' $p; curl -s -m 3 "127.0.0.1:$p/v1/models" | grep -o '"id":"[^"]*"' | head -1 || echo down; done
  printf ':8787 '; curl -s -m 3 127.0.0.1:8787/api/status | head -c 300; echo
  bash "$ROOT/server/guard.sh" status; printf 'voice: '; curl -s -m 3 127.0.0.1:8787/api/voice | head -c 120; echo
  printf ':5190 '; curl -s -o /dev/null -m 3 -w '%{http_code}\n' 127.0.0.1:5190/
  printf 'https://%s/ ' "$(site)"; curl -s -o /dev/null -m 10 -w '%{http_code}\n' "https://$(site)/"
}

case "${1:-start}" in
  setup) setup ;; start) start ;; stop) stop "${2:-}" ;; status) status ;;
  logs) tail -n 40 "$ROOT/agent/gateway.log"; docker logs --tail 20 sc-llm; docker logs --tail 20 sc-embed; docker logs --tail 20 sc-rerank; docker logs --tail 20 sc-small; docker logs --tail 20 sc-perception; docker logs --tail 20 sc-caddy ;;
  *) echo "usage: $0 setup|start|stop [all]|status|logs"; exit 1 ;;
esac
