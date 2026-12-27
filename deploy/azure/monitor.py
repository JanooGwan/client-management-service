"""One low-memory health sample. Log only fixed reason codes, never response bodies."""
import argparse
from email.message import EmailMessage
from http.client import HTTPException
import json
from pathlib import Path
import shutil
import smtplib
import ssl
import subprocess
import sys
import time
import urllib.request

LOCAL = "http://127.0.0.1:3000/health"
PUBLIC = "https://meetly.r-e.kr/health"
SMTP = Path("/etc/meetly/mail/smtp.env")
ALERT_TO = Path("/etc/meetly/alert.to")
ALERT_STATE = Path("/var/lib/meetly-monitor/alert.json")
# These change slowly, so one sample is enough. Anything else must repeat in the next sample.
SLOW = {"backup_overdue", "offsite_overdue", "low_disk"}
REPEAT = 6 * 3600


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def healthy(url):
    try:
        with urllib.request.build_opener(NoRedirect()).open(url, timeout=5) as response:
            return response.status == 200 and json.loads(response.read(4096)) == {"status": "ok"}
    except (OSError, HTTPException, ValueError, RecursionError):
        return False


def inspect_host(info, free, backups, now):
    fields = {line.split(":")[0]: int(line.split()[1]) for line in info.splitlines()
              if line.startswith(("MemAvailable:", "MemTotal:"))}
    problems = []
    if fields["MemAvailable"] < max(96 * 1024, fields["MemTotal"] // 10):
        problems.append("low_memory")
    if free < 2 * 1024**3:
        problems.append("low_disk")
    newest = max((p.stat().st_mtime for p in backups.glob("meetly-*.dump.age")
                  if p.is_file() and not p.is_symlink() and p.stat().st_size), default=0)
    if not newest or now - newest > 26 * 3600:
        problems.append("backup_overdue")
    return problems


def inspect_offsite(url, last, now):
    # The file is replaced after every successful upload.
    if url.exists() and (not last.exists() or now - last.stat().st_mtime > 26 * 3600):
        return ["offsite_overdue"]
    return []


def check(public):
    issues = []
    if not healthy(PUBLIC if public else LOCAL):
        time.sleep(5)
        if not healthy(PUBLIC if public else LOCAL):
            issues.append("health_failed")
    if not public:
        issues.extend(inspect_host(Path("/proc/meminfo").read_text(),
                                   shutil.disk_usage("/var").free,
                                   Path("/var/backups/meetly"), time.time()))
        issues.extend(inspect_offsite(Path("/etc/meetly/offsite.url"), Path("/var/lib/meetly-offsite/last"), time.time()))
        for role, name in (("app", "meetly-prod-app-1"), ("db", "meetly-prod-db-1"),
                           ("caddy", "signpen-caddy")):
            try:
                state = subprocess.check_output(
                    ["docker", "inspect", "-f", "{{.State.Running}} {{.State.OOMKilled}}", name],
                    text=True, timeout=5, stderr=subprocess.DEVNULL).strip()
                if state != "true false":
                    issues.append(role + ("_oom" if state.endswith(" true") else "_down"))
            except (OSError, subprocess.SubprocessError):
                issues.append(role + "_unknown")
    return issues


def alert(state, issues, now):
    """Return (kind or None, codes, next state) for one sample."""
    seen, alerted, sent = set(state.get("seen", [])), state.get("alerted", []), state.get("sent", 0)
    active = sorted(code for code in issues if code in SLOW or code in seen)
    following = {"seen": sorted(issues), "alerted": active, "sent": sent}
    if active and (set(active) - set(alerted) or now - sent >= REPEAT):
        return "problem", active, {**following, "sent": now}
    if not active and alerted:
        return "recovered", alerted, {**following, "sent": now}
    return None, active, following


def read_env(path):
    lines = path.read_text().splitlines()
    return dict(line.split("=", 1) for line in lines if "=" in line and not line.startswith("#"))


def mail(config, to, kind, codes, now):
    stamp = time.strftime("%Y-%m-%d %H:%M", time.gmtime(now + 9 * 3600))
    message = EmailMessage()
    message["From"], message["To"] = config["SMTP_FROM"], to
    if kind == "problem":
        message["Subject"] = "[Meetly] 서버 점검 필요: " + ", ".join(codes)
        message.set_content(f"{stamp}(한국 시간)에 다음 문제가 확인됐습니다.\n\n" + "\n".join(codes)
                            + "\n\n해결될 때까지 6시간마다 다시 알립니다."
                            + "\n서버에서 sudo journalctl -u meetly-monitor -n 30 으로 기록을 확인하세요.\n")
    else:
        message["Subject"] = "[Meetly] 서버 문제 복구"
        message.set_content(f"{stamp}(한국 시간)에 다음 문제가 더 이상 확인되지 않습니다.\n\n"
                            + "\n".join(codes) + "\n")
    port = int(config.get("SMTP_PORT", "587"))
    context = ssl.create_default_context()
    if port == 465:
        server = smtplib.SMTP_SSL(config["SMTP_HOST"], port, timeout=10, context=context)
    else:
        server = smtplib.SMTP(config["SMTP_HOST"], port, timeout=10)
    with server as session:
        if port != 465:
            session.starttls(context=context)
        session.login(config["SMTP_USER"], config["SMTP_PASSWORD"])
        session.send_message(message)


def notify(issues, now, to=ALERT_TO, state_file=ALERT_STATE, smtp=SMTP, send=mail):
    # Mail is off until the operator writes a recipient address.
    if not to.exists():
        return []
    try:
        state = json.loads(state_file.read_text())
    except (OSError, ValueError):
        state = {}
    kind, codes, following = alert(state, issues, now)
    if kind:
        try:
            send(read_env(smtp), to.read_text().strip(), kind, codes, now)
        except (OSError, ValueError, KeyError, smtplib.SMTPException):
            # Keep the last delivered state so the next sample tries again.
            following = {**state, "seen": following["seen"]}
            save(state_file, following)
            return ["alert_send_failed"]
    save(state_file, following)
    return []


def save(path, value):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value))
    tmp.replace(path)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--public", action="store_true")
    public = parser.parse_args().public
    failures = check(public)
    if not public:
        failures.extend(notify(failures, time.time()))
    if failures:
        print("Meetly alert", *failures, file=sys.stderr)
        sys.exit(1)
    print("Meetly OK")
