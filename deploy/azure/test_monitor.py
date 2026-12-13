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

    @patch("monitor.time.sleep")
    @patch("monitor.healthy", side_effect=[False, True, False, False])
    def test_public_retry(self, health, sleep):
        self.assertEqual(monitor.check(True), [])
        self.assertEqual(monitor.check(True), ["health_failed"])

    @patch("monitor.subprocess.check_output", side_effect=["false true", "true false", "false false"])
    @patch("monitor.inspect_host", return_value=[])
    @patch("monitor.healthy", return_value=True)
    def test_oom_and_service_failure(self, health, inspect, state):
        self.assertEqual(monitor.check(False), ["app_oom", "caddy_down"])
