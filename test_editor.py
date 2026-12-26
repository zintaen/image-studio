"""Editor tests use only synthetic images and a temporary library."""

from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
import json
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from aiohttp import FormData, web
from aiohttp.test_utils import TestClient, TestServer
from PIL import Image, ImageDraw
import editor
import records
import workflows


def field(im):
    return SimpleNamespace(file=BytesIO(editor._png(im)))


class Editing(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.root = Path(d.name)
        db = sqlite3.connect(":memory:", check_same_thread=False)
        self.addCleanup(db.close)
        db.executescript(
            "CREATE TABLE files(signature TEXT PRIMARY KEY,digest TEXT);CREATE TABLE jobs(id TEXT PRIMARY KEY,data TEXT)"
        )
        for name, val in [
            ("INPUT", self.root),
            ("OUTPUT", self.root),
            ("db", db),
            ("revision", 0),
        ]:
            p = patch.object(records, name, val)
            p.start()
            self.addCleanup(p.stop)
        self.im = Image.new("RGBA", (128, 96), "#204867")
        ImageDraw.Draw(self.im).rectangle((52, 39, 74, 64), fill="white")
        self.name = records.shared_ref(editor._png(self.im))
        self.graph = json.loads(Path(__file__).with_name("graph.json").read_text())[
            "prompt"
        ]
        self.graph["1"] = {
            "class_type": "LoadImage",
            "inputs": {"image": "omni-studio/" + self.name},
        }
        self.graph["5"]["inputs"].update({"images.image_1": ["1", 0], "vae": ["4", 0]})

    def test_mask_and_multi_reference(self):
        mask = Image.new("RGBA", (96, 96), (0, 0, 0, 0))
        ImageDraw.Draw(mask).ellipse((20, 20, 60, 60), fill="blue")
        form = {
            "editorMode": "paint",
            "editorMask": field(mask),
            "editorStrength": "0.75",
        }
        form.update({f"editorRef{i}": field(self.im) for i in range(2, 5)})
        p = self.graph
        editor.apply(p, form, self.name, 96, 96, records.shared_ref)
        self.assertEqual(p["14"]["inputs"]["denoise"], 0.75)
        self.assertEqual(p["14"]["inputs"]["latent_image"], ["35", 0])
        self.assertEqual(p["16"]["inputs"]["images"], ["36", 0])
        enc = p["5"]["inputs"]
        self.assertEqual(enc["resolution"], 0)
        for i in range(1, 5):
            self.assertIn(enc[f"images.image_{i}"][0], p)
        with Image.open(self.root / Path(p["34"]["inputs"]["image"]).name) as selected:
            self.assertEqual(selected.getpixel((4, 5)), (0, 0, 0))
            self.assertEqual(selected.getpixel((40, 40)), (255, 255, 255))

    def test_outpaint_and_replay(self):
        model = dict(file="fixture.safetensors", kind="SDXL", sha="simulated")
        p, w, h = workflows.standard(model, "test", "", 42, True, 128, 128, self.name)
        editor.apply(
            p,
            {"editorMode": "extend", "editorScale": ".5"},
            self.name,
            w,
            h,
            records.shared_ref,
        )
        hashes = workflows.fingerprints(p, model)
        rebuilt = workflows.replay({"workflow": p, "ref": self.name}, model)
        workflows.verify(hashes, workflows.fingerprints(rebuilt, model))
        path = self.root / Path(p["34"]["inputs"]["image"]).name
        with Image.open(path) as mask:
            self.assertEqual(mask.getpixel((0, 0)), (255, 255, 255))
            self.assertEqual(mask.getpixel((64, 64)), (0, 0, 0))
        path.write_bytes(b"modified")
        with self.assertRaises(web.HTTPConflict):
            workflows.verify(hashes, workflows.fingerprints(rebuilt, model))

    def test_invalid_input(self):
        for form in [
            {"editorMode": "paint"},
            {"editorMode": "paint", "editorMask": field(Image.new("RGBA", (32, 32)))},
            {"editorStrength": "nan"},
            {"editorScale": "1.5", "editorMode": "extend"},
        ]:
            with self.assertRaises(web.HTTPBadRequest):
                editor.apply(self.graph, form, self.name, 128, 128, records.shared_ref)
        with self.assertRaises(web.HTTPBadRequest):
            editor.apply(
                {"14": {"inputs": {}}},
                {"editorRef2": field(self.im)},
                self.name,
                128,
                128,
                records.shared_ref,
            )
        with (
            patch.object(editor, "MAX_PIXELS", 1000),
            self.assertRaises(web.HTTPBadRequest),
        ):
            editor._enhance(self.im, "x4")

    def test_native_effect_masks(self):
        with patch.object(editor, "_vision", return_value=[(0.3, 0.3, 0.4, 0.4)]):
            out = editor._enhance(self.im, "face")
            self.assertEqual(out.getpixel((1, 1)), self.im.getpixel((1, 1)))
            self.assertNotEqual(out.tobytes(), self.im.tobytes())
        with patch.object(
            editor, "_vision", return_value=Image.new("L", self.im.size, 128)
        ):
            out = editor._enhance(self.im.copy(), "cutout")
            self.assertEqual(out.getpixel((0, 0))[-1], 128)

    async def test_library_upload_and_action(self):
        app = web.Application()
        jobs = {}
        editor.install(app, jobs)
        async with TestClient(TestServer(app)) as client:
            data = FormData()
            data.add_field("image", editor._png(self.im), filename="fixture.png")
            data.add_field("action", "x2")
            r = await client.post("/editor/transform", data=data)
            self.assertEqual(r.status, 200)
            job = await r.json()
            self.assertEqual(job["width"], 256)
            self.assertIn(job["id"], jobs)
            first = self.root / job["file"]
            old = first.read_bytes()
            r = await client.post(
                "/editor/transform", data={"action": "x4", "id": job["id"]}
            )
            self.assertEqual(r.status, 200)
            self.assertEqual((await r.json())["width"], 1024)
            self.assertEqual(first.read_bytes(), old)
            r = await client.post(
                "/editor/transform", data={"action": "x2", "id": "missing"}
            )
            self.assertEqual(r.status, 400)
            self.assertEqual(len(jobs), 2)
