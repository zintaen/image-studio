import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, AsyncMock

from aiohttp import web
from aiohttp.test_utils import make_mocked_request

import records
import studio


class Library(unittest.IsolatedAsyncioTestCase):
    async def test_removal(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            photo = root / "sample.png"
            photo.write_bytes(b"test")
            thumb = photo.with_suffix(".webp")
            thumb.touch()
            db = sqlite3.connect(":memory:")
            db.executescript(
                "CREATE TABLE jobs(id TEXT PRIMARY KEY,data TEXT); CREATE TABLE prefs(name TEXT PRIMARY KEY,data TEXT); INSERT INTO prefs VALUES('stars','[\"keep\",\"test\"]');"
            )
            job = dict(id="test", status="completed", file="sample.png", text="sample")
            (root / "library.json").write_text(json.dumps({"test": job}))
            jobs = {"test": job}
            req = make_mocked_request(
                "POST", "/library/test/trash", match_info={"id": "test"}
            )
            with (
                patch.multiple(records, db=db, ROOT=root, THUMBS=root),
                patch.multiple(studio, jobs=jobs, out=root),
                patch(
                    "studio.asyncio.create_subprocess_exec", new_callable=AsyncMock
                ) as trash,
            ):
                records.put(job)
                job["file"] = "../sample.png"
                with self.assertRaises(web.HTTPBadRequest):
                    await studio.trash_image(req)
                trash.assert_not_called()
                job["file"] = photo.name
                trash.return_value.wait.return_value = 1
                with self.assertRaises(web.HTTPConflict):
                    await studio.trash_image(req)
                self.assertTrue(photo.exists() and thumb.exists() and jobs)

                async def move():
                    photo.rename(root / "trashed.png")
                    return 0

                trash.return_value.wait.side_effect = move
                await studio.trash_image(req)
                trash.assert_called_with("/usr/bin/trash", str(photo))
                self.assertFalse(thumb.exists())
                self.assertEqual(records.load(), {})
                self.assertEqual(
                    json.loads(db.execute("SELECT data FROM prefs").fetchone()[0]),
                    ["keep"],
                )
                with self.assertRaises(web.HTTPNotFound):
                    await studio.trash_image(req)
            db.close()
