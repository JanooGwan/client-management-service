"""Build an Android preview from Meetly main or resume a specific manual run."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import time
import zipfile

REPO = "JanooGwan/client-management-service"
WORKFLOW = "mobile-preview.yml"
ARTIFACT = "Meetly-Android-preview"


def api(path, *args, binary=False):
    command = ["gh", "api", f"repos/{REPO}/{path}", *args]
    try:
        # CLI errors on redirected downloads may include signed URLs.
        raw = subprocess.check_output(command, timeout=90, stderr=subprocess.PIPE)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        message = "Check Actions for an existing run before dispatching again."
        if binary:
            message = "Download the artifact via GitHub and resume with --run-id and --archive."
        raise SystemExit(f"GitHub request failed for {path}. {message}") from None
    return raw if binary else json.loads(raw or b"{}")


def check_run(run, sha):
    if (run["head_sha"] != sha or run["head_branch"] != "main"
            or run["path"] != f".github/workflows/{WORKFLOW}"
            or run["event"] != "workflow_dispatch" or run["run_attempt"] != 1):
        raise SystemExit("Unexpected commit, branch, workflow, event or rerun. Check the run URL.")


def check_job(jobs):
    android = [job for job in jobs if job["name"] == "android"]
    if len(android) != 1 or android[0]["conclusion"] != "success":
        raise SystemExit("Android job did not pass. Inspect its logs.")
    if not any(step["name"] == "Install and launch the APK on Android 15"
               and step["conclusion"] == "success" for step in android[0]["steps"]):
        raise SystemExit("Missing Android 15 launch check.")


def verified_apk(raw, digest):
    if digest != "sha256:" + hashlib.sha256(raw).hexdigest():
        raise SystemExit("Artifact ZIP digest mismatch.")
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        if archive.namelist() != ["app-debug.apk"]:
            raise SystemExit("Unexpected archive contents.")
        apk = archive.read("app-debug.apk")
    with zipfile.ZipFile(io.BytesIO(apk)) as package:
        required = {"AndroidManifest.xml", "classes.dex", "assets/contact-picker.js"}
        if not required.issubset(package.namelist()) or package.testzip():
            raise SystemExit("Invalid Meetly APK.")
    return apk


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sha", required=True, help="Expected full main commit SHA")
    parser.add_argument("--run-id", type=int, help="Resume an existing dispatch instead of starting another")
    parser.add_argument("--out", required=True, type=Path, help="Output directory outside the repository")
    parser.add_argument("--archive", type=Path, help="Local artifact ZIP for this run")
    args = parser.parse_args()
    if args.archive and not args.run_id:
        parser.error("--archive requires --run-id")
    if not re.fullmatch("[0-9a-f]{40}", args.sha):
        parser.error("Expected 40 lowercase hexadecimal characters.")
    if args.out.resolve().is_relative_to(Path(__file__).resolve().parents[3]):
        parser.error("Choose an output directory outside the repository.")
    run_id = args.run_id
    if run_id is None:
        if api("commits/main")["sha"] != args.sha:
            raise SystemExit("main changed. Verify the requested revision before dispatch.")
        response = api(f"actions/workflows/{WORKFLOW}/dispatches", "-X", "POST",
                       "-f", "ref=main", "-F", "return_run_details=true")
        run_id = response.get("workflow_run_id")
        if not run_id:
            raise SystemExit("Dispatch returned no ID. Find the run and resume with --run-id.")
    print(f"https://github.com/{REPO}/actions/runs/{run_id}", flush=True)
    path = f"actions/runs/{run_id}"
    for _ in range(90):
        run = api(path)
        check_run(run, args.sha)
        if run["status"] == "completed":
            break
        time.sleep(10)
    else:
        raise SystemExit(f"Still running. Resume with --run-id {run_id}.")
    check_job(api(path + "/jobs")["jobs"])
    if run["conclusion"] != "success":
        print("Android passed. Check remaining jobs before reporting overall success.")
    artifacts = api(path + "/artifacts")["artifacts"]
    matches = [a for a in artifacts if a["name"] == ARTIFACT and not a["expired"]]
    if len(matches) != 1:
        raise SystemExit("Expected one unexpired Android artifact.")
    artifact = matches[0]
    print(f"Android artifact ID {artifact['id']}", flush=True)
    raw = args.archive.read_bytes() if args.archive else api(f"actions/artifacts/{artifact['id']}/zip", binary=True)
    apk = verified_apk(raw, artifact.get("digest"))
    args.out.mkdir(parents=True, exist_ok=True)
    target = args.out / f"Meetly-{args.sha[:12]}-{run_id}.apk"
    if not target.exists():
        with target.open("xb") as output:
            output.write(apk)
    if target.read_bytes() != apk:
        raise SystemExit("Local file mismatch. Choose another directory.")
    print(hashlib.sha256(apk).hexdigest(), target.resolve())


if __name__ == "__main__":
    main()
