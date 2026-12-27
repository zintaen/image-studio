import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, AsyncMock
from urllib.request import urlopen

from aiohttp import web
import numpy as np
from safetensors.numpy import save_file

import models
import records
import workflows


class Checks(unittest.IsolatedAsyncioTestCase):
    def test_catalog(self):
        selected = models.get_model(models.preferred())
        self.assertIn("Q4_K_M", selected["file"])
        self.assertTrue(models.available(selected))

    def test_replay(self):
        for j in records.load().values():
            if not j.get("workflow") or not j.get("hashes"):
                continue
            if j["model"] not in models.catalog:
                with self.assertRaises(web.HTTPBadRequest):
                    models.get_model(j["model"])
                continue
            model = models.get_model(j["model"])
            p = workflows.replay(j, model)
            seed = (
                p["14"]["inputs"]["seed"]
                if "seed" in p["14"]["inputs"]
                else p["19"]["inputs"]["noise_seed"]
            )
            self.assertEqual(seed, j["seed"])
            steps = (
                p["14"]["inputs"]["steps"]
                if "steps" in p["14"]["inputs"]
                else p["17"]["inputs"]["steps"]
            )
            self.assertEqual(steps, j["steps"])
            if (
                "3" in p
                and not (
                    models.MODELS.parent
                    / "text_encoders"
                    / p["3"]["inputs"]["clip_name"]
                ).is_file()
            ):
                with self.assertRaises(web.HTTPBadRequest) as error:
                    workflows.fingerprints(p, model)
                self.assertIn(p["3"]["inputs"]["clip_name"], error.exception.text)
                continue
            workflows.verify(j["hashes"], workflows.fingerprints(p, model))
        with self.assertRaises(web.HTTPConflict):
            workflows.verify({"model": "a"}, {"model": "b"})

    def test_standard(self):
        nodes = json.load(urlopen("http://127.0.0.1:8188/api/object_info"))
        with tempfile.TemporaryDirectory() as d:
            file = Path(d) / "test.safetensors"
            for arch in ["SD 1.5", "SDXL"]:
                tensors = {
                    "model.diffusion_model.input_blocks.0.0.weight": np.zeros(
                        (320, 4, 3, 3), np.float16
                    ),
                    "model.diffusion_model.out.2.weight": np.zeros(1),
                    "first_stage_model.decoder.conv_out.weight": np.zeros(1),
                }
                if arch == "SDXL":
                    tensors.update(
                        {
                            "conditioner.embedders.1.model.token_embedding.weight": np.zeros(
                                1
                            ),
                            "conditioner.embedders.0.transformer.text_model.embeddings.token_embedding.weight": np.zeros(
                                1
                            ),
                        }
                    )
                else:
                    tensors.update(
                        {
                            "cond_stage_model.transformer.text_model.embeddings.token_embedding.weight": np.zeros(
                                1
                            ),
                            "model.diffusion_model.block.attn2.to_k.weight": np.zeros(
                                (1, 768)
                            ),
                        }
                    )
                save_file(tensors, str(file))
                self.assertEqual(models.inspect_file(file), arch)
                for ref in [None, "ref.png"]:
                    p, w, h = workflows.standard(
                        dict(kind=arch, file=file.name),
                        "p",
                        "",
                        2,
                        True,
                        1024,
                        1024,
                        ref,
                    )
                    for n in p.values():
                        req = nodes[n["class_type"]]["input"]["required"]
                        self.assertFalse(set(req) - set(n["inputs"]))
                    self.assertEqual(w, 512 if arch == "SD 1.5" else 1024)

    def test_ideogram(self):
        nodes = json.load(urlopen("http://127.0.0.1:8188/api/object_info"))
        with tempfile.TemporaryDirectory() as d:
            file = Path(d) / "ideogram_4.6_test.safetensors"
            save_file(
                {
                    "embed_image_indicator.weight": np.zeros(1),
                    "final_layer.linear.weight": np.zeros(1),
                    "ref_latent_proj.weight": np.zeros(1),
                },
                str(file),
            )
            self.assertEqual(models.inspect_file(file), "Ideogram 4.6")
            self.assertEqual(models.arch_of(dict(kind="Ideogram 4.6")), "Ideogram 4.6")
            for magic in (False, True):
                for ref in [None, "ref.png"]:
                    p = workflows.ideogram("a red apple", 1024, 1024, 7, ref, magic)
                    for n in p.values():
                        req = nodes[n["class_type"]]["input"]["required"]
                        self.assertFalse(set(req) - set(n["inputs"]))
                    self.assertEqual(
                        p["16"]["inputs"]["images"],
                        ["15", 0] if not ref else ["61", 0],
                    )
                    self.assertEqual(
                        p["14"]["inputs"]["latent_image"],
                        ["9", 0] if not ref else ["59", 2],
                    )
                    self.assertEqual("50" in p, magic)
                    self.assertEqual("11" in p, magic)

    async def test_resume(self):
        data = b"abc" * 2000
        sha = hashlib.sha256(data).hexdigest()
        offsets = []

        async def read(session, url, offset):
            offsets.append(offset)
            if offset == 0:
                yield data[:1200]
                raise models.aiohttp.ClientPayloadError()
            yield data[offset:]

        with (
            tempfile.TemporaryDirectory() as d,
            patch.object(models, "transfer", {}),
            patch.object(models, "GIB", 1024),
            patch.object(models, "remote", read),
            patch.object(models, "inspect_file", return_value="Q4_K"),
            patch.object(models, "register", return_value="done"),
            patch.object(models.asyncio, "sleep", new=AsyncMock()),
        ):
            folder = Path(d)
            await models.copy_model((None, None), folder, "demo.gguf", len(data), sha)
            self.assertEqual(offsets, [0, 1200])
            self.assertEqual((folder / "demo.gguf").read_bytes(), data)
            with self.assertRaises(web.HTTPBadRequest):
                await models.copy_model(
                    (None, None), folder, "wrong.gguf", len(data), "0" * 64
                )
            self.assertFalse((folder / "wrong.gguf").exists())


if __name__ == "__main__":
    unittest.main()
