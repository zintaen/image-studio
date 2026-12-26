"""Model management tests use synthetic tensors and disposable drive folders."""

import asyncio
from contextlib import ExitStack
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
from aiohttp import web
from aiohttp.test_utils import TestServer, TestClient
from safetensors.numpy import save_file

import models as m
import model_hub as h


class Hub(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.root = Path(
            self.stack.enter_context(tempfile.TemporaryDirectory())
        ).resolve()
        self.models = self.root / "data" / "diffusion_models"
        self.external = self.root / "SSD" / "Image Studio"
        for path in [
            self.models,
            self.external,
            self.models.parent / "checkpoints",
            self.models.parent / "loras",
            self.models.parent / "text_encoders",
            self.models.parent / "vae",
        ]:
            path.mkdir(parents=True)
        self.stack.enter_context(
            patch.multiple(
                m,
                ROOT=self.root,
                MODELS=self.models,
                CHECKPOINTS=self.models.parent / "checkpoints",
                CATALOG=self.root / "m.json",
                catalog={},
                transfer=None,
                cancel=False,
                GIB=4096,
            )
        )
        self.stack.enter_context(
            patch.object(
                m, "drives", return_value={"mac": self.models, "ssd": self.external}
            )
        )
        self.stack.enter_context(
            patch.object(
                h,
                "drive_key",
                side_effect=lambda path: (
                    "ssd" if path.is_relative_to(self.external) else "mac"
                ),
            )
        )
        self.stack.enter_context(patch.object(Path, "is_mount", return_value=True))
        meta = {"profiles": {}, "components": {}}
        components = {}
        for key, (folder, name, url, _, _) in h.COMPONENTS.items():
            raw = (key * 10).encode()
            target = self.models.parent / folder / Path(url).name
            if key != "BF16":
                target.write_bytes(raw)
            components[key] = (
                folder,
                name,
                url,
                len(raw),
                hashlib.sha256(raw).hexdigest(),
            )
        self.stack.enter_context(
            patch.multiple(
                h,
                SHEET=self.root / "a.json",
                META=meta,
                COMPONENTS=components,
                profiles=meta["profiles"],
                extras=meta["components"],
            )
        )
        self.model = self.models / "qwen-Q4_K_M.gguf"
        self.model.write_bytes(b"Q" * 6000)
        m.register(
            self.model, "Omni", False, "Q4_K", True, digest=m.file_sha(self.model)
        )
        app = web.Application()
        m.install(app, {}, asyncio.Lock())
        app.add_routes([web.get("/models", m.listing), web.post("/models/add", m.add)])
        self.client = TestClient(TestServer(app))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)

    async def test_manifest_and_profiles(self):
        listing = await (await self.client.get("/models")).json()
        self.assertEqual(listing["items"][0]["profile"]["encoder"], "INT8")
        self.assertEqual(listing["items"][0]["kind"], "Q4_K_M")
        self.assertFalse(
            next(c["online"] for c in listing["components"] if c["id"] == "BF16")
        )
        data = dict(
            id="default",
            mode="quality",
            ratio="4:5",
            lora="",
            strength=1,
            encoder="INT8",
        )
        r = await self.client.post("/models/profile", json=data)
        self.assertEqual(r.status, 200, await r.text())
        self.assertEqual(
            json.loads(h.SHEET.read_text())["profiles"]["default"]["ratio"], "4:5"
        )
        h.default_path("vae").unlink()
        with self.assertRaises(web.HTTPBadRequest):
            m.apply_profile({}, "default", False, "INT8")
        h.default_path("turbo").unlink()
        file = m.CHECKPOINTS / "sd.safetensors"
        file.write_bytes(b"checkpoint")
        key = m.register(file, "SD", True, "SDXL", digest=m.file_sha(file))
        m.apply_profile({}, key, True, "Built-in")
        self.assertEqual(h.profile_for(key)["mode"], "fast")

    async def test_duplicate_and_resume_info(self):
        duplicate = self.root / "copy.gguf"
        duplicate.write_bytes(self.model.read_bytes())
        with patch.object(m, "inspect_file", return_value="Q4_K"):
            r = await self.client.post(
                "/models/preflight?source=link", json={"path": str(duplicate)}
            )
            self.assertEqual((await r.json())["existing"], "default")
            r = await self.client.post(
                "/models/add?source=link", json={"path": str(duplicate)}
            )
            self.assertTrue((await r.json())["existing"])
        part = self.models / (".studio-" + "f" * 64 + ".part")
        part.write_bytes(b"not finished")
        part.with_suffix(".part.json").write_text(
            json.dumps(
                dict(
                    url="https://huggingface.co/a/b/resolve/main/m.gguf",
                    name="m.gguf",
                    size=9999,
                )
            )
        )
        self.assertEqual(next(iter(h.partials().values()))[1]["name"], "m.gguf")
        self.assertTrue(duplicate.exists())

    async def test_transfer_and_rollback(self):
        m.transfer = {}
        await h.move("default", "ssd")
        self.assertTrue(self.model.is_symlink() and m.available(m.catalog["default"]))
        self.assertEqual(
            m.source_path(m.catalog["default"]), self.external / self.model.name
        )
        await h.move("default", "mac")
        self.assertFalse(self.model.is_symlink())
        self.assertFalse((self.external / self.model.name).exists())
        self.assertEqual(self.model.read_bytes(), b"Q" * 6000)
        with patch.object(m, "save", side_effect=OSError()):
            with self.assertRaises(OSError):
                await h.move("default", "ssd")
        self.assertTrue(m.available(m.catalog["default"]))
        self.assertFalse(self.model.is_symlink())
        m.cancel = True
        with self.assertRaises(web.HTTPBadRequest):
            await h.move("default", "ssd")
        self.assertFalse(list(self.external.iterdir()))
        self.assertTrue(self.model.exists())

    async def test_component_round_trip_and_hash(self):
        file = h.default_path("vae")
        m.transfer = {}
        await h.move("vae", "ssd")
        self.assertTrue(h.present(h.component("vae")))
        await h.move("vae", "mac")
        original = file.read_bytes()
        file.write_bytes(b"!" * len(original))
        with self.assertRaises(web.HTTPBadRequest):
            await h.verify("vae")
        self.assertFalse(h.present(h.component("vae")))
        file.write_bytes(original)
        await h.verify("vae")
        self.assertTrue(h.present(h.component("vae")))

    async def test_style_compatibility(self):
        file = self.root / "style.safetensors"
        save_file(
            {
                "transformer.img_in.lora_A.weight": np.zeros((1, 64), np.float16),
                "transformer.img_in.lora_B.weight": np.zeros((4096, 1), np.float16),
            },
            str(file),
        )
        r = await self.client.post(
            "/models/add?role=style&source=link", json={"path": str(file)}
        )
        self.assertEqual(r.status, 200, await r.text())
        key = (await r.json())["id"]
        h.profiles["default"] = dict(lora=key, strength=0.8)
        graph = {"3": {}, "12": {"inputs": {"model": ["11", 0]}}}
        m.apply_profile(graph, "default", True, "INT8")
        self.assertEqual(m.style_for_graph(graph), key)
        self.assertEqual(graph["70"]["inputs"]["model"], ["11", 0])
        self.assertEqual(graph["12"]["inputs"]["model"], ["70", 0])
        await h.remove_component(key)
        self.assertTrue(file.is_file())
        self.assertEqual(h.profiles["default"]["lora"], "")

    async def test_preflight_architecture(self):
        async def remote(session, url, start):
            yield (
                b"GGUF"
                + b"x" * 20
                + b"general.architecture"
                + h.struct.pack("<IQ", 8, 12)
                + url
            )

        with patch.object(m, "remote", remote):
            self.assertEqual(
                await h.remote_arch(None, b"qwen_image21", "file.gguf", "model"), h.ARCH
            )
            with self.assertRaises(web.HTTPBadRequest):
                await h.remote_arch(None, b"incompatible", "file.gguf", "model")

    async def test_install_encoder(self):
        raw = b"BF16" * 10
        params = "/models/add?source=file&role=BF16&drive=mac&name=upload.safetensors"
        r = await self.client.post(params, data=raw)
        self.assertEqual(r.status, 200, await r.text())
        self.assertEqual(h.default_path("BF16").read_bytes(), raw)
        self.assertTrue(h.present(h.component("BF16")))
        self.assertFalse((self.models / "upload.safetensors").exists())
