#!/usr/bin/env bash
# Install on the VM only after placing the off-host recovery recipient.
set -euo pipefail
[[ $EUID == 0 && -f /etc/meetly/backup.pub ]]
cd "$(dirname "$0")"
command -v age docker flock systemctl >/dev/null
install -d -m 0755 /usr/local/lib/meetly-deploy
install -m 0755 backup.sh monitor.py /usr/local/lib/meetly-deploy/
install -m 0644 meetly-{backup,monitor}.{timer,service} /etc/systemd/system/
systemctl daemon-reload
systemctl start meetly-backup.service
systemctl enable --now meetly-backup.timer meetly-monitor.timer
systemctl start meetly-monitor.service
