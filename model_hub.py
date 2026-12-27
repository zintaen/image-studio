"""Verified components, model profiles and storage operations for Image Studio."""

import asyncio
from contextlib import asynccontextmanager
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import struct

import aiohttp
from aiohttp import web
from safetensors import safe_open

import models as m

SHEET = Path(__file__).resolve().parent / "model_assets.json"
OMNI = "https://huggingface.co/chatrlabs/Qwen-Image-2.1-Uncensored-Omni-Quantized/resolve/d0d74a2c0c902631e0865fc589d8ee4a6d52231a/omni_v0.2/"
QWEN = "https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/aacf31a6d48e707f352ecba714cee0680da3479b/"
ARCH = "Qwen Image 2.1"
IDEO = "Ideogram 4.6"
IDEO_MIRROR = "https://huggingface.co/visualbruno/Ideogram-4.6-dev-Comfy/resolve/main/"
IDEO_VAE = "https://huggingface.co/HuginnAI/Ideogram-4.6-dev-Comfy/resolve/main/vae/flux2-vae.safetensors"
SD = ("SD 1.5", "SDXL")
ARCHES = {"ideogram": IDEO, "ideogram-vae": IDEO, "ideogram-magic": IDEO}
PART = re.compile(r"\.studio-([0-9a-f]{64}|[0-9a-f]{32})\.part")
COMPONENTS = {
    "INT8": (
        "text_encoders",
        "Qwen3-VL 8B · INT8",
        QWEN + "text_encoders/qwen3vl_8b_int8_convrot.safetensors",
        9350798360,
        "8bfd0f6e12abf2d2d697ecc888e5e90b0d6741d6708f05799f53afa560452e8f",
    ),
    "BF16": (
        "text_encoders",
        "Qwen3-VL 8B · BF16",
        QWEN + "text_encoders/qwen3vl_8b_bf16.safetensors",
        17534334616,
        "68bdc82bc1b66851162ae656225e7e2068166b603db19bd5d5a3b90eb12669a9",
    ),
    "vae": (
        "vae",
        "VAE · Qwen 2.1",
        QWEN + "vae/qwen_image_2.1_vae_bf16.safetensors",
        675509688,
        "bb21f7473051e1ac368515dd3f2e15cd44d7a11748ee8823e1ddca3e4876b7c9",
    ),
    "turbo": (
        "loras",
        "LoRA · Omni Turbo 8 bước",
        OMNI + "chatrlabs-omni-turbo-v0.2-8step-fp32.safetensors",
        671150696,
        "cc3ede9ea9c73f37c599a1de3f19406c5a243ea0646a5efe7123d5ae8e8c2aa4",
    ),
    "ideogram": (
        "diffusion_models",
        "Model diffusion · Ideogram 4.6 INT8",
        IDEO_MIRROR + "ideogram_4.6_int8_convrot.safetensors",
        9588217306,
        "065b12b2ccd96cf7a79a89d8bb8bd932e7fd756b24ed249c980d1a712042d5af",
    ),
    "ideogram-vae": (
        "vae",
        "VAE · Ideogram 4.6 (FLUX.2)",
        IDEO_VAE,
        336211292,
        "868fe7b343cc8f3a19dbcfcafbc3d5f888802be3f89bd81b65b3621a066ce8f3",
    ),
    "ideogram-magic": (
        "loras",
        "LoRA · Magic Prompt Ideogram 4.6",
        IDEO_MIRROR + "qwen3vl_8b_ideogram_4.6_magic_prompt_lora_bf16.safetensors",
        840052936,
        "6619532aa6cd3ee869a5efeb7f808b35fbdf48c0e96e52bcba24fdcedf2670c0",
    ),
}
META = (
    json.loads(SHEET.read_text())
    if SHEET.exists()
    else {"profiles": {}, "components": {}}
)
profiles = META["profiles"]
extras = META["components"]


def persist():
    tmp = SHEET.with_suffix(".tmp")
    tmp.write_text(json.dumps(META, ensure_ascii=False, indent=2))
    tmp.replace(SHEET)


def storage_path(path):
    return str(path.relative_to(m.ROOT) if path.is_relative_to(m.ROOT) else path)


def default_path(key):
    folder, _, url, _, _ = COMPONENTS[key]
    return m.MODELS.parent / folder / Path(url).name


def component(key):
    if key in extras:
        return extras[key]
    m.check(key in COMPONENTS, "Không tìm thấy thành phần.")
    folder, name, url, size, sha = COMPONENTS[key]
    alias = default_path(key)
    return dict(
        file=alias.name,
        folder=folder,
        name=name,
        size=size,
        sha=sha,
        arch=ARCHES.get(key, ARCH),
        path=storage_path(alias.resolve()),
        owned=not alias.is_symlink(),
    )


def local_alias(row):
    return m.MODELS.parent / row["folder"] / row["file"]


def present(row):
    try:
        alias = local_alias(row)
        source = m.source_path(row)
        return (
            alias.resolve(strict=True) == source
            and source.is_file()
            and source.stat().st_size == row["size"]
            and ("sig" not in row or m.signature(source) == row["sig"])
            and not row.get("invalid")
        )
    except (OSError, RuntimeError):
        return False


def component_list():
    result = []
    for key in dict.fromkeys([*COMPONENTS, *extras]):
        row = component(key)
        alias = local_alias(row)
        exists = os.path.lexists(alias)
        online = present(row)
        result.append(
            dict(
                id=key,
                name=row["name"],
                arch=row["arch"],
                category=row["folder"],
                size=round(row["size"] / m.GIB, 3),
                bytes=row["size"],
                sha=row["sha"],
                online=online,
                verified=online and "sig" in row,
                custom=key not in COMPONENTS,
                installed=exists or key in extras,
                owned=row["owned"],
                filename=row["file"],
                issue=""
                if online
                else (
                    "Chưa cài"
                    if not exists
                    else "Cần kiểm tra file"
                ),
            )
        )
    return result


def check_lora(path):
    """Accept only paired low-rank adapters whose architecture can be identified."""
    try:
        with safe_open(str(path), framework="numpy") as f:
            keys = set(f.keys())
            kinds = set()
            count = 0
            for k in keys:
                for down, up in [
                    (".lora.down.weight", ".lora.up.weight"),
                    (".lora_down.weight", ".lora_up.weight"),
                    (".lora_A.weight", ".lora_B.weight"),
                ]:
                    if k.endswith(down):
                        break
                else:
                    continue
                root = k[: -len(down)]
                pair = root + up
                m.check(pair in keys, "Thiếu cặp trọng số LoRA.")
                a = f.get_slice(k).get_shape()
                b = f.get_slice(pair).get_shape()
                m.check(
                    len(a) >= 2 and len(b) >= 2 and a[0] == b[1] and a[0] > 0,
                    "Chiều LoRA không hợp lệ.",
                )
                name = (
                    root.removeprefix("transformer.").removeprefix("diffusion_model.")
                    + ".weight"
                )
                if name in m.SHAPES:
                    m.check(
                        len(a) == len(b) == 2 and m.SHAPES[name] == [a[1], b[0]],
                        "LoRA không khớp Qwen Image 2.1.",
                    )
                    kinds.add(ARCH)
                elif root.startswith(("lora_unet_", "diffusion_model.")):
                    if root.endswith(
                        ("attn2_to_k", "attn2_to_v", "attn2.to_k", "attn2.to_v")
                    ):
                        kinds.add({768: "SD 1.5", 2048: "SDXL"}.get(a[1], "unknown"))
                else:
                    raise web.HTTPBadRequest(
                        text="Chỉ hỗ trợ LoRA cho model chính. Không hỗ trợ LoRA kèm text encoder."
                    )
                count += 1
            m.check(
                count and len(kinds) == 1 and "unknown" not in kinds,
                "Không nhận dạng được LoRA Qwen 2.1, SDXL hoặc SD 1.5.",
            )
            return kinds.pop()
    except web.HTTPException:
        raise
    except Exception as exc:
        raise web.HTTPBadRequest(text="Không đọc được LoRA SafeTensors.") from exc


def profile_for(key):
    entry = m.catalog[key]
    sd = entry["kind"] in SD
    ideo = m.arch_of(entry) == IDEO
    result = dict(
        mode="fast"
        if sd or (not ideo and present(component("turbo")))
        else "quality",
        ratio="1:1",
        encoder="Built-in"
        if sd
        else ("INT8" if present(component("INT8")) else "BF16"),
        lora="",
        strength=0.75,
    )
    result.update(profiles.get(key, {}))
    return result


def validate_profile(key, profile):
    row = m.get_model(key)
    sd = row["kind"] in SD
    ideo = m.arch_of(row) == IDEO
    if not sd:
        encoder = profile["encoder"]
        m.check(
            encoder in ("INT8", "BF16") and present(component(encoder)),
            "Thiếu bộ mã hóa văn bản. Mở Model để cài hoặc đổi encoder.",
        )
        if ideo:
            m.check(
                present(component("ideogram-vae")),
                "Thiếu VAE Ideogram 4.6. Mở Model để cài.",
            )
            m.check(
                present(component("ideogram-magic")),
                "Thiếu LoRA Magic Prompt. Mở Model để cài.",
            )
        else:
            m.check(present(component("vae")), "Thiếu VAE Qwen 2.1. Mở Model để khôi phục.")
        if profile["mode"] == "fast" and not ideo:
            m.check(
                present(component("turbo")),
                "Thiếu LoRA Turbo. Chọn Chất lượng hoặc cài lại LoRA.",
            )
        if ideo:
            m.check(profile["mode"] == "quality", "Ideogram 4.6 chạy 12 bước cố định.")
    else:
        m.check(
            profile["encoder"] == "Built-in", "Checkpoint SD dùng bộ mã hóa tích hợp."
        )
    m.check(
        profile["mode"] in ("fast", "quality")
        and profile["ratio"] in ("1:1", "4:5", "5:4", "9:16", "16:9"),
        "Chế độ hoặc tỉ lệ chưa hỗ trợ.",
    )
    m.check(
        isinstance(profile["strength"], (int, float))
        and 0 <= profile["strength"] <= 1.5,
        "Chọn cường độ LoRA từ 0 đến 1,5.",
    )
    if profile["lora"]:
        adapter = extras.get(profile["lora"])
        m.check(
            adapter
            and profile["lora"] not in COMPONENTS
            and adapter["arch"] == m.arch_of(row)
            and present(adapter),
            "LoRA không tương thích hoặc đã ngắt kết nối.",
        )


def apply_profile(graph, key, fast, encoder):
    profile = profile_for(key)
    profile.update(mode="fast" if fast else "quality", encoder=encoder)
    validate_profile(key, profile)
    if not profile["lora"] or not profile["strength"]:
        return
    adapter = extras[profile["lora"]]
    mode = "LoraLoaderBypassModelOnly" if "3" in graph else "LoraLoaderModelOnly"
    target = graph["12" if "3" in graph else "14"]["inputs"]
    graph["70"] = dict(
        class_type=mode,
        inputs=dict(
            model=target["model"],
            lora_name=adapter["file"],
            strength_model=profile["strength"],
        ),
    )
    target["model"] = ["70", 0]


def duplicate(sha):
    for key, row in m.catalog.items():
        if row.get("sha") == sha and m.available(row):
            return key
    for key, row in extras.items():
        if row.get("sha") == sha and present(row):
            return key
    for key, (_, _, _, _, digest) in COMPONENTS.items():
        if sha == digest and present(component(key)):
            return key
    return None


def install_component(role, path, arch, sha, owned):
    key = role if role in COMPONENTS else "style-" + secrets.token_hex(8)
    if role in COMPONENTS:
        folder, name, _, size, expected = COMPONENTS[role]
        m.check(
            sha == expected and path.stat().st_size == size,
            "Thành phần không khớp SHA-256 của phiên bản chính thức.",
        )
        alias = default_path(key)
    else:
        folder, name, size = "loras", path.stem, path.stat().st_size
        alias = (
            path
            if path.parent == m.MODELS.parent / folder
            else m.MODELS.parent / folder / (key + ".safetensors")
        )
    alias.parent.mkdir(exist_ok=True)
    if path != alias:
        m.check(not os.path.lexists(alias), "Tên thành phần đã tồn tại.")
        alias.symlink_to(path)
    old = extras.get(key)
    try:
        extras[key] = dict(
            file=alias.name,
            folder=folder,
            path=storage_path(path),
            name=name,
            size=size,
            owned=owned,
            arch=arch,
            sha=sha,
            sig=m.signature(path),
        )
        persist()
    except Exception:
        if old:
            extras[key] = old
        else:
            extras.pop(key, None)
        if alias != path:
            alias.unlink(missing_ok=True)
        raise
    return key


def entity(key):
    if key in m.catalog:
        row = m.catalog[key]
        return row, m.directory(row) / row["file"], m.available(row)
    row = component(key)
    return row, local_alias(row), present(row)


def save_entity(key, row):
    store = m.catalog if key in m.catalog else extras
    old = store.get(key)
    store[key] = row
    try:
        if store is extras:
            persist()
        else:
            m.save()
    except Exception:
        if old is not None:
            store[key] = old
        else:
            store.pop(key, None)
        raise


def reconnect_components():
    for key, row in list(extras.items()):
        if present(row) or m.transfer is not None:
            continue
        path = m.source_path(row)
        alias = local_alias(row)
        if not path.is_file() or path.stat().st_size != row["size"]:
            continue
        if m.file_sha(path) != row["sha"]:
            continue
        if (
            path != alias
            and alias.is_symlink()
            and alias.readlink() == m.source_path(row)
        ):
            replace_link(alias, path)
        save_entity(
            key,
            dict(row, sig=m.signature(path), path=storage_path(path), invalid=False),
        )


def replace_link(alias, path):
    tmp = alias.with_name(".studio-" + secrets.token_hex(8) + ".link")
    tmp.symlink_to(path)
    try:
        tmp.replace(alias)
    finally:
        tmp.unlink(missing_ok=True)


async def verify(key):
    row, alias, _ = entity(key)
    path = m.source_path(row)
    m.check(
        path.is_file() and alias.resolve(strict=True) == path,
        "Không đọc được file tại vị trí đã đăng ký.",
    )
    sig = m.signature(path)
    m.transfer.update(name=path.name, total=sig[0], done=sig[0])
    digest = await asyncio.to_thread(m.file_sha, path)
    m.check(
        not m.cancel and sig == m.signature(path), "File thay đổi trong khi xác minh."
    )
    invalid = digest != row["sha"]
    updated = dict(row, invalid=invalid)
    if not invalid:
        updated["sig"] = sig
    save_entity(key, updated)
    m.check(not invalid, "Sai SHA-256. Studio đã ngừng dùng file này.")
    return "SHA-256 khớp với bản đã đăng ký."


async def remove_component(key):
    row = component(key)
    alias = local_alias(row)
    path = m.source_path(row)
    if row["owned"]:
        m.check(
            path.is_file() and alias.resolve() == path,
            "Kiểm tra file trước khi xóa.",
        )
        if "sig" in row:
            m.check(
                m.signature(path) == row["sig"],
                "File đã thay đổi. Kiểm tra SHA-256 trước khi xóa.",
            )
        await trash(path)
    if alias != path and alias.is_symlink() and alias.readlink() == path:
        alias.unlink()
    extras.pop(key, None)
    for profile in profiles.values():
        if profile.get("lora") == key:
            profile["lora"] = ""
    persist()
    return (
        "Đã chuyển vào Thùng rác."
        if row["owned"]
        else "Đã gỡ liên kết, giữ nguyên file gốc."
    )


async def trash(path):
    p = await asyncio.create_subprocess_exec("/usr/bin/trash", str(path))
    m.check(
        (await p.wait()) == 0 and not path.exists(), "Không thể chuyển vào Thùng rác."
    )


def partials():
    rows = {}
    for folder in [
        m.MODELS.parent / f
        for f in ("diffusion_models", "text_encoders", "vae", "loras", "checkpoints")
    ]:
        if not folder.is_dir() or folder.is_symlink():
            continue
        for path in folder.glob(".studio-*.part"):
            if not PART.fullmatch(path.name) or path.is_symlink() or not path.is_file():
                continue
            meta = path.with_suffix(".part.json")
            info = {}
            try:
                if (
                    meta.is_file()
                    and not meta.is_symlink()
                    and meta.stat().st_size < 8192
                ):
                    info = json.loads(meta.read_text())
                    if not isinstance(info, dict) or not isinstance(
                        info.get("url"), str
                    ):
                        info = {}
            except (OSError, ValueError):
                pass
            id = m.hashlib.sha256(str(path).encode()).hexdigest()[:24]
            rows[id] = (
                path,
                dict(
                    id=id,
                    name=info.get("name") or path.name,
                    bytes=path.stat().st_size,
                    total=info.get("size"),
                    url=info.get("url"),
                    role=info.get("role", "model"),
                ),
            )
    return rows


def reserved(role):
    if role in COMPONENTS:
        folder, name, url, size, sha = COMPONENTS[role]
        return url, Path(url).name, size, sha
    raise web.HTTPBadRequest(text="Không nhận diện được thành phần.")


def folder_for(folder, role, suffix):
    if folder != m.MODELS:
        return folder
    if role in COMPONENTS:
        return m.MODELS.parent / COMPONENTS[role][0]
    if role == "style":
        return m.MODELS.parent / "loras"
    return m.CHECKPOINTS if suffix == ".safetensors" else folder


def file_bounds(role, name, size):
    suffix = Path(name).suffix.lower()
    m.check(
        Path(name).name == name
        and suffix in (".gguf", ".safetensors")
        and len(name.encode()) < 220,
        "Tên file không hợp lệ.",
    )
    if role == "model":
        m.check(
            size and m.GIB < size < 17 * m.GIB, "Dung lượng không phù hợp checkpoint."
        )
    elif role == "style":
        m.check(
            suffix == ".safetensors" and size and 0 < size < 4 * m.GIB,
            "LoRA cần SafeTensors dưới 4 GiB.",
        )
    else:
        m.check(
            role in COMPONENTS
            and size == COMPONENTS[role][3]
            and suffix == ".safetensors",
            "Dung lượng không khớp với thành phần chính thức.",
        )


def inspect_role(role, path, suffix, sha):
    if role == "model":
        return m.inspect_file(path, suffix)
    if role == "style":
        m.check(
            sha != COMPONENTS["turbo"][4], "Dùng mục LoRA Turbo để cài phiên bản Nhanh."
        )
        return check_lora(path)
    m.check(
        role in COMPONENTS and sha == COMPONENTS[role][4], "Sai SHA-256 của thành phần."
    )
    return ARCHES.get(role, ARCH)


async def preflight(req):
    role = req.query.get("role", "model")
    source = req.query.get("source")
    data = await req.json()
    if not isinstance(data, dict):
        raise web.HTTPBadRequest(text="Yêu cầu không hợp lệ.")
    if source == "link":
        path = Path(data.get("path", "")).expanduser()
        m.check(path.is_absolute() and path.is_file(), "Cần đường dẫn file tuyệt đối.")
        path = path.resolve()
        name, size = path.name, path.stat().st_size
        file_bounds(role, name, size)
        digest = await asyncio.to_thread(m.file_sha, path)
        arch = await asyncio.to_thread(
            inspect_role, role, path, path.suffix.lower(), digest
        )
        return web.json_response(
            dict(
                size=size, name=name, arch=arch, sha=digest, existing=duplicate(digest)
            )
        )
    if source == "hf":
        async with aiohttp.ClientSession(
            timeout=aiohttp.ClientTimeout(total=30),
            auto_decompress=False,
            headers={"Accept-Encoding": "identity"},
        ) as session:
            url, name, size, digest = (
                reserved(role)
                if role in COMPONENTS
                else await m.hf_info(session, data["url"])
            )
            file_bounds(role, name, size)
            existing = duplicate(digest)
            if existing:
                return web.json_response(dict(size=size, name=name, existing=existing))
            arch = (
                ARCHES.get(role, ARCH)
                if role in COMPONENTS
                else await remote_arch(session, url, name, role)
            )
    elif source == "file":
        name, size = data["name"], data["size"]
        file_bounds(role, name, size)
        arch = "Xác minh sau khi nhập"
        digest = None
    else:
        raise web.HTTPBadRequest(text="Chọn nguồn model.")
    dest = folder_for(m.MODELS, role, Path(name).suffix.lower())
    m.check(
        not os.path.lexists(dest / name),
        "Tên file đã có. Dùng liên kết hoặc chọn file khác.",
    )
    partial = dest / (".studio-" + str(digest) + ".part")
    offset = (
        partial.stat().st_size
        if digest and partial.is_file() and not partial.is_symlink()
        else 0
    )
    reserve = 3 * m.GIB
    m.check(
        shutil.disk_usage(dest if dest.exists() else dest.parent).free
        > size - offset + reserve,
        "Không đủ chỗ trống kể cả phần dự phòng.",
    )
    return web.json_response(
        dict(size=size, name=name, arch=arch, sha=digest, offset=offset)
    )


async def remote_arch(session, url, name, role):
    """Probe a bounded prefix. Full tensor compatibility is enforced before adoption."""
    prefix = bytearray()
    async for chunk in m.remote(session, url, 0):
        prefix.extend(chunk)
        if name.endswith(".gguf"):
            m.check(prefix[:4] == b"GGUF" or len(prefix) < 4, "Sai định dạng GGUF.")
            if len(prefix) >= 24 and b"general.architecture" in prefix:
                pos = prefix.index(b"general.architecture") + len(
                    "general.architecture"
                )
                if len(prefix) >= pos + 24:
                    m.check(
                        prefix[pos : pos + 12] == struct.pack("<IQ", 8, 12)
                        and prefix[pos + 12 : pos + 24] == b"qwen_image21",
                        "File không phải Qwen Image 2.1.",
                    )
                    return ARCH
        elif len(prefix) >= 8:
            n = struct.unpack("<Q", prefix[:8])[0]
            m.check(0 < n <= 8 * 1024**2, "Không đọc được header SafeTensors.")
            if len(prefix) >= 8 + n:
                keys = json.loads(prefix[8 : 8 + n])
                if role == "style":
                    m.check(
                        any("lora" in k.lower() for k in keys if k != "__metadata__"),
                        "Không nhận diện được LoRA.",
                    )
                    return "LoRA · sẽ kiểm tra đầy đủ khi nhập"
                if "embed_image_indicator.weight" in keys:
                    m.check(
                        "final_layer.linear.weight" in keys
                        and "ref_latent_proj.weight" in keys,
                        "Checkpoint Ideogram không đầy đủ.",
                    )
                    return IDEO
                m.check(
                    "first_stage_model.decoder.conv_out.weight" in keys
                    and "model.diffusion_model.input_blocks.0.0.weight" in keys,
                    "Checkpoint không đầy đủ.",
                )
                if "conditioner.embedders.1.model.token_embedding.weight" in keys:
                    return "SDXL"
                m.check(
                    "cond_stage_model.transformer.text_model.embeddings.token_embedding.weight"
                    in keys,
                    "Không nhận diện được checkpoint SD.",
                )
                return "SD · sẽ kiểm tra đầy đủ khi nhập"
        if len(prefix) > 8 * 1024**2:
            break
    raise web.HTTPBadRequest(
        text="Không đọc được thông tin kiến trúc. Dùng file cục bộ để kiểm tra đầy đủ."
    )


@asynccontextmanager
async def operation():
    if m.transfer is not None:
        raise web.HTTPConflict(text="Đang thao tác với model khác.")
    m.cancel = False
    m.transfer = dict(name="Đang kiểm tra", done=0, total=0)
    try:
        yield
    except (
        ValueError,
        OSError,
        KeyError,
        TypeError,
        aiohttp.ClientError,
        asyncio.TimeoutError,
    ) as exc:
        raise web.HTTPBadRequest(
            text="Không đọc được file hoặc nguồn tải. Kiểm tra kết nối và quyền truy cập."
        ) from exc
    finally:
        m.transfer = None


def install(app, jobs, lock):
    async def inspect(req):
        async with operation():
            return await preflight(req)

    async def action(req):
        async with operation():
            body = await req.json()
            key = body["id"]
            verb = req.match_info["action"]
            if verb == "verify":
                return web.json_response({"message": await verify(key)})
            if verb == "profile":
                profile = {
                    k: body[k] for k in ("mode", "ratio", "encoder", "lora", "strength")
                }
                validate_profile(key, profile)
                profiles[key] = profile
                persist()
                return web.json_response(dict(message="Đã lưu cấu hình mặc định."))
            if verb == "discard":
                entry = partials().get(key)
                m.check(entry, "Không tìm thấy file tạm.")
                await trash(entry[0])
                entry[0].with_suffix(".part.json").unlink(missing_ok=True)
                return web.json_response(
                    dict(message="File tạm đã chuyển vào Thùng rác.")
                )
            async with lock:
                m.check(
                    not any(
                        j["status"] in ("running", "in_progress", "pending", "queued")
                        for j in jobs.values()
                    ),
                    "Chờ hàng đợi trống trước khi thay đổi vị trí model.",
                )
                async with aiohttp.ClientSession(
                    timeout=aiohttp.ClientTimeout(total=5)
                ) as client:
                    async with client.get("http://127.0.0.1:8188/api/queue") as r:
                        r.raise_for_status()
                        queue = await r.json()
                        m.check(
                            queue and not any(queue.values()),
                            "ComfyUI đang dùng model.",
                        )
                    async with client.post(
                        "http://127.0.0.1:8188/api/free",
                        json={"unload_models": True, "free_memory": True},
                    ) as r:
                        r.raise_for_status()
                message = await remove_component(key)
                return web.json_response(dict(message=message))

    app.add_routes(
        [
            web.post("/models/preflight", inspect),
            web.post("/models/{action:verify|profile|discard|detach}", action),
        ]
    )
