#!/usr/bin/env bash
# The scripts that produced these runs on the B70, 20 Nov 2026 (AWQ INT4 + FP8 KV, vLLM 0.26 XPU, priority scheduling).
# Each code version was deployed, tested with
#   TESTS="replyfix browser roundtable intent e2e booking taken" server/run_agent_tests.sh
# and only if all 7 passed was the production gateway restarted on it and loaded. Results are collected with
#   node bench/collect_fix3.mjs <label>=bench/usersim-fix<k>/load-<N>
#
#   bench/usersim-fix4  first version (number check, citation fixer, shorter intent answer, booking actions, players
#                       take an offered time). load-1250-rtbug: the round table dropped one turn in every meeting
#                       ("stretch" counted as a drill word), so it was fixed and 1,250 rerun (load-1250), then 1,400.
#   bench/usersim-fix5  + clock times, cited percentages and targets in the number check, dropping an unsupported
#                       sentence instead of a rewrite, the intent answer stops at "chat", 6 booking slots
#   bench/usersim-fix6  + the round table's first five turns at the same time, one retry on a dropped connection
#                       (1,250 only; the 1,400 run was stopped for the next change)
#   bench/usersim-fix7  + the round table in its own lane (vLLM priority 1, behind web chat and Telegram replies).
#                       1,250, 1,400, then 1,250 again (load-1250b) to see the run-to-run spread.
#   bench/usersim-fix8  + coach replies in 2 or 3 short sentences, memory extraction at background priority. After
#                       13:00 UTC usersim's clock made the gateway's "today" a Saturday: 1,400 and 1,250b found the
#                       court finder offering next Saturday, which the site does not show (not valid; fixed next).
#   bench/usersim-fix9  + a weekday named in a game request is its nearest date, the court finder offers only the
#                       site's 7 days: the final code (server/fix10_run.sh, same as fix8_run.sh below with fix9 names).

# ---- server/usersim_sweep_fix4.sh (fix5, fix6 and fix7 are the same with OUT=bench/usersim-fix<k>)
cd ~/shuttlecoach
echo "$(date -Is) restart the production gateway"
OLD=$(pgrep -u $USER -f "[s]rc/server.js" | tr '\n' ' '); echo "old gateway pid: $OLD"
pkill -u $USER -f "[s]rc/server.js"; sleep 3
server/b70.sh start
sleep 8; echo "new gateway pid: $(pgrep -u $USER -f '[s]rc/server.js' | tr '\n' ' ')"
curl -s -m 5 127.0.0.1:8787/api/status | head -c 300; echo
curl -s -m 90 -X POST -H "Content-Type: application/json" --data @/tmp/hc.json 127.0.0.1:8787/api/chat | head -c 300; echo
OUT=bench/usersim-fix4; mkdir -p $OUT
for N in ${LEVELS:-1250 1400}; do
  xpu-smi dump --device 0 --metrics POWER,CLOCK,MEMORY --interval 1 > $OUT/load-$N.power.csv 2>&1 &
  XP=$!
  echo "$(date -Is) start $N"
  node/bin/node server/usersim.mjs "{\"mode\":\"load\",\"users\":$N,\"seconds\":600,\"ramp\":120,\"out\":\"$OUT/load-$N\"}" > $OUT/load-$N.log 2>&1
  kill $XP 2>/dev/null
  tail -2 $OUT/load-$N.log
  sleep 30
done
echo FIX4 SWEEP DONE

# ---- server/fix8_run.sh: the final round (tests, then the sweep above into bench/usersim-fix7, then 1,250 again)
cd ~/shuttlecoach
TESTS="replyfix browser roundtable intent e2e booking taken" server/run_agent_tests.sh > bench/tests-fix8.log 2>&1
if [ "$(grep -c '^exit 0' bench/tests-fix8.log)" != "7" ]; then echo "TESTS FAILED, no sweep" >> bench/tests-fix8.log; exit 1; fi
sed 's#OUT=bench/usersim-fix4#OUT=bench/usersim-fix7#; s#FIX4 SWEEP DONE#FIX7 SWEEP DONE#' server/usersim_sweep_fix4.sh > server/usersim_sweep_fix7.sh
LEVELS="1250 1400" bash server/usersim_sweep_fix7.sh > bench/usersim-fix7-sweep.log 2>&1
OUT=bench/usersim-fix7
xpu-smi dump --device 0 --metrics POWER,CLOCK,MEMORY --interval 1 > $OUT/load-1250b.power.csv 2>&1 &
XP=$!
echo "$(date -Is) start 1250 (repeat)" >> bench/usersim-fix7-sweep.log
node/bin/node server/usersim.mjs '{"mode":"load","users":1250,"seconds":600,"ramp":120,"out":"bench/usersim-fix7/load-1250b"}' > $OUT/load-1250b.log 2>&1
kill $XP 2>/dev/null
echo "FIX7 ALL DONE" >> bench/usersim-fix7-sweep.log
