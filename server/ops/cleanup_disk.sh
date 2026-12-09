#!/usr/bin/env bash
# Frees disk space on the VM without touching anything in use (run by hand when the watchdog notes a full disk):
# - docker's build cache (only rebuilds use it; images and running containers stay, shuttlecoach-highlights too);
# - the Chrome profiles puppeteer leaves in /tmp when a run dies, older than an hour and used by no running Chrome;
# - the deploy backups ~/rd_before_*.tgz older than 7 days, except the newest of each series (rd_before_x,
#   rd_before_x2, rd_before_x_3... are one series).
# ~/.cache/uv and the docker images are left alone. Prints the disk use before and after.
set -u
df -h / | tail -1 | awk '{print "before: " $3 " used, " $4 " free (" $5 ")"}'

docker() { if [ -w /var/run/docker.sock ]; then command docker "$@"; else sudo docker "$@"; fi; }
docker builder prune -af | tail -1

in_use=$(ps -ww -eo args | grep -o -- '--user-data-dir=[^ ]*' | sed 's/^--user-data-dir=//' | sort -u)
n=0
for d in /tmp/puppeteer_dev_chrome_profile-*; do
  [ -d "$d" ] && [ -O "$d" ] || continue
  grep -qxF "$d" <<< "$in_use" && continue
  [ -n "$(find "$d" -maxdepth 0 -mmin -60)" ] && continue
  rm -rf "$d" && n=$((n + 1))
done
echo "removed $n leaked Chrome profiles from /tmp"

declare -A newest
for f in "$HOME"/rd_before_*.tgz; do
  [ -f "$f" ] || continue
  s=$(basename "$f" .tgz | sed -E 's/_?[0-9]+$//')
  if [ -z "${newest[$s]:-}" ] || [ "$f" -nt "${newest[$s]}" ]; then newest[$s]=$f; fi
done
n=0
for f in "$HOME"/rd_before_*.tgz; do
  [ -f "$f" ] || continue
  s=$(basename "$f" .tgz | sed -E 's/_?[0-9]+$//')
  [ "$f" = "${newest[$s]}" ] && continue
  [ -n "$(find "$f" -mtime +6)" ] || continue
  rm -f "$f" && n=$((n + 1))
done
echo "removed $n deploy backups older than 7 days (kept the newest of each series)"

df -h / | tail -1 | awk '{print "after: " $3 " used, " $4 " free (" $5 ")"}'
