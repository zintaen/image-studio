"""Supervise one private service, including after unexpected GUI exit."""

import logging
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import threading
import time


def run(parent, command, log, scratch):
    stopping = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stopping.set())
    if os.getppid() != parent:
        return 1
    with tempfile.TemporaryDirectory(dir=scratch, prefix="session-") as tmp:
        if command[0] == "main.py":
            command = [*command, "--temp-directory", tmp]
        handler = RotatingFileHandler(
            log, maxBytes=2**20, backupCount=1, encoding="utf8"
        )
        logger = logging.getLogger(str(log))
        logger.setLevel(logging.INFO)
        logger.addHandler(handler)
        proc = subprocess.Popen(
            [sys.executable, *command],
            start_new_session=True,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            env=dict(os.environ, TMPDIR=tmp, PYTHONUNBUFFERED="1"),
        )

        def copy():
            while chunk := proc.stdout.read1(8192):
                logger.info(chunk.decode(errors="replace").rstrip())

        reader = threading.Thread(target=copy, daemon=True)
        reader.start()
        try:
            while proc.poll() is None and os.getppid() == parent:
                if stopping.wait(0.2):
                    break
        finally:
            # Only signal the process group created above, never a port owner.
            for sig, limit in [(signal.SIGTERM, 4), (signal.SIGKILL, 2)]:
                try:
                    os.killpg(proc.pid, sig)
                    until = time.monotonic() + limit
                    while time.monotonic() < until:
                        proc.poll()
                        os.killpg(proc.pid, 0)
                        time.sleep(0.05)
                except ProcessLookupError:
                    break
            proc.wait()
            reader.join(timeout=1)
            handler.close()
        return proc.returncode


if __name__ == "__main__":
    folder = Path(__file__).resolve().parents[1] / "macos"
    name = "app.log" if sys.argv[2] == "main.py" else "studio.log"
    sys.exit(run(int(sys.argv[1]), sys.argv[2:], folder / name, folder))
