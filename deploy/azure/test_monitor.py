from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch
import monitor


class MonitorTest(unittest.TestCase):
    def test_pressure_and_backup(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            info = "MemAvailable: 180000 kB\nMemTotal: 850000 kB\n"
            now = time.time()
            disk = 4 * 1024**3
            self.assertEqual(monitor.inspect_host(info, disk, folder, now), ["backup_overdue"])
            (folder / "meetly-test.dump.age").write_bytes(b"synthetic")
            self.assertEqual(monitor.inspect_host(info, disk, folder, now), [])
            low = info.replace("180000", "50000")
            self.assertEqual(monitor.inspect_host(low, 1, folder, now + 27 * 3600),
                             ["low_memory", "low_disk", "backup_overdue"])

    def test_offsite_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            url, last = Path(tmp) / "offsite.url", Path(tmp) / "last"
            now = time.time()
            # Nothing to report until the operator turns offsite copies on.
            self.assertEqual(monitor.inspect_offsite(url, last, now), [])
            url.write_text("synthetic")
            self.assertEqual(monitor.inspect_offsite(url, last, now), ["offsite_overdue"])
            last.write_text("synthetic")
            self.assertEqual(monitor.inspect_offsite(url, last, now), [])
            self.assertEqual(monitor.inspect_offsite(url, last, now + 27 * 3600), ["offsite_overdue"])

    @patch("monitor.time.sleep")
    @patch("monitor.healthy", side_effect=[False, True, False, False])
    def test_public_retry(self, health, sleep):
        self.assertEqual(monitor.check(True), [])
        self.assertEqual(monitor.check(True), ["health_failed"])

    @patch("monitor.subprocess.check_output", return_value="true false")
    @patch("monitor.inspect_offsite", return_value=[])
    @patch("monitor.inspect_host", return_value=[])
    @patch("monitor.shutil.disk_usage")
    @patch("monitor.Path")
    @patch("monitor.healthy", return_value=True)
    def test_inspected_containers(self, health, path, disk, host, offsite, state):
        # Meetly is served by the Caddy container shared with SignPen on the VM.
        self.assertEqual(monitor.check(False), [])
        self.assertEqual([call.args[0][-1] for call in state.call_args_list],
                         ["meetly-prod-app-1", "meetly-prod-db-1", "signpen-caddy"])

    @patch("monitor.subprocess.check_output", side_effect=["false true", "true false", "false false"])
    @patch("monitor.inspect_host", return_value=[])
    @patch("monitor.healthy", return_value=True)
    def test_oom_and_service_failure(self, health, inspect, state):
        self.assertEqual(monitor.check(False), ["app_oom", "caddy_down"])
