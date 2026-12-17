"""Deploy Meetly's latest verified main image with the VM's existing Compose project."""
import argparse
from secret_env import available
import json
import os
import re
import shutil
import subprocess
import time
import urllib.request
from pathlib import Path

DIRECTORY = Path("/etc/meetly/deploy")
STATE = Path("/var/lib/meetly-deploy")
PROGRAM = Path("/usr/local/lib/meetly-deploy/deploy.py")
REPO = "JanooGwan/client-management-service"
IMAGE = "ghcr.io/janoogwan/client-management-service"
RUNS = (f"https://api.github.com/repos/{REPO}/actions/workflows/ci.yml/runs"
        "?branch=main&event=push&status=success&per_page=1")


def output(*args):
    return subprocess.check_output(args, text=True).strip()


def run(*args):
    subprocess.run(args, check=True)


def save(path, value):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value))
    tmp.replace(path)


def latest_release():
    with urllib.request.urlopen(RUNS, timeout=15) as response:
        latest = json.load(response)["workflow_runs"][0]
    sha = latest["head_sha"]
    if (latest["head_repository"]["full_name"].lower() != REPO.lower()
            or latest["event"] != "push" or latest["head_branch"] != "main"
            or latest["conclusion"] != "success" or not re.fullmatch("[a-f0-9]{40}", sha)):
        raise ValueError("Unexpected GitHub Actions release")
    return sha


def healthy():
    try:
        with urllib.request.urlopen("http://127.0.0.1:3000/health", timeout=3) as response:
            return json.load(response).get("status") == "ok"
    except (OSError, ValueError):
        return False


def replace(compose, image):
    os.environ["MEETLY_DEPLOY_IMAGE"] = image
    run(*compose, "-f", str(DIRECTORY / "image.yaml"), "up", "-d",
        "--no-deps", "--no-build", "--pull", "never", "app")
    for _ in range(30):
        if healthy():
            return
        time.sleep(2)
    raise RuntimeError("Meetly health check failed")


def migrations(image):
    return output("docker", "run", "--rm", "--network", "none", "--entrypoint", "ls", image, "/app/backend/migrations")


def deploy():
    compose = json.loads((DIRECTORY / "compose.json").read_text())
    state_file = STATE / "release.json"
    state = json.loads(state_file.read_text()) if state_file.exists() else {}
    rollback = "meetly-local:deploy-rollback"

    def restore():
        replace(compose, rollback)
        save(state_file, {"failed": state["pending"]})

    if "pending" in state:
        # Interrupted after saving the old image. Recover before contacting GitHub.
        restore()
        return
    sha = latest_release()
    if state.get("failed") == sha:
        return
    image = f"{IMAGE}:{sha}"
    container = output(*compose, "ps", "-q", "app")
    if not container or not healthy():
        raise RuntimeError("Expected an existing, healthy app on localhost:3000")
    if output("docker", "inspect", "-f", "{{.Config.Image}}", container) == image:
        return

    run("docker", "pull", image)
    previous = output("docker", "inspect", "-f", "{{.Image}}", container)
    if migrations(image) != migrations(previous):
        # Restoring the old app does not undo a migration. Without a fresh backup, keep the running app.
        run("systemctl", "start", "meetly-backup.service")
        print(f"Backed up the database before {sha}", flush=True)
    run("docker", "tag", previous, rollback)
    state = {"pending": sha}
    save(state_file, state)
    try:
        replace(compose, image)
    except Exception:
        restore()
        raise
    save(state_file, {"deployed": sha})
    print(f"Deployed {sha}", flush=True)


def install(container, env_files):
    labels = json.loads(output("docker", "inspect", "-f", "{{json .Config.Labels}}", container))
    prefix = "com.docker.compose."
    if labels.get(prefix + "service") != "app":
        raise ValueError("Expected the running Compose app container")
    project = labels[prefix + "project"]
    workdir = Path(labels[prefix + "project.working_dir"])
    compose = ["docker", "compose", "--project-directory", str(workdir), "-p", project]
    files = labels[prefix + "project.config_files"].split(",")
    recorded_env = labels.get(prefix + "project.environment_file", "")
    for flag, paths in [("--env-file", env_files or recorded_env.split(",")), ("-f", files)]:
        for name in filter(None, paths):
            path = (workdir / name).resolve(strict=True)
            # A container updated by this service also lists our temporary image override.
            if flag == "-f" and path == DIRECTORY / "image.yaml":
                continue
            compose.extend([flag, str(path)])

    if (output(*compose, "ps", "-q", "app") != output("docker", "inspect", "-f", "{{.Id}}", container)
            or not healthy()):
        raise ValueError("Compose configuration or health endpoint does not match the running app")

    DIRECTORY.mkdir(parents=True, exist_ok=True, mode=0o700)
    save(DIRECTORY / "compose.json", compose)
    (DIRECTORY / "image.yaml").write_text('services:\n  app:\n    image: "${MEETLY_DEPLOY_IMAGE:?}"\n')
    PROGRAM.parent.mkdir(parents=True, exist_ok=True)
    helper = Path(__file__).with_name("secret_env.py")
    shutil.copyfile(helper, PROGRAM.with_name(helper.name))
    shutil.copyfile(__file__, PROGRAM)
    for unit in ["meetly-deploy.service", "meetly-deploy.timer"]:
        shutil.copyfile(Path(__file__).with_name(unit), Path("/etc/systemd/system") / unit)
    run("systemctl", "daemon-reload")
    run("systemctl", "enable", "--now", "meetly-deploy.timer")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    setup = commands.add_parser("install")
    setup.add_argument("--container", default="meetly-prod-app-1")
    setup.add_argument("--env-file", action="append", help="Original Compose interpolation env file")
    commands.add_parser("deploy")
    args = parser.parse_args()
    with available():
        if args.command == "install":
            install(args.container, args.env_file)
        else:
            deploy()
