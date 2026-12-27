"""Download only verified Qwen assets. Reuse files on subsequent installs."""

from pathlib import Path
import hashlib
import subprocess
import sys
import shutil

root = Path(__file__).resolve().parents[1] / "ComfyUI/models"
omni = "chatrlabs/Qwen-Image-2.1-Uncensored-Omni-Quantized/resolve/d0d74a2c0c902631e0865fc589d8ee4a6d52231a/omni_v0.2/"
qwen = "Comfy-Org/Qwen-Image-2.1/resolve/aacf31a6d48e707f352ecba714cee0680da3479b/"
encoders = {
    "INT8": (
        "qwen3vl_8b_int8_convrot.safetensors",
        9350798360,
        "8bfd0f6e12abf2d2d697ecc888e5e90b0d6741d6708f05799f53afa560452e8f",
    ),
    "BF16": (
        "qwen3vl_8b_bf16.safetensors",
        17534334616,
        "68bdc82bc1b66851162ae656225e7e2068166b603db19bd5d5a3b90eb12669a9",
    ),
}
upscale = (
    "upscale_models",
    "lokCX/4x-Ultrasharp/resolve/main/",
    "4x-UltraSharp.pth",
    66961958,
    "a5812231fc936b42af08a5edba784195495d303d5b3248c24489ef0c4021fe01",
)
ideogram_mirror = "visualbruno/Ideogram-4.6-dev-Comfy/resolve/main/"
ideogram = [
    (
        "diffusion_models",
        ideogram_mirror,
        "ideogram_4.6_int8_convrot.safetensors",
        9588217306,
        "065b12b2ccd96cf7a79a89d8bb8bd932e7fd756b24ed249c980d1a712042d5af",
    ),
    (
        "vae",
        "HuginnAI/Ideogram-4.6-dev-Comfy/resolve/main/vae/",
        "flux2-vae.safetensors",
        336211292,
        "868fe7b343cc8f3a19dbcfcafbc3d5f888802be3f89bd81b65b3621a066ce8f3",
    ),
    (
        "loras",
        ideogram_mirror,
        "qwen3vl_8b_ideogram_4.6_magic_prompt_lora_bf16.safetensors",
        840052936,
        "6619532aa6cd3ee869a5efeb7f808b35fbdf48c0e96e52bcba24fdcedf2670c0",
    ),
]
assets = [
    (
        "diffusion_models",
        omni,
        "qwen-image-2.1-omni-v0.2-Q4_K_M.gguf",
        4474346272,
        "aa9d9039e239e5a0d81e5660e1bc4374cc01f65a7fdcec96388b170d48e96a03",
    ),
    (
        "loras",
        omni,
        "chatrlabs-omni-turbo-v0.2-8step-fp32.safetensors",
        671150696,
        "cc3ede9ea9c73f37c599a1de3f19406c5a243ea0646a5efe7123d5ae8e8c2aa4",
    ),
    (
        "vae",
        qwen + "vae/",
        "qwen_image_2.1_vae_bf16.safetensors",
        675509688,
        "bb21f7473051e1ac368515dd3f2e15cd44d7a11748ee8823e1ddca3e4876b7c9",
    ),
    (
        "text_encoders",
        qwen + "text_encoders/",
        *encoders[sys.argv[1] if sys.argv[1] in encoders else "INT8"],
    ),
]
if "upscale" in sys.argv[1:]:
    assets.append(upscale)
if "ideogram" in sys.argv[1:]:
    assets += ideogram
if sys.argv[1:] == ["upscale"]:
    assets = [upscale]
for folder, base, name, size, sha in assets:
    dest = root / folder / name
    dest.parent.mkdir(exist_ok=True, parents=True)
    part = dest.with_name(name + ".part")
    source = dest if dest.exists() else part
    print(name, flush=True)
    if source == part and (not part.exists() or part.stat().st_size < size):
        if (
            shutil.disk_usage(root).free
            < size - (part.stat().st_size if part.exists() else 0) + 3 * 2**30
        ):
            sys.exit("Không đủ dung lượng trống để tải " + name)
        subprocess.run(
            [
                "curl",
                "-fL",
                "--retry",
                "4",
                "-C",
                "-",
                "-o",
                str(part),
                "https://huggingface.co/" + base + name,
            ],
            check=True,
        )
    with source.open("rb") as f:
        if (
            source.stat().st_size != size
            or hashlib.file_digest(f, "sha256").hexdigest() != sha
        ):
            sys.exit(
                f"Sai kích thước hoặc SHA-256. Di chuyển file này rồi thử lại {source}"
            )
    if source == part:
        part.rename(dest)
    if dest.suffix == ".pth":
        converted = dest.with_suffix(".safetensors")
        if not converted.exists():
            # torch.load(weights_only=True) cannot open legacy pickle .pth
            # checkpoints on current torch; safetensors is the portable form.
            import torch
            from safetensors.torch import save_file

            state = torch.load(dest, map_location="cpu", weights_only=False)
            state = {
                k: v.contiguous()
                for k, v in (state.items() if isinstance(state, dict) else state)
            }
            save_file(state, str(converted))
        dest.unlink()
