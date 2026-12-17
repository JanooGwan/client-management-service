import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import deploy

SHA = "b" * 40
NEW = f"{deploy.IMAGE}:{SHA}"
OLD = "sha256:previous"
BACKUP = ("systemctl", "start", "meetly-backup.service")


class DeployTest(unittest.TestCase):
    def deploy(self, old, new, backup_fails=False):
        """Run one deployment against a pretend host. Return the changes it made in order."""
        changes = []

        def output(*args):
            if args[:2] == ("docker", "run"):
                return {OLD: old, NEW: new}[args[-2]]
            if "ps" in args:
                return "container"
            return {"{{.Config.Image}}": "old:tag", "{{.Image}}": OLD}[args[3]]

        def run(*args):
            changes.append(args)
            if args == BACKUP and backup_fails:
                raise subprocess.CalledProcessError(1, args)

        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "compose.json").write_text('["docker", "compose"]')
            with patch.multiple(deploy, DIRECTORY=Path(tmp), STATE=Path(tmp), output=output, run=run,
                                latest_release=lambda: SHA, healthy=lambda: True), patch.dict(os.environ):
                try:
                    deploy.deploy()
                except subprocess.CalledProcessError:
                    changes.append("failed")
            state = Path(tmp) / "release.json"
            return changes, json.loads(state.read_text()) if state.exists() else None

    def test_backs_up_before_an_image_with_new_migrations_replaces_the_app(self):
        changes, state = self.deploy("001-a.sql", "001-a.sql\n002-b.sql")
        self.assertEqual(changes[:2], [("docker", "pull", NEW), BACKUP])
        self.assertIn("up", changes[-1])
        self.assertEqual(state, {"deployed": SHA})

    def test_keeps_the_running_app_when_the_backup_fails(self):
        changes, state = self.deploy("001-a.sql", "001-a.sql\n002-b.sql", backup_fails=True)
        self.assertEqual(changes, [("docker", "pull", NEW), BACKUP, "failed"])
        # Nothing is recorded, so the next timer run tries the same release again.
        self.assertIsNone(state)

    def test_a_broken_backup_does_not_block_a_release_without_migrations(self):
        changes, state = self.deploy("001-a.sql", "001-a.sql", backup_fails=True)
        self.assertNotIn(BACKUP, changes)
        self.assertEqual(state, {"deployed": SHA})

    @unittest.skipUnless(os.environ.get("MEETLY_TEST_IMAGE"), "needs a built app image")
    def test_reads_the_migrations_inside_the_real_image(self):
        files = Path(__file__).parents[2] / "backend" / "migrations"
        self.assertEqual(deploy.migrations(os.environ["MEETLY_TEST_IMAGE"]).split(),
                         sorted(path.name for path in files.iterdir()))


if __name__ == "__main__":
    unittest.main()
