#!/usr/bin/env bash
# The ShuttleCoach watchdog: one round every 5 minutes (server/systemd/shuttlecoach-watchdog.timer).
# - The gateway (127.0.0.1:8787/api/agent/home) and the web app (127.0.0.1:5190) must answer 200. When one of them
#   fails in two rounds in a row, it is restarted through server/l4.sh, inside the deploy lock (~/deploy.lock): a
#   failed gateway with "l4.sh stop" + "l4.sh start" (the usual deploy), a failed web app alone by stopping just that
#   process and "l4.sh start", which starts only what is missing. A round that finds the lock taken (a deploy is
#   restarting things on purpose) only notes it and counts nothing.
# - Over DISK_MAX % used on /, one line an hour goes to ~/ops/alerts.log (restarts are noted there too).
# Every round writes one line to ~/ops/watchdog.log. To pause it during long maintenance: touch ~/ops/watchdog.off
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OPS="${OPS_DIR:-$HOME/ops}"; LOCK="${DEPLOY_LOCK:-$HOME/deploy.lock}"; DISK_MAX="${DISK_MAX:-85}"
GW="http://127.0.0.1:8787/api/agent/home"; WEB="http://127.0.0.1:5190/"
# A fixed guest cookie, so the probe reuses one guest thread instead of making a new one every round.
PROBE_COOKIE="sc_guest=sc_watchdog_probe_0001"
mkdir -p "$OPS"
LOG="$OPS/watchdog.log"; ALERTS="$OPS/alerts.log"; FAILS="$OPS/watchdog.fails"
stamp() { date -u '+%F %T'; }
log() { echo "$(stamp) $*" >> "$LOG"; }
alert() { echo "$(stamp) $*" >> "$ALERTS"; log "alert: $*"; }

disk=$(df --output=pcent / | tail -1 | tr -dc 0-9)
if [ "${disk:-0}" -gt "$DISK_MAX" ]; then
  last=$(stat -c %Y "$OPS/.disk_alerted" 2>/dev/null || echo 0)
  if [ $(( $(date +%s) - last )) -ge 3600 ]; then
    alert "disk / is ${disk}% full (over ${DISK_MAX}%): $(df -h --output=used,avail / | tail -1 | xargs) used/free"
    touch "$OPS/.disk_alerted"
  fi
fi
if [ -e "$OPS/watchdog.off" ]; then log "paused ($OPS/watchdog.off), disk ${disk}%"; exit 0; fi

code() { curl -s -o /dev/null -m 10 -w '%{http_code}' -H "Cookie: $PROBE_COOKIE" "$1" 2>/dev/null; }
probe() { gw=$(code "$GW"); web=$(code "$WEB"); }
probe
if [ "$gw" = 200 ] && [ "$web" = 200 ]; then
  [ -s "$FAILS" ] && log "back by itself after $(cat "$FAILS") failed round(s)"
  rm -f "$FAILS"; log "ok gateway 200, web 200, disk ${disk}%"; exit 0
fi

# Something failed: the rest of the round holds the deploy lock (fd 9), and nothing it starts keeps fd 9 open.
exec 9>>"$LOCK"
if ! flock -n 9; then log "gateway $gw, web $web: a deploy holds the lock, not counted"; exit 0; fi
probe # again inside the lock: a deploy may have finished in between
if [ "$gw" = 200 ] && [ "$web" = 200 ]; then rm -f "$FAILS"; log "ok after a deploy, disk ${disk}%"; exit 0; fi
n=$(( $(cat "$FAILS" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAILS"
if [ "$n" -lt 2 ]; then log "gateway $gw, web $web: failed round $n of 2"; exit 0; fi

what="gateway"; [ "$gw" = 200 ] && what="web app"
log "gateway $gw, web $web: failed round $n, restarting the $what"
t0=$(date +%s)
if [ "$what" = gateway ]; then
  bash "$ROOT/server/l4.sh" stop >> "$LOG" 2>&1 9>&-
else
  pkill -u "$USER" -f "[s]erver/static.mjs"
fi
sleep 2
# l4.sh start returns once the gateway and the web app are launched (the models are already up; it waits for them
# otherwise); the timeout keeps a stuck start from holding the lock for ever.
timeout 1800 bash "$ROOT/server/l4.sh" start >> "$LOG" 2>&1 < /dev/null 9>&-
for _ in $(seq 1 36); do probe; [ "$gw" = 200 ] && [ "$web" = 200 ] && break; sleep 5; done
rm -f "$FAILS"
if [ "$gw" = 200 ] && [ "$web" = 200 ]; then
  alert "restarted the $what: answering again after $(( $(date +%s) - t0 )) s"
else
  alert "restarted the $what, still failing after $(( $(date +%s) - t0 )) s (gateway $gw, web $web)"
fi
