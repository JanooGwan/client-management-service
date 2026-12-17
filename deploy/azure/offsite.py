"""Copy new encrypted backups to Azure Blob Storage. The VM may only add files, never read, replace or delete them."""
import json
import re
import sys
import urllib.request
from pathlib import Path
from urllib.error import HTTPError

URL = Path("/etc/meetly/offsite.url")
BACKUPS = Path("/var/backups/meetly")
LAST = Path("/var/lib/meetly-offsite/last")
# The VM's own identity. No key or password is stored on the VM.
TOKEN = ("http://169.254.169.254/metadata/identity/oauth2/token"
         "?api-version=2018-02-01&resource=https%3A%2F%2Fstorage.azure.com%2F")


def container():
    url = URL.read_text().strip()
    if not re.fullmatch(r"https://[a-z0-9]{3,24}\.blob\.core\.windows\.net/[a-z0-9-]{3,63}", url):
        raise ValueError("offsite.url must be https://ACCOUNT.blob.core.windows.net/CONTAINER")
    return url


def token():
    request = urllib.request.Request(TOKEN, headers={"Metadata": "true"})
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)["access_token"]


def upload(url, path, bearer):
    with path.open("rb") as body:
        request = urllib.request.Request(f"{url}/{path.name}", body, method="PUT", headers={
            "Authorization": f"Bearer {bearer}", "x-ms-version": "2021-12-02", "x-ms-blob-type": "BlockBlob",
            "Content-Type": "application/octet-stream", "Content-Length": str(path.stat().st_size)})
        urllib.request.urlopen(request, timeout=60).close()


def main():
    # Names sort by time. backup.sh links only complete files.
    files = sorted(p for p in BACKUPS.glob("meetly-*.dump.age") if p.is_file() and not p.is_symlink())
    last = LAST.read_text() if LAST.exists() else ""
    # Azure counts the retention from the upload, so the first run does not send older backups.
    waiting = [p for p in files if p.name > last] if last else files[-1:]
    if not waiting:
        return 0
    url, bearer, failed = container(), token(), 0
    for path in waiting:
        try:
            upload(url, path, bearer)
        except OSError as error:
            reason = error.headers.get("x-ms-error-code") if isinstance(error, HTTPError) else None
            print(f"Offsite copy failed: {path.name}: {error} {reason or ''}", file=sys.stderr)
            failed = 1
            continue
        tmp = LAST.with_suffix(".tmp")
        tmp.write_text(path.name)
        tmp.replace(LAST)
        print(f"Offsite copy complete: {path.name}", flush=True)
    return failed


if __name__ == "__main__":
    sys.exit(main())
