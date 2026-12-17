#!/usr/bin/env bash
# Install on the VM only after placing the off-host recovery recipient.
set -euo pipefail
[[ $EUID == 0 && -f /etc/meetly/backup.pub ]]
cd "$(dirname "$0")"
for tool in age docker flock systemctl python3; do
  command -v "$tool" >/dev/null || { echo "Missing dependency: $tool" >&2; exit 1; }
done
install -d -m 0755 /usr/local/lib/meetly-deploy
install -m 0755 backup.sh monitor.py offsite.py /usr/local/lib/meetly-deploy/
install -m 0644 meetly-{backup,monitor,offsite}.{timer,service} /etc/systemd/system/
systemctl daemon-reload
systemctl start meetly-backup.service
systemctl enable --now meetly-backup.timer meetly-monitor.timer
# Last, so a refused upload cannot leave the timers above disabled.
if [[ -f /etc/meetly/offsite.url ]]; then
  systemctl enable --now meetly-offsite.timer
  systemctl start meetly-offsite.service
fi
systemctl start meetly-monitor.service
