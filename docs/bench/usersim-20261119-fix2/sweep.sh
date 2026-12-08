#!/usr/bin/env bash
# The two scripts that produced these runs on the B70 (server/usersim_sweep_fix3.sh, then server/usersim_sweep_fix3b.sh).
# Tests were run before, separately: TESTS='browser taken roundtable intent e2e booking' server/run_agent_tests.sh
# Then: node bench/collect_fix2.mjs after-<N>=bench/usersim-fix3/load-<N> (and prev-1400=bench/usersim-fix2/load-1400)

# ---- usersim_sweep_fix3.sh: restart the production gateway on the new code, then 1,250 and 1,400 users
cd ~/shuttlecoach
echo "$(date -Is) restart the production gateway"
OLD=$(pgrep -u $USER -f "[s]rc/server.js" | tr '\n' ' '); echo "old gateway pid: $OLD"
pkill -u $USER -f "[s]rc/server.js"; sleep 3
server/b70.sh start
sleep 8; echo "new gateway pid: $(pgrep -u $USER -f '[s]rc/server.js' | tr '\n' ' ')"
curl -s -m 5 127.0.0.1:8787/api/status | head -c 300; echo
curl -s -m 90 -X POST -H "Content-Type: application/json" --data @/tmp/hc.json 127.0.0.1:8787/api/chat | head -c 300; echo
OUT=bench/usersim-fix3; mkdir -p $OUT
for N in ${LEVELS:-1250 1400}; do
  xpu-smi dump --device 0 --metrics POWER,CLOCK,MEMORY --interval 1 > $OUT/load-$N.power.csv 2>&1 &
  XP=$!
  echo "$(date -Is) start $N"
  node/bin/node server/usersim.mjs "{\"mode\":\"load\",\"users\":$N,\"seconds\":600,\"ramp\":120,\"out\":\"$OUT/load-$N\"}" > $OUT/load-$N.log 2>&1
  kill $XP 2>/dev/null
  tail -2 $OUT/load-$N.log
  sleep 30
done
echo FIX3 SWEEP DONE

# ---- usersim_sweep_fix3b.sh: 1,250 missed the 10 s target, so two more points (gateway not restarted)
until grep -q "FIX3 SWEEP DONE" bench/usersim-fix3-sweep.log; do sleep 20; done
sleep 30
for N in 1100 1000; do
  xpu-smi dump --device 0 --metrics POWER,CLOCK,MEMORY --interval 1 > $OUT/load-$N.power.csv 2>&1 &
  XP=$!
  echo "$(date -Is) start $N"
  node/bin/node server/usersim.mjs "{\"mode\":\"load\",\"users\":$N,\"seconds\":600,\"ramp\":120,\"out\":\"$OUT/load-$N\"}" > $OUT/load-$N.log 2>&1
  kill $XP 2>/dev/null
  tail -2 $OUT/load-$N.log
  sleep 30
done
echo FIX3B SWEEP DONE
