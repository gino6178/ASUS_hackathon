#!/usr/bin/env bash
# Installs ShuttleCoach's operations on the VM (once; running it again only refreshes them). Run it as the app's user
# (it uses sudo), from the app's folder: bash server/ops/install.sh
# - server/systemd/shuttlecoach.service: "l4.sh start" at boot (enabled; it is not started here, "l4.sh start" by hand
#   or "sudo systemctl start shuttlecoach" does that);
# - the watchdog every 5 minutes and the nightly backup of agent/data (systemd timers, enabled and started);
# - logrotate for the app's logs (/etc/logrotate.d/shuttlecoach);
# - docker's default log limit (json-file, 50 MB x 3) in /etc/docker/daemon.json. Docker reads it when it starts, so
#   it applies to containers created after the next docker start (a reboot); docker is not restarted here, which
#   would take the models down. The previous file is kept as daemon.json.bak-<date>;
# - agent/.env readable by the app's user only; ~/ops and ~/backups.
set -eu
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
U="$(id -un)"; G="$(id -gn)"; H="$HOME"
render() { sed -e "s#@USER@#$U#g" -e "s#@GROUP@#$G#g" -e "s#@HOME@#$H#g" -e "s#@ROOT@#$ROOT#g" "$1"; }
put() { # source target: install the rendered file, saying whether it changed
  local tmp; tmp=$(mktemp); render "$1" > "$tmp"
  if sudo cmp -s "$tmp" "$2"; then echo "unchanged: $2"; else sudo install -m 644 -o root -g root "$tmp" "$2"; echo "installed: $2"; fi
  rm -f "$tmp"
}

mkdir -p "$H/ops" "$H/backups"; chmod 700 "$H/backups"
[ -f "$ROOT/agent/.env" ] && chmod 600 "$ROOT/agent/.env"

for f in shuttlecoach.service shuttlecoach-watchdog.service shuttlecoach-watchdog.timer \
  shuttlecoach-backup.service shuttlecoach-backup.timer; do
  put "$ROOT/server/systemd/$f" "/etc/systemd/system/$f"
done
put "$ROOT/server/ops/logrotate.conf" /etc/logrotate.d/shuttlecoach
sudo logrotate -d /etc/logrotate.d/shuttlecoach >/dev/null 2>&1 || { echo "logrotate rejects /etc/logrotate.d/shuttlecoach"; exit 1; }

# docker's log limit: merged into daemon.json (the GPU runtime set there stays), checked by dockerd before it is kept
sudo python3 - <<'PY'
import json, os, shutil, sys, time, subprocess
p = "/etc/docker/daemon.json"
cfg = json.load(open(p)) if os.path.exists(p) else {}
want = {"log-driver": "json-file", "log-opts": {"max-size": "50m", "max-file": "3"}}
if all(cfg.get(k) == v for k, v in want.items()):
    print("unchanged: " + p); sys.exit(0)
cfg.update(want)
new = p + ".new"
with open(new, "w") as f: json.dump(cfg, f, indent=4); f.write("\n")
r = subprocess.run(["dockerd", "--validate", "--config-file", new], capture_output=True, text=True)
if r.returncode != 0:
    os.remove(new); sys.exit("dockerd rejects the new daemon.json: " + (r.stderr or r.stdout))
if os.path.exists(p): shutil.copy2(p, p + ".bak-" + time.strftime("%Y%m%d%H%M%S"))
os.replace(new, p); os.chmod(p, 0o644)
print("installed: " + p + " (applies to containers created after docker's next start)")
PY

sudo systemctl daemon-reload
sudo systemctl enable shuttlecoach.service
sudo systemctl enable --now shuttlecoach-watchdog.timer shuttlecoach-backup.timer
systemctl list-timers 'shuttlecoach-*' --no-pager
