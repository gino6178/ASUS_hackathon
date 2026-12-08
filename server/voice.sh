#!/usr/bin/env bash
# Voice input on the CPU (agent/src/media/asr.js): Meta's Omnilingual ASR CTC 1B in a Python worker the gateway starts
# itself when the first clip comes in (and stops after ASR_IDLE_MIN minutes without one). Off unless the gateway runs
# with VOICE=on (server/l4.sh passes VOICE through).
#   server/voice.sh setup        one time: ffmpeg, the venv in $CPU_DIR/asr (CPU-only PyTorch 2.8 and fairseq2's CPU
#                                build, which omnilingual-asr needs), OpenCC for Traditional Chinese, and the weights
#                                (about 3.6 GB, from Meta's public download server, into ~/.cache/fairseq2)
#   server/voice.sh status       the venv, the weights, and whether the gateway has voice on
#   server/voice.sh test <file>  transcribe one recording with the gateway's code
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CPU_DIR="${CPU_DIR:-$HOME/sc-cpu}"; PY="$CPU_DIR/asr/bin/python"

setup() {
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -q ffmpeg libsndfile1 build-essential python3.10-dev >/dev/null
  mkdir -p "$CPU_DIR"
  if [ ! -x "$CPU_DIR/uv" ]; then curl -fsSL https://github.com/astral-sh/uv/releases/download/0.8.22/uv-x86_64-unknown-linux-gnu.tar.gz | tar -xz -C "$CPU_DIR" --strip-components=1; fi
  [ -x "$PY" ] || "$CPU_DIR/uv" venv -q -p 3.10 "$CPU_DIR/asr"
  export VIRTUAL_ENV="$CPU_DIR/asr"
  "$CPU_DIR/uv" pip install -q omnilingual-asr==0.2.0 opencc-python-reimplemented
  # fairseq2 needs the CPU-only build of PyTorch 2.8.0 and its own CPU build: the default ones are CUDA builds
  "$CPU_DIR/uv" pip install -q --reinstall-package torch --reinstall-package torchaudio --index-strategy unsafe-best-match \
    --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple "torch==2.8.0+cpu" "torchaudio==2.8.0+cpu"
  "$CPU_DIR/uv" pip install -q --index-strategy unsafe-best-match --reinstall-package fairseq2n fairseq2n==0.6 --extra-index-url https://fair.pkg.atmeta.com/fairseq2/whl/pt2.8.0/cpu
  "$CPU_DIR/uv" pip uninstall -q $("$CPU_DIR/uv" pip list 2>/dev/null | awk '/^nvidia-|^triton/{print $1}') 2>/dev/null
  CUDA_VISIBLE_DEVICES="" "$PY" -c "import torch; from omnilingual_asr.models.inference.pipeline import ASRInferencePipeline as P; P(model_card='omniASR_CTC_1B', device='cpu', dtype=torch.float32); print('weights ready')"
}

status() {
  printf 'venv: '; [ -x "$PY" ] && "$PY" -c "import torch, omnilingual_asr; print('ok, torch', torch.__version__)" 2>/dev/null || echo "missing (server/voice.sh setup)"
  printf 'weights: '; du -sh "$HOME/.cache/fairseq2" 2>/dev/null | cut -f1 || echo "not downloaded"
  printf 'ffmpeg: '; type -P ffmpeg || echo missing
  printf 'gateway: '; curl -s -m 3 127.0.0.1:8787/api/voice | head -c 300; echo
}

case "${1:-status}" in
  setup) setup ;; status) status ;;
  test) [ -f "${2:-}" ] || { echo "usage: $0 test <audio file>"; exit 1; }
    cd "$ROOT/agent" && VOICE=on "$ROOT/node/bin/node" -e "import('./src/media/asr.js').then(async (a) => { console.log(await a.transcribe(require('fs').readFileSync(process.argv[1]), { lang: process.argv[2] || null })); process.exit(0); })" "$2" "${3:-}" ;;
  *) echo "usage: $0 setup|status|test <file> [zh-TW|en]"; exit 1 ;;
esac
