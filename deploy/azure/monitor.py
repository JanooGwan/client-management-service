"""One low-memory health sample. Log only fixed reason codes, never response bodies."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys
import time
import urllib.request

LOCAL = "http://127.0.0.1:3000/health"
PUBLIC = "https://meetly.r-e.kr/health"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def healthy(url):
    try:
        with urllib.request.build_opener(NoRedirect()).open(url, timeout=5) as response:
            return response.status == 200 and json.loads(response.read(4096)) == {"status": "ok"}
    except (OSError, ValueError, RecursionError):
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


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--public", action="store_true")
    failures = check(parser.parse_args().public)
    if failures:
        print("Meetly alert", *failures, file=sys.stderr)
        sys.exit(1)
    print("Meetly OK")
