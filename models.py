"""Local Qwen Image 2.1 checkpoint catalog. Only ComfyUI opens the weights for inference."""

import asyncio
import hashlib
import json
import os
import re
import secrets
import subprocess
import plistlib
import records
import model_hub as hub
from safetensors import safe_open
import shutil
from collections import Counter
from pathlib import Path
from urllib.parse import urljoin, urlsplit, unquote, quote

import aiohttp
import gguf
from aiohttp import web

ROOT = Path(__file__).resolve().parent
MODELS = ROOT / "ComfyUI" / "models" / "diffusion_models"
CHECKPOINTS = MODELS.parent / "checkpoints"
CATALOG = ROOT / "models.json"
SHAPES = json.loads((ROOT / "qwen21-shapes.json").read_text())
DEFAULT = json.loads((ROOT / "graph.json").read_text())["prompt"]["10"]["inputs"][
    "unet_name"
]
GIB = 1024**3
transfer = None
cancel = False
catalog = json.loads(CATALOG.read_text()) if CATALOG.exists() else {}


def check(ok, why):
    if not ok:
        raise web.HTTPBadRequest(text=why)


def inspect_file(path, suffix=None):
    if (suffix or path.suffix).lower() == ".safetensors":
        try:
            with safe_open(str(path), framework="numpy") as f:
                keys = set(f.keys())
                required = {
                    "model.diffusion_model.input_blocks.0.0.weight",
                    "first_stage_model.decoder.conv_out.weight",
                    "model.diffusion_model.out.2.weight",
                }
                check(
                    required <= keys, "Cần checkpoint SD đầy đủ cả VAE và text encoder."
                )
                shape = f.get_slice(
                    "model.diffusion_model.input_blocks.0.0.weight"
                ).get_shape()
                check(
                    shape == [320, 4, 3, 3],
                    "Chỉ hỗ trợ SD 1.5 hoặc SDXL Base tiêu chuẩn.",
                )
                if (
                    "conditioner.embedders.1.model.token_embedding.weight" in keys
                    and "conditioner.embedders.0.transformer.text_model.embeddings.token_embedding.weight"
                    in keys
                ):
                    return "SDXL"
                if (
                    "cond_stage_model.transformer.text_model.embeddings.token_embedding.weight"
                    in keys
                    and any(
                        k.endswith("attn2.to_k.weight")
                        and f.get_slice(k).get_shape()[-1] == 768
                        for k in keys
                    )
                ):
                    return "SD 1.5"
                raise web.HTTPBadRequest(text="Không nhận dạng được kiến trúc SD.")
        except web.HTTPException:
            raise
        except Exception as e:
            raise web.HTTPBadRequest(text="Checkpoint SafeTensors không hợp lệ.") from e

    try:
        reader = gguf.GGUFReader(str(path))
        arch = reader.get_field("general.architecture")
        check(
            arch and arch.contents() == "qwen_image21",
            "Sai kiến trúc. Cần GGUF Qwen Image 2.1.",
        )
        tensors = reader.tensors
        check(
            len(tensors) == len(SHAPES)
            and {t.name: t.shape.tolist() for t in tensors} == SHAPES,
            "Bộ tensor không khớp Qwen Image 2.1.",
        )
        types = Counter()
        end = 0
        for t in sorted(tensors, key=lambda t: t.data_offset):
            check(t.data_offset >= end, "Vị trí tensor không hợp lệ.")
            end = t.data_offset + t.n_bytes
            types[t.tensor_type.name] += int(t.n_elements)
        check(
            end <= path.stat().st_size and path.stat().st_size - end < 64,
            "Dung lượng GGUF không khớp.",
        )
        check(
            set(types)
            <= {"Q4_K", "Q4_0", "Q4_1", "Q5_K", "Q6_K", "Q8_0", "F16", "F32", "BF16"},
            "Kiểu lượng tử chưa hỗ trợ.",
        )
        kind = types.most_common(1)[0][0]
        check(
            kind.startswith(("Q4", "Q8")) or kind in ("BF16", "F16"),
            "Chọn GGUF Q4, Q8, BF16 hoặc F16.",
        )
        return kind
    except web.HTTPException:
        raise
    except Exception as e:
        raise web.HTTPBadRequest(
            text="GGUF bị thiếu dữ liệu hoặc sai định dạng."
        ) from e


def signature(path):
    stat = path.stat()
    return [stat.st_size, stat.st_mtime_ns, stat.st_ino]


def save():
    temp = CATALOG.with_suffix(".tmp")
    temp.write_text(json.dumps(catalog, ensure_ascii=False, indent=2))
    temp.replace(CATALOG)


def drives():
    result = {"mac": MODELS}
    for p in Path("/Volumes").iterdir():
        if p.name in ("Recovery", "Preboot", "VM", "Update") or p.is_symlink():
            continue
        try:
            if (
                p.is_mount()
                and os.access(p, os.W_OK)
                and not (p / "Image Studio").is_symlink()
            ):
                result[str(p)] = p / "Image Studio"
        except OSError:
            continue
    return result


def location(p):
    return p.parts[2] if str(p).startswith("/Volumes/") else "Mac"


def directory(m):
    return CHECKPOINTS if m["kind"] in ("SDXL", "SD 1.5") else MODELS


def source_path(m):
    return ROOT / Path(m["path"])


def volume(path):
    if not str(path).startswith("/Volumes/"):
        return None
    try:
        raw = subprocess.check_output(
            [
                "/usr/sbin/diskutil",
                "info",
                "-plist",
                str(Path("/Volumes") / path.parts[2]),
            ],
            timeout=4,
            stderr=subprocess.DEVNULL,
        )
        return plistlib.loads(raw).get("VolumeUUID")
    except Exception:
        return None


def available(entry):
    if entry.get("invalid"):
        return False
    try:
        source = source_path(entry)
        return (directory(entry) / entry["file"]).resolve(
            strict=True
        ) == source and signature(source) == entry["sig"]
    except (OSError, RuntimeError):
        return False


def register(path, name, owned, kind, default=False, *, digest=None, volume_id=None):
    key = "default" if default else secrets.token_hex(8)
    target = directory(dict(kind=kind))
    alias = (
        path
        if path.parent == target
        else target / ("studio-" + key + path.suffix.lower())
    )
    sig = signature(path)
    if alias != path:
        alias.symlink_to(path)
    catalog[key] = dict(
        file=alias.name,
        path=str(path.relative_to(ROOT) if path.is_relative_to(ROOT) else path),
        name=name,
        kind=kind,
        owned=owned,
        sig=sig,
        volume=volume(path) if digest is None else volume_id,
        sha=digest or records.digest(path),
    )
    try:
        save()
    except Exception:
        del catalog[key]
        if alias != path:
            alias.unlink(missing_ok=True)
        raise
    return key


def initialize():
    p = MODELS / DEFAULT.replace("BF16", "Q4_K_M")
    if not p.is_file():
        p = MODELS / DEFAULT
    if "default" not in catalog and p.is_file():
        register(p, "Omni v0.2", False, inspect_file(p), True)

    for m in catalog.values():
        path = source_path(m)
        if path.is_relative_to(ROOT):
            m["path"] = str(path.relative_to(ROOT))
        if available(m) and not m.get("sha"):
            m["sha"] = records.digest(path)
    save()
    reconnect()


def reconnect():
    hub.reconnect_components()
    for m in list(catalog.values()):
        if available(m) or transfer is not None:
            continue
        path = source_path(m)
        if m.get("volume"):
            for mount in Path("/Volumes").iterdir():
                if volume(mount / "x") == m["volume"]:
                    path = mount.joinpath(*path.parts[3:])
                    break
        if not path.is_file() or not m.get("sha") or path.stat().st_size != m["sig"][0]:
            continue
        if file_sha(path) != m["sha"]:
            continue
        alias = directory(m) / m["file"]
        if alias != path and alias.is_symlink() and alias.readlink() == source_path(m):
            tmp = alias.with_suffix(".renew")
            tmp.symlink_to(path)
            tmp.replace(alias)
        m.update(
            sig=signature(path),
            invalid=False,
            path=str(path.relative_to(ROOT) if path.is_relative_to(ROOT) else path),
        )
        save()


async def rescan(req):
    check(transfer is None, "Chờ hoàn tất thao tác với model.")
    await asyncio.to_thread(reconnect)
    return await listing(req)


def get_model(key):
    entry = catalog.get(key)
    check(
        entry and available(entry),
        "Model không có sẵn. Kết nối lại SSD hoặc chọn model khác.",
    )
    return entry


def install(app, jobs, lock):
    hub.install(app, jobs, lock)


def apply_profile(graph, key, fast, encoder):
    hub.apply_profile(graph, key, fast, encoder)


def style_for_graph(graph):
    file = graph.get("70", {}).get("inputs", {}).get("lora_name")
    if not file:
        return None
    return next((k for k, v in hub.extras.items() if v["file"] == file), "missing")


def quant(m):
    return "Q4_K_M" if "Q4_K_M" in m["file"] or "Q4_K_M" in m["name"] else m["kind"]


def preferred():
    return next(
        (k for k, m in catalog.items() if quant(m) == "Q4_K_M" and available(m)),
        "default",
    )


def summary():
    result = []
    for key, m in catalog.items():
        size = m["sig"][0] / GIB
        profile = hub.profile_for(key)
        weights = size
        if directory(m) == MODELS:
            for part in (
                "vae",
                profile["encoder"],
                "turbo" if profile["mode"] == "fast" else None,
            ):
                if part in hub.COMPONENTS:
                    weights += hub.COMPONENTS[part][3] / GIB
        if profile["lora"] in hub.extras:
            weights += hub.extras[profile["lora"]]["size"] / GIB
        result.append(
            dict(
                id=key,
                profile=profile,
                profileSaved=key in hub.profiles,
                drive=hub.drive_key(source_path(m)),
                movable=m["owned"] or source_path(m) == directory(m) / m["file"],
                sha=m.get("sha"),
                invalid=m.get("invalid", False),
                name=m["name"],
                kind=quant(m),
                arch=m["kind"] if directory(m) == CHECKPOINTS else "Qwen Image 2.1",
                size=round(size, 2),
                ram=round(weights, 2),
                location=location(source_path(m)),
                online=available(m),
                owned=m["owned"],
            )
        )
    return result


async def listing(req):
    places = []
    for key, path in drives().items():
        try:
            places.append(
                dict(
                    id=key,
                    label=location(path),
                    free=round(
                        shutil.disk_usage(path if key == "mac" else path.parent).free
                        / GIB,
                        1,
                    ),
                )
            )
        except OSError:
            pass
    upscale_dir = MODELS.parent / "upscale_models"
    upscale = None
    if upscale_dir.is_dir():
        for suffix in ("*.safetensors", "*.pth", "*.ckpt", "*.bin"):
            found = sorted(upscale_dir.glob(suffix))
            if found:
                upscale = found[0].name
                break
    return web.json_response(
        dict(
            preferred=preferred(),
            upscale=upscale,
            items=summary(),
            components=hub.component_list(),
            partials=[d for _, d in hub.partials().values()]
            if transfer is None
            else [],
            drives=places,
            transfer=transfer,
        ),
        headers={"Cache-Control": "no-store"},
    )


def parse_hf(url):
    parts = urlsplit(url.strip())
    check(
        parts.scheme == "https" and parts.netloc == "huggingface.co",
        "Dùng liên kết HTTPS của huggingface.co.",
    )
    bits = unquote(parts.path).strip("/").split("/")
    check(
        len(bits) >= 5
        and bits[2] in ("blob", "resolve")
        and all(re.fullmatch(r"[\w. +()-]+", x) and x not in (".", "..") for x in bits),
        "Dán liên kết đến từng file GGUF công khai trên Hugging Face.",
    )
    check(
        bits[-1].lower().endswith((".gguf", ".safetensors")),
        "Cần file .gguf hoặc .safetensors.",
    )
    return "/".join(bits[:2]), bits[3], "/".join(bits[4:])


async def hf_info(session, url):
    repo, branch, name = parse_hf(url)
    async with session.get(
        f"https://huggingface.co/api/models/{quote(repo)}/revision/{quote(branch)}?blobs=true",
        allow_redirects=False,
    ) as resp:
        check(resp.status == 200, "Không đọc được kho công khai hoặc phiên bản này.")
        data = await resp.json()
    f = next((x for x in data["siblings"] if x["rfilename"] == name), {})
    sha = f.get("lfs", {}).get("sha256")
    check(sha and f.get("size"), "Không thấy file hoặc thiếu SHA-256.")
    return (
        f"https://huggingface.co/{quote(repo)}/resolve/{data['sha']}/{quote(name)}",
        Path(name).name,
        f["size"],
        sha,
    )


async def remote(session, url, offset=0):
    for _ in range(6):
        p = urlsplit(url)
        check(
            p.scheme == "https"
            and p.hostname
            and (
                p.hostname == "huggingface.co"
                or p.hostname.endswith((".huggingface.co", ".hf.co"))
            ),
            "Máy chủ tải xuống không được hỗ trợ.",
        )
        async with session.get(
            url,
            allow_redirects=False,
            headers={"Range": f"bytes={offset}-"} if offset else {},
        ) as r:
            if r.status in (301, 302, 303, 307, 308):
                url = urljoin(url, r.headers["Location"])
                continue
            if offset and r.status == 200:
                raise RangeIgnored
            check(
                (not offset and r.status == 200)
                or (
                    offset
                    and r.status == 206
                    and r.headers.get("Content-Range", "").startswith(
                        f"bytes {offset}-"
                    )
                ),
                "Không tải được đoạn file từ Hugging Face.",
            )
            async for chunk in r.content.iter_chunked(1024**2):
                yield chunk
            return
    raise web.HTTPBadRequest(text="Liên kết chuyển hướng quá nhiều lần.")


class RangeIgnored(Exception):
    pass


def file_sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


async def copy_model(stream, folder, name, size, sha, role="model"):
    suffix = Path(name).suffix.lower()
    hub.file_bounds(role, name, size)
    folder = hub.folder_for(folder, role, suffix)
    if role in hub.COMPONENTS:
        name = hub.default_path(role).name
    folder.mkdir(exist_ok=True)
    check(not folder.is_symlink(), "Thư mục đích không hợp lệ.")
    reserve = 3 * GIB if folder.parent == MODELS.parent else 256 * 1024**2
    dest = folder / name
    check(
        not os.path.lexists(dest),
        "Tên file đã tồn tại. Dùng liên kết file hoặc đổi tên.",
    )
    if sha:
        check(re.fullmatch("[a-f0-9]{64}", sha), "SHA-256 không hợp lệ")
    temp = folder / (".studio-" + (sha or secrets.token_hex(16)) + ".part")
    check(
        not temp.is_symlink() and (not temp.exists() or temp.stat().st_nlink == 1),
        "File tạm không hợp lệ.",
    )
    offset = temp.stat().st_size if temp.exists() else 0
    check(
        shutil.disk_usage(folder).free > size - offset + reserve,
        "Không đủ chỗ. Chọn SSD khác hoặc liên kết file có sẵn.",
    )
    transfer.update(name=name, total=size, done=offset)
    keep = False
    sidecar = temp.with_suffix(".part.json")
    try:
        if sha and stream[1]:
            check(
                not sidecar.is_symlink()
                and (not sidecar.exists() or sidecar.stat().st_nlink == 1),
                "Thông tin tải dở không hợp lệ.",
            )
            sidecar.write_text(
                json.dumps(dict(url=stream[1], name=name, size=size, role=role))
            )
        for attempt in range(5):
            check(not cancel, "Đã hủy nhập model.")
            if transfer["done"] == size:
                break
            try:
                chunks = remote(*stream, transfer["done"]) if sha else stream
                with temp.open("ab") as f:
                    async for chunk in chunks:
                        check(not cancel, "Đã hủy nhập model.")
                        check(
                            transfer["done"] + len(chunk) <= size,
                            "File vượt dung lượng.",
                        )
                        await asyncio.to_thread(f.write, chunk)
                        transfer["done"] += len(chunk)
                if transfer["done"] != size:
                    raise aiohttp.ClientPayloadError("incomplete")
                break
            except RangeIgnored:
                temp.unlink(missing_ok=True)
                transfer["done"] = 0
                check(
                    shutil.disk_usage(folder).free > size + reserve,
                    "Không đủ chỗ để tải lại.",
                )
            except (aiohttp.ClientError, asyncio.TimeoutError):
                if not sha:
                    raise
                if attempt == 4:
                    keep = True
                    raise web.HTTPBadRequest(
                        text="Mạng gián đoạn. Chọn lại cùng file và ổ đĩa để tiếp tục."
                    )
                await asyncio.sleep(2**attempt)
        digest = await asyncio.to_thread(file_sha, temp)
        check(
            transfer["done"] == size and (not sha or digest == sha),
            "File tải về chưa đủ hoặc sai SHA-256.",
        )
        existing = hub.duplicate(digest)
        if existing:
            transfer["existing"] = True
            return existing
        kind = await asyncio.to_thread(hub.inspect_role, role, temp, suffix, digest)
        volume_id = await asyncio.to_thread(volume, dest)
        check(not cancel, "Đã hủy nhập model.")
        check(not os.path.lexists(dest), "Tên file đã tồn tại.")
        temp.rename(dest)
        try:
            if role == "model":
                return register(
                    dest,
                    Path(name).stem,
                    True,
                    kind,
                    digest=digest,
                    volume_id=volume_id,
                )
            return hub.install_component(role, dest, kind, digest, True, volume_id)
        except Exception:
            dest.rename(temp)
            raise
    except asyncio.CancelledError:
        keep = bool(sha)
        raise
    finally:
        if not keep or cancel:
            temp.unlink(missing_ok=True)
            sidecar.unlink(missing_ok=True)


async def add(req):
    global transfer, cancel
    check(transfer is None, "Đang nhập một model khác.")
    transfer = {"name": "Đang kiểm tra", "total": 0, "done": 0}
    cancel = False
    try:
        source = req.query.get("source")
        role = req.query.get("role", "model")
        if source == "link":
            data = await req.json()
            raw = data.get("path", "") if isinstance(data, dict) else ""
            value = raw.strip() if isinstance(raw, str) else ""
            p = Path(value).expanduser()
            check(
                p.is_absolute()
                and p.suffix.lower() in (".gguf", ".safetensors")
                and p.is_file(),
                "Không tìm thấy đường dẫn tuyệt đối đến file GGUF hoặc SafeTensors.",
            )
            p = p.resolve()
            check(p.suffix.lower() in (".gguf", ".safetensors"), "Cần file GGUF.")
            for key, m in catalog.items():
                if available(m) and p.samefile(source_path(m)):
                    return web.json_response(dict(id=key, existing=True))
            hub.file_bounds(role, p.name, p.stat().st_size)
            sig = signature(p)
            transfer.update(name=p.name, total=sig[0], done=sig[0])
            digest = await asyncio.to_thread(file_sha, p)
            existing = hub.duplicate(digest)
            if existing:
                return web.json_response(dict(id=existing, existing=True))
            kind = await asyncio.to_thread(
                hub.inspect_role, role, p, p.suffix.lower(), digest
            )
            volume_id = await asyncio.to_thread(volume, p)
            check(
                not cancel and sig == signature(p),
                "Đã hủy hoặc file thay đổi trong khi kiểm tra.",
            )
            if role == "model":
                key = register(
                    p, p.stem, False, kind, digest=digest, volume_id=volume_id
                )
            else:
                key = hub.install_component(role, p, kind, digest, False, volume_id)
        else:
            folder = drives().get(req.query.get("drive"))
            check(folder, "Ổ đĩa đã ngắt kết nối.")
            if source == "hf":
                timeout = aiohttp.ClientTimeout(
                    total=None, sock_connect=20, sock_read=90
                )
                async with aiohttp.ClientSession(
                    timeout=timeout,
                    auto_decompress=False,
                    headers={"Accept-Encoding": "identity"},
                ) as session:
                    data = await req.json()
                    raw_url = data.get("url", "") if isinstance(data, dict) else ""
                    url, name, size, sha = (
                        hub.reserved(role)
                        if role in hub.COMPONENTS
                        else await hf_info(session, raw_url if isinstance(raw_url, str) else "")
                    )
                    existing = hub.duplicate(sha)
                    if existing:
                        return web.json_response(dict(id=existing, existing=True))
                    key = await copy_model(
                        (session, url), folder, name, size, sha, role
                    )
            else:
                check(
                    source == "file" and req.content_type == "application/octet-stream",
                    "Không nhận được file.",
                )
                key = await copy_model(
                    req.content.iter_chunked(1024**2),
                    folder,
                    req.query.get("name", ""),
                    req.content_length,
                    None,
                    role,
                )
        return web.json_response(dict(id=key, existing=transfer.get("existing", False)))
    except (
        OSError,
        aiohttp.ClientError,
        asyncio.TimeoutError,
        ValueError,
        KeyError,
    ) as e:
        raise web.HTTPBadRequest(
            text="Không thể đọc hoặc ghi model. Kiểm tra ổ đĩa, quyền truy cập và kết nối."
        ) from e
    finally:
        transfer = None


async def abort(req):
    global cancel
    cancel = True
    return web.json_response({})


async def remove(key):
    check(transfer is None, "Chờ hoàn tất thao tác với model.")
    check(key != "default" and key in catalog, "Giữ lại model gốc để dự phòng.")
    m = catalog[key]
    file = source_path(m)
    alias = directory(m) / m["file"]
    if m["owned"]:
        check(available(m), "Kết nối đúng ổ đĩa và kiểm tra file trước khi xóa.")
        proc = await asyncio.create_subprocess_exec("/usr/bin/trash", str(file))
        check(await proc.wait() == 0, "Không chuyển được vào Thùng rác.")
    if alias != file and alias.is_symlink() and alias.readlink() == file:
        alias.unlink()
    del catalog[key]
    if hub.profiles.pop(key, None) is not None:
        hub.persist()
    save()
    return web.json_response({})
