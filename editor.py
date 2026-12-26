"""Local editor: reference tools, masked ComfyUI sampling and macOS Vision."""

import asyncio
from io import BytesIO
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import uuid

from aiohttp import web
from PIL import Image, ImageChops, ImageFilter, ImageOps, ImageDraw

import records

MAX_PIXELS = 32_000_000
MAX_FILE = 15 * 1024 * 1024
OPERATIONS = {
    "x2": "Phóng lớn 2×",
    "x4": "Phóng lớn 4×",
    "face": "Làm rõ khuôn mặt",
    "cutout": "Tách nền",
}


def _check(ok, reason):
    if not ok:
        raise web.HTTPBadRequest(text=reason)


def _load(inp):
    try:
        with Image.open(inp) as im:
            _check(
                im.format in ("PNG", "JPEG", "WEBP")
                and im.width * im.height <= MAX_PIXELS,
                "Dùng PNG, JPEG hoặc WebP tối đa 32 megapixel.",
            )
            photo = ImageOps.exif_transpose(im).convert("RGBA")
            photo.info.clear()
            return photo
    except (OSError, ValueError, Image.DecompressionBombError) as exc:
        raise web.HTTPBadRequest(text="Không thể đọc ảnh.") from exc


def _png(image):
    stream = BytesIO()
    image.save(stream, format="PNG")
    return stream.getvalue()


def _file(part):
    _check(hasattr(part, "file"), "Không nhận được tệp ảnh.")
    data = part.file.read(MAX_FILE + 1)
    _check(0 < len(data) <= MAX_FILE, "Mỗi ảnh tải lên tối đa 15 MiB.")
    return data


def _number(form, name, default, lo, hi):
    try:
        val = float(form.get(name, default))
    except (TypeError, ValueError):
        val = float("nan")
    _check(lo <= val <= hi, "Thông số chỉnh ảnh không hợp lệ.")
    return val


def _node(p, index, kind, **inputs):
    p[str(index)] = {"class_type": kind, "inputs": inputs}
    return [str(index), 0]


def _image(p, index, name, alpha=True):
    source = _node(p, index, "LoadImage", image="omni-studio/" + name)
    if not alpha:
        return source
    return _node(
        p, index + 1, "JoinImageWithAlpha", image=source, alpha=[str(index), 1]
    )


def _frame(source, size, mode, form):
    w, h = size
    if mode == "extend":
        scale = _number(form, "editorScale", 0.75, 0.35, 1)
        image = ImageOps.contain(
            source, (round(w * scale), round(h * scale)), Image.Resampling.LANCZOS
        )
        x = int((w - image.width) * _number(form, "editorX", 0.5, 0, 1))
        y = int((h - image.height) * _number(form, "editorY", 0.5, 0, 1))
        _check(
            image.size != size, "Chọn khung lớn hơn hoặc giảm kích thước ảnh bên trong."
        )
        frame = Image.new("RGBA", size)
        frame.paste(image, (x, y))
        mask = Image.new("L", size, 255)
        mask.paste(0, (x, y, x + image.width, y + image.height))
        # Feather the outer edge only. Do not resample the protected center.
        masked = mask.filter(
            ImageFilter.GaussianBlur(4 + _number(form, "editorFeather", 0, 0, 1) * 12)
        )
        return frame, ImageChops.darker(mask, masked)
    frame = ImageOps.fit(source, size, Image.Resampling.LANCZOS)
    if mode == "paint":
        # The browser draws onto a normalized, centered crop identical to this fit.
        _check("editorMask" in form, "Hãy tô vùng cần sửa.")
        mask = _load(BytesIO(_file(form["editorMask"]))).getchannel("A")
        _check(mask.getbbox(), "Hãy tô vùng cần sửa.")
        mask = mask.resize(size, Image.Resampling.LANCZOS)
        # Feather inward only. Pixels beyond the brush must stay untouched.
        return frame, ImageChops.darker(mask, mask.filter(ImageFilter.GaussianBlur(2)))
    return frame, None


def apply(p, form, ref, w, h, reference):
    """Extend an already validated reference graph before calculating fingerprints."""
    mode = form.get("editorMode", "plain")
    _check(mode in ("plain", "paint", "extend"), "Chế độ chỉnh ảnh không hợp lệ.")
    qwen = "3" in p
    sampler = p["14"]["inputs"]
    extras = [form[k] for k in ("editorRef2", "editorRef3", "editorRef4") if k in form]
    _check(not form.get("editorRef5"), "Chọn tối đa 4 ảnh tham chiếu.")
    _check(qwen or not extras, "Chỉ Qwen hỗ trợ nhiều ảnh tham chiếu.")
    default = 1 if qwen or mode == "extend" else 0.7
    strength = _number(form, "editorStrength", default, 0.1, 1)
    sampler["denoise"] = strength
    for n, part in enumerate(extras, start=2):
        other = reference(_file(part))
        p["5"]["inputs"][f"images.image_{n}"] = _image(p, 40 + n * 2, other)
    if mode == "plain" and (not qwen or strength == 1):
        return
    source = _load(records.INPUT / Path(ref).name)
    frame, mask = _frame(source, (w, h), mode, form)
    frame_link = _image(p, 30, records.shared_ref(_png(frame)), qwen)
    if qwen:
        # A 32px multiple was already chosen for the target. Prevent a second
        # normalization from shifting the mask, and size extra references too.
        enc = p["5"]["inputs"]
        enc.update({"images.image_1": frame_link, "resolution": 0})
        for n in range(2, len(extras) + 2):
            tag = f"images.image_{n}"
            enc[tag] = _node(
                p,
                50 + n,
                "ImageScaleToTotalPixels",
                image=enc[tag],
                upscale_method="lanczos",
                megapixels=0.5,
                resolution_steps=32,
            )
    samples = _node(
        p, 33, "VAEEncode", pixels=frame_link, vae=["4", 0] if qwen else ["10", 2]
    )
    if mask:
        mask_link = _node(
            p,
            34,
            "LoadImageMask",
            image="omni-studio/" + records.shared_ref(_png(mask.convert("RGB"))),
            channel="red",
        )
        samples = _node(p, 35, "SetLatentNoiseMask", samples=samples, mask=mask_link)
        p["16"]["inputs"]["images"] = _node(
            p,
            36,
            "ImageCompositeMasked",
            destination=frame_link,
            source=["15", 0],
            mask=mask_link,
            x=0,
            y=0,
            resize_source=False,
        )
    sampler["latent_image"] = samples


def _vision(action, photo):
    with tempfile.TemporaryDirectory(prefix="image-studio-vision-") as d:
        source = Path(d) / "input.png"
        output = Path(d) / ("faces.json" if action == "face" else "mask.png")
        photo.save(source)
        try:
            proc = subprocess.run(
                [
                    "/usr/bin/swift",
                    str(Path(__file__).with_name("editor_vision.swift")),
                    action,
                    str(source),
                    str(output),
                ],
                capture_output=True,
                timeout=90,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise web.HTTPServiceUnavailable(
                text="Vision không phản hồi. Kiểm tra Xcode Command Line Tools."
            ) from exc
        if proc.returncode == 3:
            raise web.HTTPBadRequest(
                text="Không thấy khuôn mặt đủ rõ."
                if action == "face"
                else "Không tách được chủ thể khỏi nền."
            )
        if proc.returncode or not output.exists():
            raise web.HTTPServiceUnavailable(
                text="Cần macOS 14 trở lên, Vision và Xcode Command Line Tools."
            )
        if action == "cutout":
            with Image.open(output) as alpha:
                return alpha.convert("L")
        return json.loads(output.read_text())


def tag_file(path):
    return _vision("tag", _load(path))


def _enhance(photo, action):
    if action in ("x2", "x4"):
        factor = int(action[1])
        _check(
            photo.width * photo.height * factor**2 <= MAX_PIXELS,
            "Ảnh sau phóng lớn vượt 32 megapixel. Chọn tỉ lệ nhỏ hơn.",
        )
        return photo.resize(
            (photo.width * factor, photo.height * factor), Image.Resampling.LANCZOS
        )
    if action == "cutout":
        alpha = _vision(action, photo)
        photo.putalpha(ImageChops.multiply(photo.getchannel("A"), alpha))
        return photo
    boxes = _vision(action, photo)
    mask = Image.new("L", photo.size)
    draw = ImageDraw.Draw(mask)
    w, h = photo.size
    for x, y, bw, bh in boxes:
        draw.ellipse((x * w, (y - 0.12 * bh) * h, (x + bw) * w, (y + bh) * h), fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(max(2, min(w, h) / 120)))
    sharp = photo.convert("RGB").filter(
        ImageFilter.UnsharpMask(radius=1.8, percent=125, threshold=4)
    )
    sharp.putalpha(photo.getchannel("A"))
    return Image.composite(sharp, photo, mask)


def _process(src, action, dest):
    _check(
        shutil.disk_usage(dest.parent).free > 2 * 2**30,
        "Cần trên 2 GiB trống để lưu ảnh.",
    )
    if isinstance(src, bytes):
        src = BytesIO(src)
    im = _enhance(_load(src), action)
    tmp = dest.with_suffix(".tmp")
    try:
        im.save(tmp, "PNG")
        tmp.replace(dest)
    finally:
        tmp.unlink(missing_ok=True)
    return im.size


def install(app, jobs):
    lock = asyncio.Lock()

    async def transform(req):
        if lock.locked():
            raise web.HTTPConflict(text="Đang xử lý ảnh khác.")
        async with lock:
            form = await req.post()
            action = form.get("action", "")
            _check(action in OPERATIONS, "Công cụ không hợp lệ.")
            if form.get("id"):
                original = jobs.get(form["id"], {})
                filename = original.get("file", "")
                _check(
                    filename and Path(filename).name == filename,
                    "Không tìm thấy ảnh gốc.",
                )
                src = records.OUTPUT / filename
                _check(src.is_file() and not src.is_symlink(), "Ảnh gốc không còn.")
            else:
                src = _file(form.get("image"))
            key = str(uuid.uuid4())
            start = int(time.time() * 1000)
            dest = records.OUTPUT / f"StudioEdit_{key}.png"
            w, h = await asyncio.to_thread(_process, src, action, dest)
            ratio = min(
                ("1:1", "4:5", "5:4", "16:9", "9:16"),
                key=lambda k: abs(w / h - int(k.split(":")[0]) / int(k.split(":")[1])),
            )
            job = dict(
                id=key,
                file=dest.name,
                status="completed",
                text=OPERATIONS[action],
                model="local-edit",
                model_name="Image Studio",
                quant="Local",
                encoder="Built-in",
                negative="",
                ratio=ratio,
                steps=0,
                seed=0,
                start=start,
                seconds=round(time.time() - start / 1000),
                width=w,
                height=h,
                source_id=form.get("id"),
            )
            records.put(job)
            jobs[key] = job
            return web.json_response(records.public(job))

    async def suggest(req):
        body = await req.json()
        j = jobs.get(body.get("id"), {})
        filename = j.get("file", "")
        if not filename or Path(filename).name != filename:
            raise web.HTTPNotFound()
        src = records.OUTPUT / filename
        if not src.is_file():
            raise web.HTTPNotFound()
        photo = await asyncio.to_thread(_load, src)
        tags = await asyncio.to_thread(_vision, "tag", photo)
        return web.json_response({"tags": tags})

    app.router.add_post("/editor/tag", suggest)
    app.router.add_post("/editor/transform", transform)
