"""Pristine-checkout CI only. Do not run against a personal image library."""

from contextlib import contextmanager
from pathlib import Path
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.request import urlopen
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
ENGINE = ROOT / "ComfyUI"
sys.path.insert(0, str(ROOT))


def get(port, path):
    with urlopen(f"http://127.0.0.1:{port}/{path}", timeout=10) as response:
        return json.load(response)


def wait(proc, port, path):
    for _ in range(120):
        if proc.poll() is not None:
            raise RuntimeError(f"{proc.args[1]} exited with {proc.returncode}")
        try:
            if get(port, path):
                return
        except OSError:
            pass
        time.sleep(1)
    raise TimeoutError(f"Startup timed out for {port}")


@contextmanager
def service(cwd, *args):
    proc = subprocess.Popen([sys.executable, *args], cwd=cwd)
    try:
        yield proc
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


def checks():
    cases = unittest.defaultTestLoader.discover(str(ROOT), pattern="test_*.py")

    def flatten(suite):
        for test in suite:
            if isinstance(test, unittest.TestSuite):
                yield from flatten(test)
            elif test.id() != "test_studio.Checks.test_catalog":
                # Only the GGUF catalog assertion requires a real installed Q4_K_M.
                yield test

    result = unittest.TextTestRunner(verbosity=2).run(
        unittest.TestSuite(flatten(cases))
    )
    if not result.wasSuccessful() or result.testsRun < 1:
        raise RuntimeError("Unit checks failed")


def main():
    if os.getenv("CI") != "true" or Path.cwd().resolve() != ROOT:
        raise RuntimeError("Use a disposable CI checkout only")
    for path in ("studio.sqlite3", "library.json", "models.json", "model_assets.json"):
        if (ROOT / path).exists():
            raise RuntimeError(f"Refusing populated checkout ({path})")
    for port in [8188, 8189]:
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", port))
    with (
        tempfile.TemporaryDirectory() as tmp,
        service(
            ENGINE,
            "main.py",
            "--listen",
            "127.0.0.1",
            "--port",
            "8188",
            "--cpu",
            "--cache-none",
            "--offline",
            "--disable-auto-launch",
            "--temp-directory",
            tmp,
        ) as engine,
    ):
        wait(engine, 8188, "api/system_stats")
        nodes = get(8188, "api/object_info")
        for name in (
            "TextEncodeQwenImage21",
            "UnetLoaderGGUF",
            "ImageCompositeMasked",
            "SetLatentNoiseMask",
            "QwenImage21Cache",
            "ImageScaleToTotalPixels",
        ):
            if name not in nodes:
                raise RuntimeError(f"Missing ComfyUI node {name}")
        checks()
        with service(ROOT, "studio.py") as studio:
            wait(studio, 8189, "job")
            for _ in range(15):
                if get(8189, "job")["online"]:
                    break
                time.sleep(1)
            else:
                raise RuntimeError("Studio did not connect to ComfyUI")
            fixture = Path(tmp) / "fixture.png"
            image = Image.new("RGB", (120, 120), "#eff3ff")
            ImageDraw.Draw(image).ellipse((24, 24, 96, 96), fill="#5145a2")
            image.save(fixture)
            subprocess.run(
                ["node", "tests/ci_smoke.cjs", str(fixture)], check=True, timeout=120
            )


if __name__ == "__main__":
    main()
