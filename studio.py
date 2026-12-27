import asyncio
import uuid
import studio_ops as ops
import library_ext
import editor
import os
import models
import records
import workflows
import io
import json
import secrets
import shutil
import time
import logging
from pathlib import Path
import aiohttp
import psutil
from aiohttp import web
from PIL import Image, ImageOps

root = Path(__file__).resolve().parent
comfy = root / "ComfyUI"
out = comfy / "output"
refs = comfy / "input" / "omni-studio"
refs.mkdir(exist_ok=True)
turbo = "chatrlabs-omni-turbo-v0.2-8step-fp32.safetensors"
base = "http://127.0.0.1:8188/api/"

sizes = {
    "1:1": (1024, 1024),
    "4:5": (896, 1120),
    "5:4": (1120, 896),
    "16:9": (1344, 768),
    "9:16": (768, 1344),
}
active = {"pending", "in_progress", "running", "queued"}
jobs = records.load()
online = False
lock = asyncio.Lock()


def graph(text, ratio, fast, seed, negative, ref):
    p = json.loads((root / "graph.json").read_text())["prompt"]
    w, h = sizes[ratio]
    for key in ("9", "13"):
        p[key]["inputs"].update(width=w, height=h)
    p["5"]["inputs"].update(prompt=text, negative_prompt=negative)
    p["14"]["inputs"]["seed"] = seed
    if ref:
        p["1"] = dict(class_type="LoadImage", inputs=dict(image="omni-studio/" + ref))
        p["2"] = dict(
            class_type="JoinImageWithAlpha", inputs=dict(image=["1", 0], alpha=["1", 1])
        )
        p["5"]["inputs"].update({"images.image_1": ["2", 0], "vae": ["4", 0]})
    if fast:
        p["11"] = dict(
            class_type="LoraLoaderBypassModelOnly",
            inputs=dict(model=["10", 0], lora_name=turbo, strength_model=1.0),
        )
        p["12"]["inputs"]["model"] = ["11", 0]
        p["14"]["inputs"].update(steps=8, cfg=1.0)
    p["16"]["inputs"]["filename_prefix"] = "OmniStudio"
    return p


async def get(path):
    async with client.get(base + path) as r:
        if r.status == 404:
            return None
        r.raise_for_status()
        return await r.json()


async def release_if_idle():
    async with lock:
        if any(j["status"] in active for j in jobs.values()):
            return False
        queue = await get("queue")
        if queue is None or queue["queue_running"] or queue["queue_pending"]:
            return False
        async with client.post(
            base + "free", json={"unload_models": True, "free_memory": True}
        ) as response:
            response.raise_for_status()
        logging.info("ComfyUI accepted idle memory release")
        return True


async def monitor():
    global online
    release_pending = False
    last_finished = 0
    while True:
        try:
            await get("system_stats")

            online = True
            for key, j in list(jobs.items()):
                if j["status"] not in active or (
                    j["status"] == "pending" and lock.locked()
                ):
                    continue
                d = await get("jobs/" + key)
                if not d:
                    j["status"] = "interrupted"
                else:
                    status = d["status"]
                    if status == "completed":
                        filename = d.get("preview_output", {}).get("filename")
                        if not filename:
                            hist = await get("history/" + key)
                            filename = hist[key]["outputs"]["16"]["images"][0][
                                "filename"
                            ]
                        if Path(filename).name != filename:
                            raise ValueError()
                        j["file"] = filename
                    j["status"] = status
                    j["start"] = d.get("execution_start_time") or j["start"]
                    j["seconds"] = int(
                        (
                            (d.get("execution_end_time") or time.time() * 1000)
                            - j["start"]
                        )
                        / 1000
                    )
                if j["status"] not in active:
                    release_pending = True
                    last_finished = time.monotonic()
                    if j.get("metrics"):
                        j["metrics"]["duration"] = j.get("seconds", 0)
                    if (
                        j.get("file")
                        and j.get("model") != "local-edit"
                        and not j.get("tags")
                        and ops.settings().get("autotag")
                    ):
                        asyncio.create_task(autotag(j))
                records.put(j)
            if (
                release_pending
                and time.monotonic() - last_finished >= ops.limits()["warm"]
                and await release_if_idle()
            ):
                release_pending = False
        except Exception:
            if online:
                logging.exception("ComfyUI unavailable")
            online = False
        await asyncio.sleep(
            2 if any(j["status"] in active for j in jobs.values()) else 5
        )


async def autotag(j):
    try:
        tags = await asyncio.to_thread(
            editor.tag_file, records.OUTPUT / j["file"]
        )
        fresh = [
            t
            for t in tags
            if isinstance(t, str) and t and len(t) <= 48
        ]
        merged = list(dict.fromkeys(j.get("tags", []) + fresh))[:24]
        if merged != j.get("tags", []):
            j["tags"] = merged
            records.put(j)
    except Exception:
        logging.debug("Auto-tag failed for %s", j.get("id"))


async def watch():
    while True:
        try:
            async with client.ws_connect("http://127.0.0.1:8188/ws") as ws:
                async for msg in ws:
                    if msg.type == aiohttp.WSMsgType.TEXT:
                        e = msg.json()
                        if e.get("type") == "executing":
                            d = e.get("data", {})
                            j = jobs.get(d.get("prompt_id"))
                            if j:
                                j["stage"] = {
                                    "10": "Nạp model",
                                    "3": "Nạp bộ mã hóa",
                                    "5": "Đọc mô tả",
                                    "14": "Đang tạo ảnh",
                                    "15": "Giải mã",
                                    "16": "Lưu ảnh",
                                    "50": "AI viết lại mô tả",
                                }.get(str(d.get("node")), "Chuẩn bị")
                        if e.get("type") == "progress":
                            d = e["data"]
                            if (
                                d.get("prompt_id") in jobs
                                and str(d.get("node", "14")) == "14"
                            ):
                                jobs[d["prompt_id"]]["step"] = d["value"]
        except aiohttp.ClientError:
            pass
        await asyncio.sleep(2)


def reference(raw):
    models.check(len(raw) <= 15 * 1024**2, "Ảnh tối đa 15 MiB.")
    try:
        with Image.open(io.BytesIO(raw)) as image:
            if (
                image.format not in ("JPEG", "PNG", "WEBP")
                or image.width * image.height > 32000000
            ):
                raise ValueError()
            image.thumbnail((2048, 2048))
            im = ImageOps.exif_transpose(image).convert("RGBA")
            im.info.clear()
            buf = io.BytesIO()
            im.save(buf, format="PNG")
            return records.shared_ref(buf.getvalue())
    except (ValueError, OSError, Image.DecompressionBombError):
        raise web.HTTPBadRequest(text="Chọn PNG, JPEG hoặc WebP dưới 32 megapixel.")


async def submit(req):
    form = await req.post()
    original = None
    if form.get("replay"):
        original = jobs.get(form["replay"])
        models.check(
            original and original.get("workflow") and original["status"] == "completed",
            "Không có cấu hình gốc.",
        )
        form = dict(
            model=original["model"],
            prompt=original["text"],
            negative=original["negative"],
            ratio=original["ratio"],
            seed=str(original["seed"]),
            encoder=original["encoder"],
            mode="fast" if original["steps"] in (8, 20) else "quality",
        )
    text = form.get("prompt", "").strip()
    negative = form.get("negative", "").strip()
    ratio = form.get("ratio", "1:1")
    fast = (
        form.get(
            "mode", "fast" if (comfy / "models/loras" / turbo).exists() else "quality"
        )
        == "fast"
    )
    seed = form.get("seed", "") or str(secrets.randbits(48))
    if (
        not text
        or len(text) > 5000
        or len(negative) > 1500
        or ratio not in sizes
        or not seed.isascii()
        or not seed.isdigit()
        or len(seed) > 15
    ):
        raise web.HTTPBadRequest(text="Kiểm tra mô tả, tỉ lệ và seed.")
    if not online:
        raise web.HTTPServiceUnavailable(text="Chưa kết nối ComfyUI.")
    async with lock:
        limits = ops.limits()
        if sum(j["status"] in active for j in jobs.values()) >= limits["capacity"]:
            raise web.HTTPConflict(
                text="Hàng đợi đã đạt giới hạn theo RAM và ổ đĩa. Đợi một ảnh hoàn tất."
            )
        model_id = form.get("model", models.preferred())
        model = models.get_model(model_id)
        ideo = models.arch_of(model) == "Ideogram 4.6"
        if ideo:
            fast = False
        if any(
            j["status"] in active and j.get("model", "default") != model_id
            for j in jobs.values()
        ):
            raise web.HTTPConflict(
                text="Chờ hàng đợi hiện tại hoàn tất trước khi đổi model."
            )
        if not any(j["status"] in active for j in jobs.values()):
            queue = await get("queue")
            if queue["queue_running"] or queue["queue_pending"]:
                raise web.HTTPConflict(
                    text="ComfyUI đang bận. Thử lại khi hàng đợi trống."
                )
            if not limits["warm"] or form.get("benchmark") == "1":
                async with client.post(
                    base + "free", json={"unload_models": True, "free_memory": True}
                ) as response:
                    response.raise_for_status()
        ref = original.get("ref") if original else None
        if "image" in form:
            if not hasattr(form["image"], "file"):
                raise web.HTTPBadRequest(text="Chọn file ảnh.")
            ref = await asyncio.to_thread(
                reference, form["image"].file.read(15 * 1024**2 + 1)
            )
        w, h = sizes[ratio]
        encoder = form.get("encoder") or next(
            (
                key
                for key, name in workflows.ENCODERS.items()
                if (comfy / "models/text_encoders" / name).is_file()
            ),
            None,
        )
        sd = models.directory(model) == models.CHECKPOINTS
        if sd:
            encoder = "Built-in"
        if ideo and encoder not in workflows.ENCODERS:
            encoder = next(
                (
                    key
                    for key, name in workflows.ENCODERS.items()
                    if (comfy / "models/text_encoders" / name).is_file()
                ),
                None,
            )
        if any(
            j["status"] in active and j.get("encoder") != encoder for j in jobs.values()
        ):
            raise web.HTTPConflict(text="Chờ hàng đợi trống trước khi đổi encoder.")
        if original:
            p = workflows.replay(original, model)
            w, h = original["width"], original["height"]
        elif ideo:
            models.check(encoder in workflows.ENCODERS, "Encoder không hợp lệ")
            p = workflows.ideogram(
                text, w, h, int(seed), ref, form.get("magic") == "1"
            )
            p["3"]["inputs"]["clip_name"] = workflows.ENCODERS[encoder]
            p["10"]["inputs"]["unet_name"] = model["file"]
        elif sd:
            p, w, h = workflows.standard(
                model, text, negative, int(seed), fast, w, h, ref
            )
        else:
            models.check(encoder in workflows.ENCODERS, "Encoder không hợp lệ")
            p = graph(text, ratio, fast, int(seed), negative, ref)
            p["10"]["inputs"]["unet_name"] = model["file"]
            p["3"]["inputs"]["clip_name"] = workflows.ENCODERS[encoder]
        if not original:
            models.apply_profile(p, model_id, fast, encoder)
        steps = p["14"]["inputs"].get("steps") or p["17"]["inputs"]["steps"]
        forecast = records.forecast(jobs, model_id, encoder, w, h, steps)
        limits = ops.limits(forecast)
        if limits["reason"]:
            raise web.HTTPConflict(text=limits["reason"])
        if not original and ref and not ideo:
            await asyncio.to_thread(editor.apply, p, form, ref, w, h, reference)
        hashes = await asyncio.to_thread(workflows.fingerprints, p, model)
        if original:
            workflows.verify(original.get("hashes", {}), hashes)
        edit = (
            original.get("edit")
            if original
            else (form.get("editorMode") if ref and not ideo else None)
        )
        if edit not in ("plain", "paint", "extend"):
            edit = None
        baseline = (
            psutil.swap_memory().used / 2**30
            if not any(j["status"] in active for j in jobs.values())
            else None
        )
        key = str(uuid.uuid4())
        jobs[key] = dict(
            id=key,
            status="pending",
            model=model_id,
            encoder=encoder,
            model_name=model["name"],
            quant=models.quant(model),styleLora=models.style_for_graph(p),
            benchmark=form.get("benchmark") == "1",
            workflow=p,
            hashes=hashes,
            forecast=forecast,
            ref=ref,
            edit=edit,
            text=text,
            ratio=ratio,
            negative=negative,
            seed=int(seed),
            steps=steps,
            start=int(time.time() * 1000),
            width=w,
            height=h,
        )
        source = form.get("source", "")
        if isinstance(source, str) and source in jobs:
            jobs[key]["source"] = source
        if baseline is not None:
            jobs[key]["baseline"] = baseline
        records.put(jobs[key])
        ops.remember(text)
        try:
            async with client.post(
                base + "prompt", json={"prompt": p, "prompt_id": key}
            ) as r:
                if r.status != 200:
                    jobs[key]["status"] = "failed"
                    jobs[key]["error"] = (
                        "ComfyUI từ chối cấu hình. Kiểm tra thành phần model."
                    )
                    records.put(jobs[key])
                    raise web.HTTPBadRequest(text=jobs[key]["error"])
                if (await r.json())["prompt_id"] != key:
                    raise web.HTTPBadGateway(
                        text="Phiên bản ComfyUI không tương thích."
                    )
        except (aiohttp.ClientError, TimeoutError):
            raise web.HTTPBadGateway(
                text="Mất kết nối. Kiểm tra hàng đợi trước khi thử lại."
            )
        return web.json_response(records.public(jobs[key]))


def upscale_file():
    folder = comfy / "models/upscale_models"
    if not folder.is_dir():
        return None
    for suffix in ("*.safetensors", "*.pth", "*.ckpt", "*.bin"):
        files = sorted(folder.glob(suffix))
        if files:
            return files[0].name
    return None


UPSCALE_SOURCE = (
    "https://huggingface.co/lokCX/4x-Ultrasharp/resolve/main/4x-UltraSharp.pth",
    66961958,
    "a5812231fc936b42af08a5edba784195495d303d5b3248c24489ef0c4021fe01",
)


async def upscale_model(req):
    installed = upscale_file()
    if installed:
        return web.json_response({"installed": installed})
    models.check(models.transfer is None, "Đang nhập một model khác.")
    models.transfer = {"name": "4x-UltraSharp", "total": UPSCALE_SOURCE[1], "done": 0}
    models.cancel = False
    folder = comfy / "models/upscale_models"
    folder.mkdir(exist_ok=True)
    part = folder / ".studio-upscale.pth.part"
    try:
        timeout = aiohttp.ClientTimeout(
            total=None, sock_connect=20, sock_read=90
        )
        async with aiohttp.ClientSession(
            timeout=timeout,
            auto_decompress=False,
            headers={"Accept-Encoding": "identity"},
        ) as session:
            with part.open("wb") as f:
                async for chunk in models.remote(session, UPSCALE_SOURCE[0]):
                    models.check(not models.cancel, "Đã hủy cài đặt.")
                    await asyncio.to_thread(f.write, chunk)
                    models.transfer["done"] += len(chunk)
        models.check(
            part.stat().st_size == UPSCALE_SOURCE[1], "File tải về chưa đủ."
        )
        digest = await asyncio.to_thread(models.file_sha, part)
        models.check(digest == UPSCALE_SOURCE[2], "Sai SHA-256 của model.")

        def convert():
            import torch
            from safetensors.torch import save_file

            state = torch.load(part, map_location="cpu", weights_only=False)
            state = {
                k: v.contiguous() for k, v in state.items() if torch.is_tensor(v)
            }
            target = folder / "4x-UltraSharp.safetensors"
            save_file(state, str(target))

        try:
            await asyncio.to_thread(convert)
        except Exception as exc:
            raise web.HTTPBadRequest(
                text="Không chuyển đổi được model phóng lớn. File tải về có thể hỏng."
            ) from exc
        part.unlink(missing_ok=True)
        return web.json_response({"installed": "4x-UltraSharp.safetensors"})
    except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as exc:
        raise web.HTTPBadRequest(
            text="Không tải được model phóng lớn. Kiểm tra kết nối rồi thử lại."
        ) from exc
    finally:
        models.transfer = None
        part.unlink(missing_ok=True)


async def upscale(req):
    body = await req.json()
    sid = str(body.get("id", ""))
    factor = body.get("factor", 4)
    models.check(factor in (2, 4), "Hệ số phóng lớn không hợp lệ.")
    source = jobs.get(sid)
    models.check(
        source and source.get("file") and source.get("status") == "completed",
        "Không tìm thấy ảnh nguồn.",
    )
    src = records.OUTPUT / source["file"]
    models.check(src.is_file() and not src.is_symlink(), "Không tìm thấy ảnh gốc.")
    model_name = upscale_file()
    models.check(
        model_name,
        "Chưa có model phóng lớn. Mở tab Model để cài mục Phóng lớn ảnh.",
    )
    async with lock:
        limits = ops.limits()
        if sum(j["status"] in active for j in jobs.values()) >= limits["capacity"]:
            raise web.HTTPConflict(
                text="Hàng đợi đã đạt giới hạn theo RAM và ổ đĩa. Đợi một ảnh hoàn tất."
            )

        def stage():
            with Image.open(src) as im:
                im = ImageOps.exif_transpose(im).convert("RGBA")
                w, h = im.size
                models.check(
                    w * h * factor * factor <= 128_000_000
                    and w * factor <= 16384
                    and h * factor <= 16384,
                    "Ảnh sau phóng lớn vượt giới hạn 128 megapixel hoặc 16384 điểm ảnh mỗi cạnh. Chọn ảnh nhỏ hơn.",
                )
                name = "upscale-" + uuid.uuid4().hex[:12] + ".png"
                im.save(refs / name, "PNG")
            return w, h, name

        w, h, name = await asyncio.to_thread(stage)
        prompt = {
            "1": dict(
                class_type="LoadImage",
                inputs=dict(image="omni-studio/" + name),
            ),
            "10": dict(
                class_type="UpscaleModelLoader",
                inputs=dict(model_name=model_name),
            ),
            "11": dict(
                class_type="ImageUpscaleWithModel",
                inputs=dict(upscale_model=["10", 0], image=["1", 0]),
            ),
        }
        out_node = ["11", 0]
        if factor == 2:
            prompt["12"] = dict(
                class_type="ImageScale",
                inputs=dict(
                    image=["11", 0],
                    upscale_method="lanczos",
                    width=w * 2,
                    height=h * 2,
                    crop="disabled",
                ),
            )
            out_node = ["12", 0]
        prompt["16"] = dict(
            class_type="SaveImage",
            inputs=dict(images=out_node, filename_prefix="OmniStudio-upscale"),
        )
        kid = str(uuid.uuid4())
        jobs[kid] = dict(
            id=kid,
            status="pending",
            kind="upscale",
            source=sid,
            text="Phóng lớn AI " + str(factor) + "×",
            negative="",
            model=source.get("model", "upscale"),
            model_name="Upscale " + model_name,
            quant="AI",
            encoder=source.get("encoder", "Built-in"),
            seed=0,
            steps=0,
            start=int(time.time() * 1000),
            width=w * factor,
            height=h * factor,
            ratio=source.get("ratio", "1:1"),
        )
        records.put(jobs[kid])
        try:
            async with client.post(
                base + "prompt", json={"prompt": prompt, "prompt_id": kid}
            ) as r:
                if r.status != 200:
                    jobs[kid]["status"] = "failed"
                    jobs[kid]["error"] = (
                        "ComfyUI từ chối cấu hình phóng lớn."
                    )
                    records.put(jobs[kid])
                    raise web.HTTPBadRequest(text=jobs[kid]["error"])
                if (await r.json())["prompt_id"] != kid:
                    raise web.HTTPBadGateway(
                        text="Phiên bản ComfyUI không tương thích."
                    )
        except (aiohttp.ClientError, TimeoutError):
            raise web.HTTPBadGateway(
                text="Mất kết nối. Kiểm tra hàng đợi trước khi thử lại."
            )
        return web.json_response(records.public(jobs[kid]))


async def stats(req):
    rows = [j for j in jobs.values() if j.get("file")]
    done = [
        j for j in rows if j.get("status") == "completed" and j.get("seconds")
    ]
    seconds = sum(j["seconds"] for j in done)
    models_count = {}
    for j in rows:
        name = j.get("model_name") or j.get("model") or "?"
        models_count[name] = models_count.get(name, 0) + 1
    top = sorted(models_count.items(), key=lambda kv: -kv[1])[:5]
    size = await asyncio.to_thread(
        lambda: sum(
            (records.OUTPUT / j["file"]).stat().st_size
            for j in rows
            if (records.OUTPUT / j["file"]).is_file()
        )
    )
    return web.json_response(
        {
            "images": len(rows),
            "completed": len(done),
            "renderSeconds": seconds,
            "avgSeconds": round(seconds / len(done)) if done else 0,
            "topModels": [{"name": k, "count": v} for k, v in top],
            "favorites": len(library_ext.favorites()),
            "trash": len(library_ext.archived()),
            "bytes": size,
        }
    )


async def cancel(req):
    key = req.match_info["id"]
    if jobs.get(key, {}).get("status") not in active:
        raise web.HTTPConflict(text="Tác vụ đã kết thúc.")
    for path, data in [("queue", {"delete": [key]}), ("interrupt", {"prompt_id": key})]:
        async with client.post(base + path, json=data) as r:
            r.raise_for_status()
    return web.json_response({})


async def remove_model(req):
    async with lock:
        if any(j["status"] in active for j in jobs.values()):
            raise web.HTTPConflict(text="Chờ tạo ảnh xong trước khi gỡ model.")
        queue = await get("queue")
        if not queue or queue["queue_running"] or queue["queue_pending"]:
            raise web.HTTPConflict(text="Hàng đợi ComfyUI chưa trống.")
        return await models.remove(req.match_info["key"])


async def state(req):
    return web.json_response(
        dict(
            online=online,
            limits=ops.limits(),
            jobs=[records.public(j) for j in list(reversed(jobs.values()))[:32]],
            revision=records.revision,
            encoders=[
                k
                for k, v in workflows.ENCODERS.items()
                if (comfy / "models/text_encoders" / v).is_file()
            ],
            ram=psutil.virtual_memory().percent,
            swap=round(psutil.swap_memory().used / 2**30, 1),
            free=round(shutil.disk_usage(root).free / 2**30, 1),
            turbo=(comfy / "models/loras" / turbo).exists(),
        ),
        headers={"Cache-Control": "no-store"},
    )


async def media(req):
    j = jobs.get(req.match_info["id"], {})
    ref = req.match_info["kind"] == "ref"
    name = j.get("ref" if ref else "file")
    if not name or Path(name).name != name:
        raise web.HTTPNotFound()
    if req.match_info["kind"] == "thumb":
        return web.FileResponse(await asyncio.to_thread(records.thumbnail, name))
    if req.match_info["kind"] == "preview":
        return web.FileResponse(await asyncio.to_thread(records.preview, name))
    return web.FileResponse((refs if ref else out) / name)


async def details(req):
    j = jobs.get(req.match_info["id"])
    if not j:
        raise web.HTTPNotFound()
    return web.json_response(records.public(j))


async def performance(req):
    return web.json_response(records.stats(jobs))


async def forecast(req):
    w, h = sizes.get(req.query.get("ratio"), sizes["1:1"])
    key = req.query.get("model")
    if models.catalog.get(key, {}).get("kind") == "SD 1.5":
        w, h = round(w / 16) * 8, round(h / 16) * 8
    raw = req.query.get("steps", "")
    steps = int(raw) if raw in ("8", "20", "35") else None
    d = records.forecast(jobs, key, req.query.get("encoder"), w, h, steps)
    times = [
        x["duration"]
        for x in records.stats(jobs)
        if x["model_id"] == key
        and x["encoder"] == req.query.get("encoder")
        and (x["width"], x["height"], x["steps"]) == (w, h, steps)
        and x["duration"] > 0
    ][:10]
    return web.json_response(
        dict(
            **d,
            width=w,
            height=h,
            seconds=round(sum(times) / len(times)) if times else None,
            limits=ops.limits(d),
        )
    )


async def events(req):
    r = web.StreamResponse(
        headers={"Content-Type": "text/event-stream", "Cache-Control": "no-cache"}
    )
    await r.prepare(req)
    last = None
    try:
        while True:
            sig = (
                records.revision,
                online,
                tuple(
                    (j["id"], j.get("step"))
                    for j in jobs.values()
                    if j["status"] in active
                ),
            )
            if last != sig:
                await r.write(b"data: update\n\n")
                last = sig
            await asyncio.sleep(1)
            if req.transport is None or req.transport.is_closing():
                break
    except ConnectionError:
        pass
    return r


draining = False
incoming = 0


async def lifecycle(req):
    global draining
    token = os.environ.get("STUDIO_SESSION")
    if not token or req.headers.get("X-Studio-Session") != token:
        raise web.HTTPForbidden()
    action = req.match_info["action"]
    draining = action != "resume"
    pending = [k for k, j in jobs.items() if j["status"] in active]
    if action == "cancel":
        models.cancel = True
        for key in pending:
            for route, payload in (
                ("queue", {"delete": [key]}),
                ("interrupt", {"prompt_id": key}),
            ):
                async with client.post(base + route, json=payload) as response:
                    response.raise_for_status()
    return web.json_response(
        {"busy": bool(incoming or pending or models.transfer is not None)}
    )


@web.middleware
async def json_errors(req, handler):
    try:
        return await handler(req)
    except json.JSONDecodeError:
        raise web.HTTPBadRequest(text="JSON không hợp lệ.")


@web.middleware
async def local(req, handler):
    if req.host != "127.0.0.1:8189" or (
        req.method == "POST" and req.headers.get("Origin") != "http://127.0.0.1:8189"
    ):
        raise web.HTTPForbidden()
    global incoming
    if req.method == "POST" and (
        req.path not in ("/models/abort", "/prefs")
        and not req.path.startswith(("/lifecycle/", "/cancel/"))
    ):
        if draining:
            raise web.HTTPConflict(text="Image Studio đang đóng.")
        incoming += 1
        try:
            return await handler(req)
        finally:
            incoming -= 1
    return await handler(req)


async def session(app):
    global client
    ops.initialize()
    await asyncio.to_thread(models.initialize)
    if ops.settings()["cleanup"]:
        await asyncio.to_thread(ops.clean)
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20)) as client:
        tasks = [asyncio.create_task(fn()) for fn in (monitor, watch)]
        tasks.append(asyncio.create_task(records.measure(jobs)))
        yield
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


async def page(req):
    return web.FileResponse(
        root / (req.path[1:] or "index.html"), headers={"Cache-Control": "no-cache"}
    )


app = web.Application(
    client_max_size=1024**4, middlewares=[local, json_errors]
)
app.cleanup_ctx.append(session)
library_ext.install(app, jobs)
editor.install(app, jobs)
models.install(app, jobs, lock)
ops.install(app)
app.add_routes(
    [
        web.get(path, page)
        for path in (
            "/",
            "/icon.svg",
            "/tokens.css",
            "/fonts/fonts.css",
            "/style.css",
            "/i18n.js",
            "/interview.js",
            "/interview.css",
            "/app.js",
            "/manager.js",
            "/manager.css",
            "/studio-ui.js",
            "/studio-ui.css",
            "/editor.js",
            "/editor.css",
            "/library-ui.js",
            "/library-ui.css",
            "/workspace.js",
            "/workspace.css",
        )
    ]
    + [web.get("/fonts/{name}", page)]
    + [
        web.get("/models", models.listing),
        web.post("/models/add", models.add),
        web.post("/models/abort", models.abort),
        web.post("/models/remove/{key}", remove_model),
        web.post("/lifecycle/{action:drain|cancel|resume}", lifecycle),
        web.get("/job", state),
        web.get("/events", events),
        web.get("/library", records.library),
        web.get("/prefs", records.prefs),
        web.post("/prefs", records.prefs),
        web.get("/performance", performance),
        web.get("/details/{id}", details),
        web.get("/forecast", forecast),
        web.post("/models/rescan", models.rescan),
        web.post("/job", submit),
        web.post("/upscale", upscale),
        web.post("/upscale/model", upscale_model),
        web.get("/stats", stats),
        web.post("/cancel/{id}", cancel),
        web.get("/{kind:image|ref|thumb|preview}/{id}", media),
    ]
)
if __name__ == "__main__":
    web.run_app(app, host="127.0.0.1", port=8189, shutdown_timeout=1)
