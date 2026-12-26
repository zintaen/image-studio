import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

from aiohttp import web
from aiohttp.test_utils import make_mocked_request

import studio


class Shutdown(unittest.IsolatedAsyncioTestCase):
    async def test_drain(self):
        def request(action):
            return make_mocked_request(
                "POST",
                "/lifecycle/" + action,
                headers={"X-Studio-Session": "test"},
                match_info={"action": action},
            )

        with (
            patch.dict(os.environ, STUDIO_SESSION="test"),
            patch.object(studio, "jobs", {}),
            patch.object(studio.models, "transfer", {"done": 1}),
            patch.object(studio.models, "cancel", False),
            patch.object(studio, "draining", False),
        ):
            with self.assertRaises(web.HTTPForbidden):
                await studio.lifecycle(make_mocked_request("POST", "/lifecycle/drain"))
            self.assertIn("true", (await studio.lifecycle(request("drain"))).text)
            self.assertTrue(studio.draining)
            await studio.lifecycle(request("cancel"))
            self.assertTrue(studio.models.cancel)
            studio.models.transfer = None
            self.assertIn("false", (await studio.lifecycle(request("resume"))).text)
            self.assertFalse(studio.draining)


class Supervisor(unittest.TestCase):
    def test_cleanup(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "macos").mkdir()
            (root / "setup").mkdir()
            wrapper = root / "setup/service.py"
            wrapper.write_bytes(Path("setup/service.py").read_bytes())
            script = root / "worker.py"
            script.write_text("""import os,signal,subprocess,time
from pathlib import Path
worker=subprocess.Popen(["sleep","60"])
signal.signal(signal.SIGTERM,signal.SIG_IGN)
print('a'*2500000,flush=True)
Path('pids').write_text(f'{os.getpid()} {worker.pid}')
time.sleep(60)
""")
            with subprocess.Popen(
                [sys.executable, wrapper, str(os.getpid()), script], cwd=root
            ) as process:
                for _ in range(100):
                    if (root / "pids").exists():
                        break
                    time.sleep(0.05)
                process.terminate()
                process.wait(timeout=10)
                for pid in (root / "pids").read_text().split():
                    with self.assertRaises(ProcessLookupError):
                        os.kill(int(pid), 0)
                self.assertFalse(list((root / "macos").glob("session-*")))
                logs = list((root / "macos").glob("studio.log*"))
                self.assertEqual(len(logs), 2)
                self.assertTrue(all(f.stat().st_size <= 2**20 for f in logs))
