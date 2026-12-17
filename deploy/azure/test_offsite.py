from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

import offsite


class Azure(BaseHTTPRequestHandler):
    """Stands in for both the VM's token endpoint and Blob Storage."""

    def do_GET(self):
        self.reply(200 if self.headers["Metadata"] == "true" else 400, b'{"access_token":"synthetic"}')

    def do_PUT(self):
        name = self.path.rsplit("/", 1)[1]
        body = self.rfile.read(int(self.headers["Content-Length"]))
        valid = (self.headers["Authorization"] == "Bearer synthetic" and self.headers["x-ms-blob-type"] == "BlockBlob"
                 and self.headers["x-ms-version"] and self.path.startswith("/backups/"))
        # The VM's role can add a blob but cannot replace one.
        if not valid or name in self.server.blobs or name in self.server.refuse:
            return self.reply(403)
        self.server.blobs[name] = body
        self.reply(201)

    def reply(self, status, body=b""):
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


class OffsiteTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.backups = Path(tmp.name)
        self.last = self.backups / "last"
        self.azure = HTTPServer(("127.0.0.1", 0), Azure)
        self.azure.blobs, self.azure.refuse = {}, set()
        threading.Thread(target=self.azure.serve_forever, daemon=True).start()
        self.addCleanup(self.azure.server_close)
        self.addCleanup(self.azure.shutdown)
        base = f"http://127.0.0.1:{self.azure.server_port}"
        patcher = patch.multiple(offsite, BACKUPS=self.backups, LAST=self.last, TOKEN=base + "/token",
                                 container=lambda: base + "/backups")
        patcher.start()
        self.addCleanup(patcher.stop)

    def backup(self, day):
        name = f"meetly-202612{day}T181000000000000Z.dump.age"
        (self.backups / name).write_bytes(b"encrypted " + day.encode())
        return name

    def test_first_run_copies_only_the_newest_backup(self):
        # Azure counts the 14 days from the upload, so older files would be kept too long.
        self.backup("01")
        newest = self.backup("02")
        self.assertEqual(offsite.main(), 0)
        self.assertEqual(self.azure.blobs, {newest: b"encrypted 02"})

    def test_later_runs_copy_every_new_backup_once(self):
        self.backup("01")
        offsite.main()
        new = [self.backup("02"), self.backup("03")]
        self.assertEqual([offsite.main(), offsite.main()], [0, 0])
        self.assertEqual(sorted(self.azure.blobs)[1:], new)

    def test_a_failed_copy_is_reported_and_tried_again(self):
        name = self.backup("01")
        self.azure.refuse = {name}
        self.assertEqual(offsite.main(), 1)
        self.assertFalse(self.last.exists())
        self.azure.refuse = set()
        self.assertEqual(offsite.main(), 0)
        self.assertIn(name, self.azure.blobs)

    def test_one_refused_backup_does_not_block_newer_ones(self):
        # A copy that finished just before a crash exists already and is refused from then on.
        self.backup("01")
        offsite.main()
        stuck, newer = self.backup("02"), self.backup("03")
        self.azure.refuse = {stuck}
        self.assertEqual(offsite.main(), 1)
        self.assertIn(newer, self.azure.blobs)
        self.assertEqual(offsite.main(), 0)

    def test_ignores_unfinished_and_unrelated_files(self):
        (self.backups / ".partial.abc").write_bytes(b"x")
        (self.backups / "other.txt").write_bytes(b"x")
        self.assertEqual(offsite.main(), 0)
        self.assertEqual(self.azure.blobs, {})


class AddressTest(unittest.TestCase):
    def test_only_accepts_an_azure_container_address(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(offsite, "URL", Path(tmp) / "url"):
            good = "https://meetlybackup1.blob.core.windows.net/backups"
            offsite.URL.write_text(good + "\n")
            self.assertEqual(offsite.container(), good)
            for bad in ["", good.replace("https", "http"), good + "?sig=secret", "https://example.com/backups",
                        "https://blob.core.windows.net.example.com/backups"]:
                offsite.URL.write_text(bad)
                with self.assertRaises(ValueError):
                    offsite.container()


if __name__ == "__main__":
    unittest.main()
