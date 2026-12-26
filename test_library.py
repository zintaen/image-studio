"""Isolated collection tests. The app DB, outputs, and Finder are never mutated."""

import io
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch, AsyncMock
import zipfile

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from PIL import Image, PngImagePlugin

import library_ext
import records


class Library(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE jobs(id TEXT PRIMARY KEY,data TEXT);
            CREATE TABLE prefs(name TEXT PRIMARY KEY,data TEXT);
            INSERT INTO prefs VALUES('stars','["keep","0"]');
        """)
        self.enterContext(
            patch.multiple(
                records,
                db=self.db,
                ROOT=self.root,
                OUTPUT=self.root,
                THUMBS=self.root,
                revision=0,
            )
        )
        self.jobs = {}
        for i in range(3):
            self.add(i)
        self.client = await self.connect()

    async def connect(self):
        app = web.Application()
        library_ext.install(app, self.jobs)
        app.router.add_get("/library", records.library)
        client = TestClient(TestServer(app))
        await client.start_server()
        self.addAsyncCleanup(client.close)
        return client

    def add(self, i):
        key = str(i)
        j = dict(
            id=key,
            status="completed",
            file=f"out-{key}.png",
            text=f"Mặt trời {key}",
            seed=42 + i,
            steps=8,
            width=20,
            height=10,
            ratio="2:1",
            encoder="INT8",
            model="default",
            quant="Q4_K_M",
            metrics=dict(swap=i + 1, duration=5 + i, ram=13, memory=10),
            start=(1720000000 + i * 86400) * 1000,
        )
        meta = PngImagePlugin.PngInfo()
        meta.add_text("prompt", j["text"])
        Image.new("RGBA", (20, 10), (1 if i < 2 else i, 56, 42, 120)).save(
            self.root / j["file"], pnginfo=meta
        )
        self.jobs[key] = j
        records.put(j)

    async def action(self, action, ids, expected=200, **payload):
        resp = await self.client.post(
            "/library/actions", json={"action": action, "ids": ids, **payload}
        )
        self.assertEqual(resp.status, expected, await resp.text())
        if expected == 200:
            return await resp.json()

    async def browse(self, **kwargs):
        resp = await self.client.get("/library/browse", params=kwargs)
        self.assertEqual(resp.status, 200, await resp.text())
        return await resp.json()

    async def test_restore_after_restart_and_no_legacy_import(self):
        (self.root / "library.json").write_text(json.dumps(self.jobs))
        await self.action("label", ["0"], album="Hè", tags=["xanh"])
        resp = await self.client.post("/library/0/trash")
        self.assertEqual(resp.status, 200)
        await self.action("trash", ["1", "2"])
        self.assertEqual(records.load(), {})
        self.assertEqual((await self.browse(bin=1))["total"], 3)
        self.assertEqual((await self.browse())["total"], 0)
        self.assertEqual(library_ext.favorites(), {"keep"})
        self.assertTrue((self.root / "out-0.png").exists())
        self.assertEqual(len(records.stats({})), 3)
        self.assertTrue(all(item["archived"] for item in records.stats({})))
        self.jobs = records.load()
        self.client = await self.connect()
        await self.action("restore", ["0", "1", "2"])
        self.assertEqual(self.jobs["0"]["album"], "Hè")
        self.assertEqual(self.jobs["0"]["tags"], ["xanh"])
        self.assertEqual(library_ext.favorites(), {"keep", "0"})
        self.assertEqual(len(records.stats(self.jobs)), 3)
        self.assertTrue(
            all("archived" not in item for item in records.stats(self.jobs))
        )
        self.assertEqual(
            records.forecast(self.jobs, "default", "INT8", 20, 10, 8)["samples"], 3
        )
        self.assertEqual(
            records.forecast(self.jobs, "default", "INT8", 20, 10, 35)["samples"], 0
        )
        self.assertEqual(
            records.forecast(self.jobs, "default", "INT8", 10, 20, 8)["samples"], 0
        )

    async def test_purge_rejects_replacements_preserves_report(self):
        photo = self.root / "out-0.png"
        await self.action("trash", ["0"])
        original = photo.read_bytes()
        photo.unlink()
        await self.action("restore", ["0"], 409)
        photo.write_bytes(b"unrelated")
        with patch(
            "library_ext.asyncio.create_subprocess_exec", new_callable=AsyncMock
        ) as trash:
            await self.action("purge", ["0"], 409)
            trash.assert_not_called()
            photo.write_bytes(original)
            trash.return_value.wait.return_value = 1
            await self.action("purge", ["0"], 409)
            self.assertTrue(photo.exists())
            self.assertEqual((await self.browse(bin=1))["total"], 1)

            async def move():
                photo.rename(self.root / "trashed.png")
                return 0

            trash.return_value.wait.side_effect = move
            await self.action("purge", ["0"])
            trash.assert_called_with("/usr/bin/trash", str(photo))
        self.assertFalse(photo.exists())
        self.assertEqual((await self.browse(bin=1))["total"], 0)
        self.assertEqual(len(records.stats(self.jobs)), 3)
        self.assertNotIn("text", records.stats(self.jobs)[0])

    async def test_no_partial_trash_and_path_validation(self):
        await self.action("trash", ["0", "nonexistent"], 404)
        self.assertIn("0", self.jobs)
        self.jobs["1"]["file"] = "../not-mine.png"
        await self.action("trash", ["0", "1"], 400)
        self.assertEqual(len(records.load()), 3)
        self.assertEqual(library_ext.archived(), {})
        linked = self.root / "fake.png"
        linked.symlink_to(self.root / "out-0.png")
        self.jobs["1"]["file"] = linked.name
        await self.action("trash", ["0", "1"], 400)
        self.assertIn("0", self.jobs)
        await self.action("trash", [], 400)

    async def test_filters_labels_pagination_and_pixel_duplicates(self):
        await self.action(
            "label",
            ["0", "1"],
            album="Nhà",
            folder="Châu Á / Việt Nam",
            tags=["Hè", "Hè"],
        )
        await self.action("label", ["0"], tags=["Du lịch"], append_tags=True)
        self.assertEqual(self.jobs["0"]["tags"], ["Hè", "Du lịch"])
        matches = await self.browse(
            q="TRỜI", tag="Hè", album="Nhà", folder="Châu Á", sort="fast", ratio="2:1"
        )
        self.assertEqual([j["id"] for j in matches["items"]], ["0", "1"])
        self.assertIn("Châu Á", matches["facets"]["folder"])
        self.assertEqual((await self.browse(favorite=1))["total"], 1)
        self.assertEqual((await self.browse(since="2099-01-01"))["total"], 0)
        self.assertEqual(
            (await self.client.get("/library/browse?since=bad")).status, 400
        )
        self.assertEqual((await self.client.post("/library/duplicates")).status, 200)
        self.assertEqual((await self.browse(duplicates=1))["total"], 2)
        self.jobs["1"]["ref"] = "ref.png"
        self.jobs["2"]["model"] = "local-edit"
        await self.action("label", ["0"], name="Ảnh bìa hè")
        self.assertEqual(self.jobs["0"]["name"], "Ảnh bìa hè")
        self.assertEqual((await self.browse(q="bìa"))["total"], 1)
        self.assertEqual((await self.browse(kind="Công cụ"))["total"], 1)
        self.assertEqual((await self.browse(kind="Theo ảnh"))["total"], 1)
        self.assertIn("Từ mô tả", (await self.browse())["facets"]["kind"])
        await self.action("label", ["0"], 400, name="x" * 161)
        self.assertEqual(len(self.jobs), 3)
        for i in range(3, 27):
            self.add(i)
        page = await self.browse(page=99)
        self.assertEqual((page["page"], len(page["items"])), (1, 3))

    async def test_zip_strips_prompt_and_preserves_expected_format(self):
        for fmt in ("png", "jpeg", "webp"):
            r = await self.client.get(f"/library/export?format={fmt}&id=0&id=2")
            self.assertEqual(r.status, 200)
            with zipfile.ZipFile(io.BytesIO(await r.read())) as archive:
                self.assertEqual(len(archive.namelist()), 2)
                for entry in archive.namelist():
                    with Image.open(io.BytesIO(archive.read(entry))) as image:
                        self.assertEqual(image.format, fmt.upper())
                        self.assertNotIn("prompt", image.info)
                        self.assertEqual(image.size, (20, 10))
        self.assertEqual(
            (await self.client.get("/library/export?id=0&format=avi")).status, 400
        )

    async def test_library_page_validation(self):
        self.assertEqual(
            (await self.client.get("/library?page=abc")).status, 400
        )
        self.assertEqual(
            (await self.client.get("/library?page=999999999")).status, 200
        )
        self.jobs["0"]["status"] = "failed"
        records.put(self.jobs["0"])
        resp = await self.client.get("/library")
        self.assertEqual((await resp.json())["total"], 2)
