from http.client import IncompleteRead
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

    @patch("monitor.time.sleep")
    @patch("monitor.urllib.request.build_opener")
    def test_truncated_chunked_response_is_retried_and_reported(self, opener, sleep):
        response = opener.return_value.open.return_value.__enter__.return_value
        response.status = 200
        response.read.side_effect = [IncompleteRead(b'{'), b'{"status":"ok"}',
                                     IncompleteRead(b'{'), IncompleteRead(b'{')]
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


class AlertTest(unittest.TestCase):
    def test_brief_problems_need_two_samples(self):
        kind, codes, state = monitor.alert({}, ["app_down"], 1000)
        self.assertIsNone(kind)
        kind, codes, state = monitor.alert(state, ["app_down"], 1120)
        self.assertEqual((kind, codes), ("problem", ["app_down"]))
        # A deploy swaps the app container; one bad sample alone is not reported.
        kind, codes, state = monitor.alert(state, [], 1240)
        self.assertEqual((kind, codes), ("recovered", ["app_down"]))
        self.assertEqual(monitor.alert(state, ["health_failed"], 1360)[0], None)

    def test_slow_problems_alert_at_once_and_repeat_every_six_hours(self):
        kind, codes, state = monitor.alert({}, ["backup_overdue", "low_memory"], 0)
        self.assertEqual((kind, codes), ("problem", ["backup_overdue"]))
        kind, codes, state = monitor.alert(state, ["backup_overdue", "low_memory"], 120)
        self.assertEqual((kind, codes), ("problem", ["backup_overdue", "low_memory"]))
        kind, codes, state = monitor.alert(state, ["backup_overdue"], 240)
        self.assertIsNone(kind)
        self.assertIsNone(monitor.alert(state, ["backup_overdue"], 6 * 3600 - 1)[0])
        kind, codes, state = monitor.alert(state, ["backup_overdue"], 6 * 3600 + 120)
        self.assertEqual((kind, codes), ("problem", ["backup_overdue"]))
        kind, codes, state = monitor.alert(state, [], 6 * 3600 + 240)
        self.assertEqual((kind, codes), ("recovered", ["backup_overdue"]))
        self.assertEqual(monitor.alert(state, [], 6 * 3600 + 360)[0], None)

    def test_notify_only_when_turned_on_and_retries_failed_mail(self):
        with tempfile.TemporaryDirectory() as tmp:
            to, saved = Path(tmp) / "alert.to", Path(tmp) / "alert.json"
            smtp = Path(tmp) / "smtp.env"
            smtp.write_text("# synthetic\nSMTP_HOST=smtp.example.test\nSMTP_FROM=from@example.test\n")
            sent = []

            def send(config, address, kind, codes, now):
                sent.append((config["SMTP_HOST"], address, kind, codes))

            def broken(*args):
                raise OSError("synthetic")

            paths = {"to": to, "state_file": saved, "smtp": smtp}
            self.assertEqual(monitor.notify(["low_disk"], 0, send=send, **paths), [])
            self.assertEqual((sent, saved.exists()), ([], False))
            to.write_text("owner@example.test\n")
            self.assertEqual(monitor.notify(["low_disk"], 0, send=broken, **paths), ["alert_send_failed"])
            self.assertEqual(monitor.notify(["low_disk"], 120, send=send, **paths), [])
            self.assertEqual(sent, [("smtp.example.test", "owner@example.test", "problem", ["low_disk"])])
            self.assertEqual(monitor.notify(["low_disk"], 240, send=send, **paths), [])
            self.assertEqual(len(sent), 1)

    @patch("monitor.smtplib.SMTP")
    def test_mail_uses_starttls_and_sends_codes_only(self, server):
        config = {"SMTP_HOST": "smtp.example.test", "SMTP_USER": "user", "SMTP_PASSWORD": "synthetic",
                  "SMTP_FROM": "from@example.test"}
        monitor.mail(config, "owner@example.test", "problem", ["backup_overdue", "app_down"], 0)
        server.assert_called_once_with("smtp.example.test", 587, timeout=10)
        session = server.return_value.__enter__.return_value
        session.starttls.assert_called_once()
        session.login.assert_called_once_with("user", "synthetic")
        message = session.send_message.call_args.args[0]
        self.assertEqual((message["From"], message["To"]), ("from@example.test", "owner@example.test"))
        self.assertIn("backup_overdue, app_down", message["Subject"])
        self.assertIn("1970-01-01 09:00", message.get_content())

    @patch("monitor.smtplib.SMTP_SSL")
    def test_mail_recovery_over_implicit_tls(self, server):
        config = {"SMTP_HOST": "smtp.example.test", "SMTP_PORT": "465", "SMTP_USER": "user",
                  "SMTP_PASSWORD": "synthetic", "SMTP_FROM": "from@example.test"}
        monitor.mail(config, "owner@example.test", "recovered", ["low_disk"], 0)
        self.assertEqual(server.call_args.args, ("smtp.example.test", 465))
        message = server.return_value.__enter__.return_value.send_message.call_args.args[0]
        self.assertIn("복구", message["Subject"])
