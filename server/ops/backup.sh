#!/usr/bin/env bash
# The nightly copy of agent/data (accounts, threads, games, playbooks, the knowledge base, the trace...) into
# ~/backups/agent-data-<date>.tgz, from server/systemd/shuttlecoach-backup.timer. The booking screenshots and any
# other images, films and sound are left out (they are most of the folder's size and can be made again); the newest
# KEEP copies stay. The disk itself is also snapshotted every night (a GCP snapshot schedule, kept 7 days): this copy
# is the quick one to restore a single file from.
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DEST="${BACKUP_DIR:-$HOME/backups}"; KEEP="${KEEP:-7}"
umask 077
mkdir -p "$DEST" "${OPS_DIR:-$HOME/ops}"
out="$DEST/agent-data-$(date -u +%F).tgz"
# tar exits 1 when a file changed while it was read (the gateway writes as it likes): the copy is still kept; the
# next night's is taken afresh. Exit 2 is a real failure.
tar czf "$out.tmp" -C "$ROOT/agent" \
  --exclude='*.jpg' --exclude='*.jpeg' --exclude='*.png' --exclude='*.webp' --exclude='*.gif' \
  --exclude='*.mp4' --exclude='*.webm' --exclude='*.mov' --exclude='*.wav' --exclude='*.mp3' \
  --exclude='*.tmp' data
rc=$?
if [ "$rc" -le 1 ]; then mv -f "$out.tmp" "$out"; else rm -f "$out.tmp"; echo "backup failed (tar exit $rc)" >&2; fi
# keep the newest KEEP copies
ls -1t "$DEST"/agent-data-*.tgz 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm -f
echo "$(date -u '+%F %T') $out $(du -h "$out" 2>/dev/null | cut -f1) (tar exit $rc), $(ls -1 "$DEST"/agent-data-*.tgz | wc -l) kept" \
  >> "${OPS_DIR:-$HOME/ops}/backup.log"
exit $(( rc > 1 ))
