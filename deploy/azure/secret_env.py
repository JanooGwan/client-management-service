"""Keep the Compose env file encrypted between operator/deployment commands."""
import argparse
import contextlib
import fcntl
import os
from pathlib import Path
import subprocess
import tempfile

CONFIG = Path("/etc/meetly")
RUNTIME = Path("/run/meetly-env")


def private_dir(path):
    path.mkdir(mode=0o700, exist_ok=True)
    if path.is_symlink() or path.stat().st_uid != os.geteuid() or path.stat().st_mode & 0o077:
        raise ValueError(f"Expected private directory: {path}")


@contextlib.contextmanager
def lock():
    private_dir(RUNTIME)
    with (RUNTIME / "lock").open("a") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        yield


def decrypt(cipher):
    return subprocess.check_output(["age", "-d", "-i", CONFIG / "env.key", cipher])


def seal(source, activate):
    """Verify a round trip before committing any file change. Never print plaintext."""
    with lock():
        env = CONFIG / "prod.env"
        key = CONFIG / "env.key"
        cipher = CONFIG / "prod.env.age"
        if source.is_symlink() or not source.is_file() or source.stat().st_mode & 0o077:
            raise ValueError("Use a private regular file")
        if source.stat().st_uid != os.geteuid() or source.stat().st_nlink != 1:
            raise ValueError("Check source ownership and links")
        if activate:
            if source != env or cipher.exists():
                raise ValueError("Initial activation requires prod.env and no previous ciphertext")
        elif not env.is_symlink() or env.readlink() != RUNTIME / "prod.env":
            raise ValueError("Activate encryption before rotating")
        elif source.samefile(key) or source.samefile(cipher):
            raise ValueError("Rotation requires a separate new environment file")
        if not key.exists() and activate:
            subprocess.run(["age-keygen", "-o", key], check=True, stderr=subprocess.DEVNULL)
        if key.is_symlink() or key.stat().st_uid != os.geteuid() or key.stat().st_mode & 0o077:
            raise ValueError("Check env.key permissions")
        recipient = subprocess.check_output(["age-keygen", "-y", key], text=True).strip()
        with tempfile.TemporaryDirectory(dir=CONFIG) as tmp:
            new = Path(tmp) / "encrypted"
            subprocess.run(["age", "-r", recipient, "-o", new, source], check=True)
            os.chmod(new, 0o600)
            if not source.stat().st_size or source.read_bytes() != decrypt(new):
                raise ValueError("Encrypted file verification failed")
            new.replace(cipher)
            if activate:
                link = Path(tmp) / "prod.env"
                link.symlink_to(RUNTIME / "prod.env")
                link.replace(env)


@contextlib.contextmanager
def available():
    env = CONFIG / "prod.env"
    plain = RUNTIME / "prod.env"
    if not env.is_symlink() or env.readlink() != plain:
        yield
        return
    with lock():
        plain.unlink(missing_ok=True)
        try:
            data = decrypt(CONFIG / "prod.env.age")
            with open(plain, "xb", opener=lambda path, flags: os.open(path, flags, 0o600)) as f:
                f.write(data)
            yield
        finally:
            plain.unlink(missing_ok=True)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    sub.add_parser("activate")
    sub.add_parser("cleanup")
    sub.add_parser("rotate").add_argument("source", type=Path)
    sub.add_parser("run").add_argument("command", nargs="+")
    args = parser.parse_args()
    if args.action == "cleanup":
        with lock():
            (RUNTIME / "prod.env").unlink(missing_ok=True)
    elif args.action == "run":
        with available():
            raise SystemExit(subprocess.call(args.command))
    else:
        seal(CONFIG / "prod.env" if args.action == "activate" else args.source, args.action == "activate")
