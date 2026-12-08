#!/usr/bin/env bash
# usersim load sweep on Qwen3-8B AWQ + FP8 KV, same settings as the bf16 runs (120 s ramp, 600 s window).
# Runs 680, 900, 1150, then keeps adding users until interactive p95 or web chat p95 goes over 10 s.
# GPU 0 power, clock and memory are sampled every second by xpu-smi during each run.
cd ~/shuttlecoach
OUT=bench/usersim-awq
for N in ${POINTS:-680 900 1150 1400 1700 2000 2400 2800}; do
  xpu-smi dump --device 0 --metrics POWER,CLOCK,MEMORY --interval 1 > $OUT/load-$N.power.csv 2>&1 &
  XP=$!
  echo "$(date -Is) start $N"
  node/bin/node server/usersim.mjs "{\"mode\":\"load\",\"users\":$N,\"seconds\":600,\"ramp\":120,\"out\":\"$OUT/load-$N\"}" > $OUT/load-$N.log 2>&1
  kill $XP 2>/dev/null
  tail -2 $OUT/load-$N.log
  if [ "$N" -ge 1150 ] && node/bin/node -e 'const j=require(process.argv[1]);const w=j.by_action.web_chat?.reply_p95_s||0;process.exit(j.interactive.p95_s>10||w>10?0:1)' "$PWD/$OUT/load-$N/summary.json"; then
    echo "over 10 s at $N, stopping"; break
  fi
  sleep 30
done
echo SWEEP DONE
