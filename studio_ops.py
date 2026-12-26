"""Device-local policies, prompt notebook and diagnostics. No cloud requests."""

import asyncio
import json
import logging
import os
import shutil
import sqlite3
import time
from pathlib import Path

import aiohttp
from aiohttp import web
import psutil

import records

ROOT = Path(__file__).resolve().parent
G = 2**30
DEFAULTS = dict(
    eco=True,
    reserve=5,
    warm=0,
    cleanup=True,
    sound=False,
    notifications=False,
    appearance="system",
    provider="apple",
    language="vi",
    autotag=True,
)
_bus = asyncio.Lock()
_prompt_lock = asyncio.Lock()


def initialize():
    records.db.executescript("""
    CREATE TABLE IF NOT EXISTS notebook(
        text TEXT PRIMARY KEY, saved INTEGER NOT NULL DEFAULT 0, touched INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS studio_settings(id INTEGER PRIMARY KEY, body TEXT NOT NULL);
    """)
    if not records.db.execute("SELECT 1 FROM studio_settings").fetchone():
        with records.db as db:
            for (data,) in db.execute("SELECT data FROM jobs ORDER BY rowid"):
                text = json.loads(data).get("text")
                if text:
                    remember(text)
            db.execute(
                "INSERT INTO studio_settings VALUES(1,?)", (json.dumps(DEFAULTS),)
            )


def remember(text, saved=None):
    with records.db as db:
        db.execute(
            "INSERT INTO notebook(text,touched) VALUES(?,?) ON CONFLICT(text) DO UPDATE SET touched=excluded.touched",
            (text, time.time_ns()),
        )
        if saved is not None:
            db.execute("UPDATE notebook SET saved=? WHERE text=?", (int(saved), text))
        db.execute(
            "DELETE FROM notebook WHERE saved=0 AND text NOT IN (SELECT text FROM notebook ORDER BY touched DESC LIMIT 500)"
        )


def settings():
    row = records.db.execute("SELECT body FROM studio_settings WHERE id=1").fetchone()
    return {**DEFAULTS, **(json.loads(row[0]) if row else {})}


def validate(values):
    if not isinstance(values, dict) or any(
        k not in DEFAULTS or type(v) is not type(DEFAULTS[k]) for k, v in values.items()
    ):
        raise web.HTTPBadRequest(text="Cấu hình không hợp lệ.")
    v = {**settings(), **values}
    if not (
        2 <= v["reserve"] <= 50
        and v["warm"] in (0, 30, 90, 180)
        and v["appearance"] in ("system", "light", "dark")
        and v["provider"] in ("apple", "lmstudio", "ollama")
        and v["language"] in ("vi", "en")
        and type(v["autotag"]) is bool
    ):
        raise web.HTTPBadRequest(text="Kiểm tra dung lượng dự phòng và chế độ.")
    return v


def limits(forecast=None):
    vm = psutil.virtual_memory()
    opts = settings()
    avail = vm.available / G
    free = shutil.disk_usage(ROOT).free / G
    reserve = opts["reserve"]
    extra = max(0, (forecast or {}).get("swap", 0))
    reason = ""
    if not records.OUTPUT.is_dir():
        reason = "Không thấy thư mục ảnh. Kết nối lại ổ lưu ảnh."
    elif shutil.disk_usage(records.OUTPUT).free < G / 4:
        reason = "Ổ lưu ảnh đã đầy. Hãy giải phóng chỗ trên ổ đó."
    elif free < reserve + extra:
        reason = f"Ổ đĩa chỉ còn {free:.1f} GiB. Cần thêm khoảng {reserve + extra:.1f} GiB trống để tạo ảnh."
    elif avail < 1 or (opts["eco"] and avail < 2):
        reason = "Máy đang thiếu bộ nhớ trống. Đóng bớt ứng dụng rồi thử lại."
    capacity = (
        1
        if avail < 4 or free < reserve + extra + 2
        else (3 if opts["eco"] or avail < 10 else 5)
    )
    return dict(
        reason=reason,
        capacity=capacity,
        available=round(avail, 1),
        free=round(free, 1),
        warm=0
        if opts["eco"] or reason or avail < 8 or free < reserve + 6
        else opts["warm"],
    )


def clean(force=False):
    # Only derived files. Never follow links or remove resumable downloads.
    removed = 0
    for folder, pattern, days in [
        (records.THUMBS, "*.webp", 30),
        (ROOT / "macos", "*.log.1", 14),
    ]:
        if folder.is_symlink():
            continue
        for f in folder.glob(pattern):
            try:
                if (
                    not f.is_symlink()
                    and f.is_file()
                    and (force or f.stat().st_mtime < time.time() - 86400 * days)
                ):
                    size = f.stat().st_size
                    f.unlink()
                    removed += size
            except OSError:
                logging.warning("Cache file busy")
    return removed


def inventory():
    def size(folder):
        return sum(
            p.stat().st_size
            for p in folder.rglob("*")
            if p.is_file() and not p.is_symlink()
        )

    return {
        label: round(size(p) / 2**20, 2)
        for label, p in (
            ("Model nội bộ", ROOT / "ComfyUI/models"),
            ("Thư viện ảnh", records.OUTPUT),
            ("Tham chiếu", records.INPUT),
            ("Ảnh thu nhỏ", records.THUMBS),
            ("Môi trường Python", ROOT / "ComfyUI/.venv"),
            ("Sao lưu", ROOT / "backup"),
        )
    }


async def prompt_ai(action, text):
    provider = settings()["provider"]
    if provider == "apple":
        binary = Path(
            os.environ.get("STUDIO_PROMPT_HELPER", ROOT / "macos/prompt-helper")
        )
        if not binary.is_file():
            raise web.HTTPConflict(
                text="Mở lại bằng Image Studio.app hoặc chọn máy chủ AI cục bộ khác."
            )
        proc = await asyncio.create_subprocess_exec(
            str(binary),
            action,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
        try:
            out, _ = await asyncio.wait_for(proc.communicate(text.encode()), 90)
        finally:
            if proc.returncode is None:
                proc.kill()
                await proc.wait()
        if proc.returncode:
            raise web.HTTPConflict(
                text="Apple Intelligence chưa sẵn sàng hoặc không xử lý được mô tả. Thử rút ngắn hoặc đổi AI trong Cài đặt."
            )
        return out.decode().strip()
    host = "http://127.0.0.1:" + ("1234" if provider == "lmstudio" else "11434")
    instruction = (
        "Translate faithfully into English. Return only the translation."
        if action == "translate"
        else "Rewrite this image prompt in the same language with precise lighting, composition and visual details. Keep constraints. Return only the new prompt."
    )
    async with aiohttp.ClientSession(
        timeout=aiohttp.ClientTimeout(total=90, connect=3), trust_env=False
    ) as c:
        async with c.get(host + "/v1/models", allow_redirects=False) as r:
            r.raise_for_status()
            model = (await r.json())["data"][0]["id"]
        async with c.post(
            host + "/v1/chat/completions",
            allow_redirects=False,
            json={
                "model": model,
                "max_tokens": 600,
                "messages": [
                    {"role": "system", "content": instruction},
                    {"role": "user", "content": text},
                ],
            },
        ) as r:
            r.raise_for_status()
            return (await r.json())["choices"][0]["message"]["content"].strip()


async def notebook(req):
    if req.method == "POST":
        data = await req.json()
        if not isinstance(data, dict):
            raise web.HTTPBadRequest(text="Yêu cầu không hợp lệ.")
        text = data.get("text", "")
        action = data.get("action")
        if not isinstance(text, str) or not text.strip() or len(text) > 5000:
            raise web.HTTPBadRequest(text="Nhập mô tả từ 1 đến 5.000 ký tự.")
        if action in ("translate", "improve"):
            if _prompt_lock.locked():
                raise web.HTTPConflict(text="AI đang xử lý mô tả trước.")
            async with _prompt_lock:
                try:
                    result = await prompt_ai(action, text)
                    if not result:
                        raise ValueError()
                    return web.json_response({"text": result[:5000]})
                except (
                    aiohttp.ClientError,
                    TimeoutError,
                    KeyError,
                    IndexError,
                    TypeError,
                    ValueError,
                    OSError,
                ):
                    raise web.HTTPConflict(
                        text="Không nhận được kết quả. Kiểm tra AI cục bộ và model trong Cài đặt."
                    )
        if action == "forget":
            with records.db as db:
                db.execute("DELETE FROM notebook WHERE text=?", (text,))
        elif action in ("save", "unsave"):
            remember(text, action == "save")
        else:
            raise web.HTTPBadRequest()
    return web.json_response(
        [
            dict(text=text, saved=bool(star))
            for text, star in records.db.execute(
                "SELECT text,saved FROM notebook ORDER BY saved DESC,touched DESC"
            )
        ]
    )


async def config(req):
    if req.method == "POST":
        data = await req.json()
        if not isinstance(data, dict):
            raise web.HTTPBadRequest(text="Yêu cầu không hợp lệ.")
        v = validate(data.get("settings", {}))
        with records.db as db:
            if "favorites" in data:
                items = data["favorites"]
                if (
                    not isinstance(items, list)
                    or len(items) > 2000
                    or any(
                        not isinstance(t, str) or not 0 < len(t) <= 5000 for t in items
                    )
                ):
                    raise web.HTTPBadRequest(text="Mục yêu thích không hợp lệ.")
                db.executemany(
                    "INSERT INTO notebook VALUES(?,1,?) ON CONFLICT(text) DO UPDATE SET saved=1",
                    [(t, time.time_ns()) for t in items],
                )
            db.execute(
                "INSERT OR REPLACE INTO studio_settings VALUES(1,?)", (json.dumps(v),)
            )
    return web.json_response(settings())


async def diagnostics(req):
    import models

    info = limits()
    info.update(
        storage=await asyncio.to_thread(inventory),
        db=records.db.execute("PRAGMA quick_check").fetchone()[0],
        version="2.0",
        engine=Path(ROOT / "ComfyUI/main.py").is_file(),
        online=sum(models.available(m) for m in models.catalog.values()),
        total=len(models.catalog),
        external=records.OUTPUT.is_symlink(),
        thumbnails=records.THUMBS.is_dir(),
        writable=os.access(records.OUTPUT, os.W_OK),
        encoders=[
            k
            for k, f in __import__("workflows").ENCODERS.items()
            if (ROOT / "ComfyUI/models/text_encoders" / f).is_file()
        ],
    )
    return web.json_response(info)


def snapshot():
    target = ROOT / "backup" / time.strftime("studio-%Y%m%d-%H%M%S")
    target.mkdir(parents=True)
    with (
        sqlite3.connect(ROOT / "studio.sqlite3") as src,
        sqlite3.connect(target / "studio.sqlite3") as dst,
    ):
        src.backup(dst)
        if dst.execute("pragma integrity_check").fetchone() != ("ok",):
            raise ValueError("database")
    for name in (
        "models.json",
        "model_assets.json",
        "graph.json",
        "qwen21-shapes.json",
    ):
        if (ROOT / name).is_file():
            shutil.copy2(ROOT / name, target / name)
    return target.name


def library_snapshot():
    import tempfile
    import zipfile

    target = ROOT / "backup" / (
        "library-" + time.strftime("%Y%m%d-%H%M%S") + ".zip"
    )
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        db_copy = Path(tmp) / "studio.sqlite3"
        with (
            sqlite3.connect(ROOT / "studio.sqlite3") as src,
            sqlite3.connect(db_copy) as dst,
        ):
            src.backup(dst)
        with zipfile.ZipFile(target, "w", zipfile.ZIP_STORED) as z:
            z.write(db_copy, "studio.sqlite3")
            for (data,) in records.db.execute("SELECT data FROM jobs"):
                j = json.loads(data)
                name = j.get("file", "")
                if name and Path(name).name == name:
                    path = records.OUTPUT / name
                    if path.is_file() and not path.is_symlink():
                        z.write(path, "images/" + name)
    return target.name


def library_restore(path):
    import zipfile

    work = ROOT / "backup" / ("restore-" + time.strftime("%Y%m%d-%H%M%S"))
    work.mkdir(parents=True)
    try:
        with zipfile.ZipFile(path) as z:
            if any(
                n.startswith("/") or ".." in Path(n).parts
                for n in z.namelist()
            ):
                raise ValueError("Tệp sao lưu không hợp lệ.")
            if "studio.sqlite3" not in z.namelist():
                raise ValueError("Tệp không phải bản sao lưu thư viện.")
            z.extractall(work)
        src = work / "studio.sqlite3"
        with sqlite3.connect(src.as_uri() + "?mode=ro", uri=True) as s:
            if s.execute("PRAGMA integrity_check").fetchone() != ("ok",):
                raise ValueError("Bản sao lưu bị lỗi.")
            jobs = s.execute("SELECT id,data FROM jobs").fetchall()
            try:
                notes = s.execute(
                    "SELECT text,saved,touched FROM notebook"
                ).fetchall()
            except sqlite3.Error:
                notes = []
        copied = 0
        images = work / "images"
        if images.is_dir():
            records.OUTPUT.mkdir(parents=True, exist_ok=True)
            for f in images.iterdir():
                dest = records.OUTPUT / f.name
                if f.is_file() and f.name == Path(f.name).name and not dest.exists():
                    shutil.copy2(f, dest)
                    copied += 1
        with records.db as db:
            db.executemany(
                "INSERT INTO jobs VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
                jobs,
            )
            if notes:
                db.executemany(
                    "INSERT INTO notebook(text,saved,touched) VALUES(?,?,?) "
                    "ON CONFLICT(text) DO UPDATE SET "
                    "saved=MAX(notebook.saved,excluded.saved),"
                    "touched=MAX(notebook.touched,excluded.touched)",
                    notes,
                )
        records.revision += 1
        return {"restored": len(jobs), "images": copied}
    except zipfile.BadZipFile:
        raise ValueError("Tệp không phải bản sao lưu hợp lệ.")
    finally:
        shutil.rmtree(work, ignore_errors=True)


async def maintain(req):
    async with _bus:
        action = req.match_info["action"]
        if action == "restore":
            tmp = ROOT / "backup" / ("upload-" + time.strftime("%Y%m%d-%H%M%S") + ".zip")
            tmp.parent.mkdir(parents=True, exist_ok=True)
            try:
                with tmp.open("wb") as f:
                    while chunk := await req.content.read(4 * 1024 * 1024):
                        f.write(chunk)
                return web.json_response(
                    await asyncio.to_thread(library_restore, tmp)
                )
            except ValueError as e:
                raise web.HTTPBadRequest(text=str(e))
            except (OSError, sqlite3.Error):
                raise web.HTTPConflict(
                    text="Không khôi phục được bản sao lưu. Kiểm tra ổ đĩa."
                )
            finally:
                tmp.unlink(missing_ok=True)
        if action == "snapshot":
            try:
                return web.json_response({"name": await asyncio.to_thread(snapshot)})
            except (OSError, sqlite3.Error, ValueError):
                raise web.HTTPConflict(
                    text="Không tạo được bản sao lưu. Kiểm tra ổ đĩa."
                )
        if action == "library":
            try:
                return web.json_response(
                    {"name": await asyncio.to_thread(library_snapshot)}
                )
            except (OSError, sqlite3.Error, ValueError):
                raise web.HTTPConflict(
                    text="Không tạo được bản sao lưu thư viện. Kiểm tra ổ đĩa."
                )
        return web.json_response({"removed": await asyncio.to_thread(clean, True)})


async def version(req):
    path = ROOT / "VERSION"
    return web.json_response(
        {"version": path.read_text().strip() if path.is_file() else "0.0.0"}
    )


def install(app):
    app.router.add_get("/version", version)
    for route, handler in (("/settings", config), ("/notebook", notebook)):
        app.router.add_get(route, handler)
        app.router.add_post(route, handler)
    app.router.add_get("/diagnostics", diagnostics)
    app.router.add_post("/maintain/{action:clean|snapshot|library|restore}", maintain)
