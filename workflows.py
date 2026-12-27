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
IDEOGRAM_LORA = "qwen3vl_8b_ideogram_4.6_magic_prompt_lora_bf16.safetensors"
IDEOGRAM_VAE = "flux2-vae.safetensors"


def ideogram(text, w, h, seed, ref, magic=False):
    """Ideogram 4.6 graph, mirroring the official ComfyUI templates.
    Node ids keep the Qwen layout (3 encoder, 4 VAE, 10 DiT, 11 LoRA,
    5 text encode, 14 sampler, 15 decode, 16 save) so fingerprints, replay
    and the queue monitor keep working; 17/18/19/12/50 are sampling and
    magic prompt, 1/2/59/60/61 are the reference edit chain. With magic=False
    the prompt goes straight to the text encoder and the LoRA/MagicPrompt
    nodes are omitted, which is much faster on Apple Silicon."""

    def node(kind, **kw):
        return {"class_type": kind, "inputs": kw}

    p = {
        "3": node(
            "CLIPLoader",
            clip_name="",
            type="ideogram4",
            device="default",
        ),
        "4": node("VAELoader", vae_name=IDEOGRAM_VAE),
        "10": node("UNETLoader", unet_name="", weight_dtype="default"),
        "5": node("CLIPTextEncode", clip=["3", 0], text=text),
        "18": node("KSamplerSelect", sampler_name="euler"),
        "19": node("RandomNoise", noise_seed=seed),
        "17": node(
            "Ideogram4Scheduler",
            steps=12,
            width=w,
            height=h,
            mu=1.25,
            std=2.25,
            alpha=0.25,
        ),
        "12": node("BasicGuider", model=["10", 0]),
    }
    if magic:
        p["11"] = node(
            "LoraLoader",
            model=["10", 0],
            clip=["3", 0],
            lora_name=IDEOGRAM_LORA,
            strength_model=0.0,
            strength_clip=1.0,
        )
        p["50"] = node(
            "Ideogram46MagicPrompt",
            clip=["11", 1],
            prompt=text,
            seed=seed,
            max_length=8192,
            temperature=0.7,
            top_k=20,
            top_p=0.8,
        )
        p["5"]["inputs"]["text"] = ["50", 0]
    latent, images = ["9", 0], ["15", 0]
    if ref:
        p["1"] = node("LoadImage", image="omni-studio/" + ref)
        p["2"] = node(
            "ResizeImageMaskNode",
            input=["1", 0],
            resize_type="stretch to multiple",
            **{"resize_type.multiple": 32},
            scale_method="lanczos",
        )
        p["60"] = node("GetImageSize", image=["2", 0])
        if magic:
            p["50"]["inputs"]["images.image1"] = ["1", 0]
        p["59"] = node(
            "ReferenceMultiLatent",
            positive=["5", 0],
            vae=["4", 0],
            resolution="keep resolution",
            **{"images.image0": ["2", 0]},
        )
        p["12"]["inputs"]["conditioning"] = ["59", 0]
        latent = ["59", 2]
        p["61"] = node(
            "Ideogram46Snapback",
            image=["15", 0],
            reference=["1", 0],
            change_threshold=15.0,
            blur=8.0,
            feather=60.0,
            shade_match=True,
        )
        images = ["61", 0]
        p["17"]["inputs"]["width"] = ["60", 0]
        p["17"]["inputs"]["height"] = ["60", 1]
    else:
        p["9"] = node("EmptyFlux2LatentImage", width=w, height=h, batch_size=1)
        if magic:
            p["62"] = node("PrimitiveInt", value=w)
            p["63"] = node("PrimitiveInt", value=h)
            p["50"]["inputs"]["width"] = ["62", 0]
            p["50"]["inputs"]["height"] = ["63", 0]
        p["12"]["inputs"]["conditioning"] = ["5", 0]
    p["14"] = node(
        "SamplerCustomAdvanced",
        noise=["19", 0],
        guider=["12", 0],
        sampler=["18", 0],
        sigmas=["17", 0],
        latent_image=latent,
    )
    p["15"] = node("VAEDecode", samples=["14", 0], vae=["4", 0])
    p["16"] = node("SaveImage", images=images, filename_prefix="OmniStudio")
    return p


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
