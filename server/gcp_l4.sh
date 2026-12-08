#!/usr/bin/env bash
# A public copy of the ShuttleCoach demo on a Google Cloud L4 VM: g2-standard-8 (1x NVIDIA L4 24 GB, 8 vCPU, 32 GB),
# on-demand (STANDARD provisioning, not spot). Run from this machine (Git Bash); the VM side is server/l4.sh.
#   server/gcp_l4.sh create    static IP, firewall for 80/443, the VM (Deep Learning VM image: NVIDIA driver, Docker)
#   server/gcp_l4.sh push      copy this working tree to the VM (no node_modules, builds, deck, local models, agent/.env)
#   server/gcp_l4.sh setup | start | status | logs | stop    server/l4.sh on the VM
#   server/gcp_l4.sh ssh       a shell on the VM
#   server/gcp_l4.sh down | up stop / start the VM (stopped: no VM or GPU charge; disk and static IP still billed)
set -eu
PROJECT="${PROJECT:-project-6d34f8a9-8150-4e6a-ae7}"
ZONE="${ZONE:-asia-northeast3-a}"; REGION="${ZONE%-*}"
NAME="${NAME:-shuttlecoach-l4}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
g() { gcloud --project "$PROJECT" "$@"; }
on_vm() { g compute ssh "$NAME" --zone "$ZONE" --command "$1"; }

case "${1:-}" in
  create)
    g compute addresses describe "$NAME-ip" --region "$REGION" >/dev/null 2>&1 || g compute addresses create "$NAME-ip" --region "$REGION"
    g compute firewall-rules describe "$NAME-web" >/dev/null 2>&1 || \
      g compute firewall-rules create "$NAME-web" --allow tcp:80,tcp:443 --target-tags "$NAME-web"
    g compute instances create "$NAME" --zone "$ZONE" --machine-type g2-standard-8 \
      --provisioning-model STANDARD --maintenance-policy TERMINATE --restart-on-failure \
      --image-family common-cu129-ubuntu-2204-nvidia-580 --image-project deeplearning-platform-release \
      --boot-disk-size 150GB --boot-disk-type pd-balanced \
      --address "$NAME-ip" --tags "$NAME-web" --metadata install-nvidia-driver=True
    echo "IP: $(g compute addresses describe "$NAME-ip" --region "$REGION" --format='value(address)')"
    ;;
  push)
    TGZ="${TMPDIR:-/tmp}/shuttlecoach-src.tgz"
    tar -C "$ROOT" -czf "$TGZ" --exclude=node_modules --exclude=web/dist --exclude=.git --exclude=deck \
      --exclude=llm-server/models --exclude=agent/.env --exclude='*.log' --exclude=node       --exclude=agent/data/playbooks.json --exclude=agent/data/venues.json --exclude=perception/spool       --exclude=web/public/media/demos/original .
    ls -lh "$TGZ"
    g compute scp "$TGZ" "$NAME:shuttlecoach-src.tgz" --zone "$ZONE"
    on_vm 'mkdir -p ~/shuttlecoach && tar -xzf ~/shuttlecoach-src.tgz -C ~/shuttlecoach && rm ~/shuttlecoach-src.tgz && echo unpacked to ~/shuttlecoach'
    ;;
  setup|start|status|logs|stop) on_vm "cd ~/shuttlecoach && bash server/l4.sh $*" ;;
  ssh) g compute ssh "$NAME" --zone "$ZONE" ;;
  down) g compute instances stop "$NAME" --zone "$ZONE" ;;
  up) g compute instances start "$NAME" --zone "$ZONE" ;;
  *) echo "usage: $0 create|push|setup|start|status|logs|stop|ssh|down|up"; exit 1 ;;
esac
