from pathlib import Path
import copy
import json
import hashlib
import records
import models
from aiohttp import web

ENCODERS = {
    "BF16": "qwen3vl_8b_bf16.safetensors",
    "INT8": "qwen3vl_8b_int8_convrot.safetensors",
}


def standard(model, text, negative, seed, fast, w, h, ref):
    if model["kind"] == "SD 1.5":
        w, h = round(w / 16) * 8, round(h / 16) * 8

    def node(kind, **kw):
        return {"class_type": kind, "inputs": kw}

    p = {
        "10": node("CheckpointLoaderSimple", ckpt_name=model["file"]),
        "5": node("CLIPTextEncode", clip=["10", 1], text=text),
        "6": node("CLIPTextEncode", clip=["10", 1], text=negative),
        "9": node("EmptyLatentImage", width=w, height=h, batch_size=1),
        "14": node(
            "KSampler",
            model=["10", 0],
            positive=["5", 0],
            negative=["6", 0],
            latent_image=["9", 0],
            seed=seed,
            steps=20 if fast else 35,
            cfg=6.5,
            sampler_name="euler",
            scheduler="normal",
            denoise=0.7 if ref else 1.0,
        ),
        "15": node("VAEDecode", samples=["14", 0], vae=["10", 2]),
        "16": node("SaveImage", images=["15", 0], filename_prefix="OmniStudio"),
    }
    if ref:
        p["1"] = node("LoadImage", image="omni-studio/" + ref)
        p["2"] = node(
            "ImageScale",
            image=["1", 0],
            upscale_method="lanczos",
            width=w,
            height=h,
            crop="center",
        )
        p["9"] = node("VAEEncode", pixels=["2", 0], vae=["10", 2])
    return p, w, h


def fingerprints(p, model):
    files = {"model": model["sha"]}
    if "3" in p:
        for k, folder, field in [
            ("3", "text_encoders", "clip_name"),
            ("4", "vae", "vae_name"),
            ("11", "loras", "lora_name"),
        ]:
            if k in p:
                path = models.MODELS.parent / folder / p[k]["inputs"][field]
                models.check(path.is_file(), f"Thiếu {path.name}")
                files[folder] = records.digest(path)
    if "70" in p:
        style = models.MODELS.parent / "loras" / p["70"]["inputs"]["lora_name"]
        models.check(style.is_file(), f"Thiếu {style.name}")
        files["style_lora"] = records.digest(style)
    # Mask, outpaint canvas and all additional references must survive replay.
    for key, node in p.items():
        if node["class_type"] not in ("LoadImage", "LoadImageMask"):
            continue
        path = records.INPUT / Path(node["inputs"]["image"]).name
        models.check(path.is_file(), "Ảnh tham chiếu hoặc mặt nạ không còn.")
        files["ref" if key == "1" else "ref_" + key] = records.digest(path)
    files["graph"] = hashlib.sha256(json.dumps(p, sort_keys=True).encode()).hexdigest()
    return files


def replay(j, model):
    p = copy.deepcopy(j["workflow"])
    if j.get("ref"):
        p["1"]["inputs"]["image"] = "omni-studio/" + j["ref"]
    if "3" in p:
        p["10"]["inputs"]["unet_name"] = model["file"]
    else:
        p["10"]["inputs"]["ckpt_name"] = model["file"]
    return p


def verify(previous, hashes):
    if any(hashes.get(k) != v for k, v in previous.items() if k != "graph"):
        raise web.HTTPConflict(
            text="Model, encoder, LoRA, VAE hoặc ảnh gốc đã thay đổi."
        )
