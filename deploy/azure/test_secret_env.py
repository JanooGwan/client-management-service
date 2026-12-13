import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import subprocess

import secret_env as secrets


class EnvironmentTest(unittest.TestCase):
    def test_activation_rotation_cleanup_and_corruption(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with patch.object(secrets, "CONFIG", root), patch.object(secrets, "RUNTIME", root / "run"):
                env = root / "prod.env"
                env.write_text("MODE=synthetic\n")
                env.chmod(0o600)
                with secrets.available():
                    self.assertTrue(env.is_file())
                secrets.seal(env, True)
                self.assertTrue(env.is_symlink())
                self.assertFalse(env.exists())
                cipher = root / "prod.env.age"
                self.assertNotIn(b"MODE=synthetic", cipher.read_bytes())
                compose = root / "compose.yaml"
                compose.write_text("services:\n  app:\n    image: local:test\n    env_file: prod.env\n")
                with self.assertRaises(RuntimeError), secrets.available():
                    subprocess.run(["docker", "compose", "--project-name", "meetly-test",
                                    "--env-file", env, "-f", compose, "config", "-q"], check=True)
                    self.assertEqual(env.read_text(), "MODE=synthetic\n")
                    self.assertEqual(env.stat().st_mode & 0o777, 0o600)
                    raise RuntimeError("simulated compose failure")
                self.assertFalse(env.exists())
                before = cipher.read_bytes()
                for forbidden in [cipher, root / "env.key"]:
                    with self.assertRaises(ValueError):
                        secrets.seal(forbidden, False)
                    self.assertEqual(cipher.read_bytes(), before)
                rotated = root / "new"
                rotated.write_text("MODE=updated\n")
                rotated.chmod(0o600)
                secrets.seal(rotated, False)
                with secrets.available():
                    self.assertEqual(env.read_text(), rotated.read_text())
                cipher.write_bytes(cipher.read_bytes()[:-5])
                with self.assertRaises(subprocess.CalledProcessError), secrets.available():
                    self.fail("corrupt vault accepted")
                self.assertFalse(env.exists())
