import asyncio
import ctypes
import hashlib
import json
import os
import shutil
import sqlite3
from pathlib import Path

import psutil
from aiohttp import web
from PIL import Image

ROOT = Path(__file__).resolve().parent
INPUT = ROOT / "ComfyUI/input/omni-studio"
OUTPUT = ROOT / "ComfyUI/output"
THUMBS = ROOT / "thumbnails"
THUMBS.mkdir(exist_ok=True)
G = 2**30
db = sqlite3.connect(ROOT / "studio.sqlite3", check_same_thread=False)
db.executescript("""
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS prefs(name TEXT PRIMARY KEY,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS files(signature TEXT PRIMARY KEY,digest TEXT);
""")
revision = 0


def digest(path):
    s = path.stat()
    sig = f"{s.st_dev}-{s.st_ino}-{s.st_size}-{s.st_mtime_ns}"
    row = db.execute("SELECT digest FROM files WHERE signature=?", (sig,)).fetchone()
    if row:
        return row[0]
    with path.open("rb") as f:
        result = hashlib.file_digest(f, "sha256").hexdigest()
    with db:
        db.execute("INSERT OR REPLACE INTO files VALUES(?,?)", (sig, result))
    return result


def shared_ref(data):
    name = hashlib.sha256(data).hexdigest() + ".png"
    dest = INPUT / name
    if not dest.exists():
        tmp = dest.with_suffix(".tmp")
        tmp.write_bytes(data)
        tmp.replace(dest)
    return name


def put(j):
    global revision
    with db:
        db.execute(
            "INSERT INTO jobs VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
            (j["id"], json.dumps(j, ensure_ascii=False)),
        )
    revision += 1


def load():
    jobs = {
        k: json.loads(v)
        for k, v in db.execute("SELECT id,data FROM jobs ORDER BY rowid")
    }
    if jobs or db.execute("PRAGMA user_version").fetchone()[0]:
        if not db.execute("PRAGMA user_version").fetchone()[0]:
            db.execute("PRAGMA user_version=1")
        return jobs
    legacy = ROOT / "library.json"
    if not legacy.exists():
        return {}
    jobs = json.loads(legacy.read_text())
    for j in jobs.values():
        j.setdefault("encoder", "BF16")
        j.setdefault("model", "default")
        if j.get("ref"):
            original = INPUT / j["ref"]
            if original.exists():
                canonical = INPUT / shared_ref(original.read_bytes())
                if not canonical.samefile(original) and digest(original) == digest(
                    canonical
                ):
                    tmp = original.with_suffix(".dedup")
                    os.link(canonical, tmp)
                    tmp.replace(original)
                j["ref"] = canonical.name
        if j.get("file") and (OUTPUT / j["file"]).is_file():
            with Image.open(OUTPUT / j["file"]) as im:
                j["workflow"] = json.loads(im.info.get("prompt", "{}"))
        for f in (ROOT / "benchmark").glob("*.json"):
            r = json.loads(f.read_text())
            if r.get("job") == j["id"] and "peak" in r:
                j["metrics"] = dict(
                    memory=r["peak"]["footprint"],
                    ram=r["peak"]["ram"],
                    swap=r["peak"]["swap"] - r["start"]["swap"],
                    duration=r["duration"],
                )
    with db:
        db.executemany(
            "INSERT INTO jobs VALUES(?,?)",
            [(k, json.dumps(j)) for k, j in jobs.items()],
        )
    db.execute("PRAGMA user_version=1")
    return jobs


def public(j):
    return {k: v for k, v in j.items() if k not in ("workflow", "hashes")}


def rendition(filename, box, quality, tag):
    file = OUTPUT / filename
    target = THUMBS / (file.stem + tag + ".webp")
    if not target.exists() or target.stat().st_mtime < file.stat().st_mtime:
        with Image.open(file) as im:
            im.thumbnail(box)
            import io

            buf = io.BytesIO()
            im.save(buf, format="WEBP", quality=quality)
            target.write_bytes(buf.getvalue())
    return target


def thumbnail(filename):
    return rendition(filename, (480, 480), 84, "")


def preview(filename):
    return rendition(filename, (1600, 1600), 86, "-preview")


async def library(req):
    page_text = req.query.get("page", "0")
    if not page_text.isdecimal() or len(page_text) > 9:
        raise web.HTTPBadRequest(text="Số trang không hợp lệ.")
    page = int(page_text)
    q = req.query.get("q", "").casefold()
    stars = set(req.query.get("stars", "").split(",")) if "stars" in req.query else None
    matches = []
    for key, data in db.execute(
        "SELECT id,data FROM jobs WHERE json_extract(data,'$.file') IS NOT NULL AND json_extract(data,'$.status')='completed' ORDER BY rowid DESC"
    ):
        if stars is not None and key not in stars:
            continue
        j = json.loads(data)
        if q in j.get("text", "").casefold():
            matches.append(public(j))
    return web.json_response(
        dict(items=matches[page * 24 : page * 24 + 24], total=len(matches))
    )


async def prefs(req):
    if req.method == "POST":
        data = await req.json()
        if not isinstance(data, dict):
            raise web.HTTPBadRequest(text="Yêu cầu không hợp lệ.")
        with db:
            for k, v in data.items():
                if k in ("theme", "stars", "model", "encoder"):
                    db.execute(
                        "INSERT OR REPLACE INTO prefs VALUES(?,?)", (k, json.dumps(v))
                    )
    return web.json_response(
        {k: json.loads(v) for k, v in db.execute("SELECT name,data FROM prefs")}
    )


def performance_entry(j):
    """Keep reports independent of PNGs, prompts, and the rest of a job."""
    if j.get("status") != "completed" or not j.get("metrics"):
        return None
    m = j["metrics"]
    return dict(
        id=j["id"],
        model=j.get("model_name", "Omni v0.2"),
        model_id=j.get("model", "default"),
        quant=j.get("quant", "BF16"),
        encoder=j.get("encoder", "BF16"),
        steps=j.get("steps", 0),
        width=j.get("width", 0),
        height=j.get("height", 0),
        start=j.get("start") or 0,
        duration=m.get("duration", j.get("seconds", 0)),
        memory=m.get("memory", 0),
        ram=m.get("ram", 0),
        swap=m.get("swap", 0),
    )


def stats(jobs):
    entries = [
        entry for j in reversed(jobs.values()) if (entry := performance_entry(j))
    ]
    if db.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='performance_archive'"
    ).fetchone():
        entries.extend(
            dict(json.loads(data), archived=True)
            for key, data in db.execute("SELECT id, data FROM performance_archive")
            if key not in jobs
        )
    return sorted(entries, key=lambda row: row["start"], reverse=True)


def forecast(jobs, model, encoder, w, h, steps=None):
    candidates = [
        row
        for row in stats(jobs)
        if row["model_id"] == model
        and row["encoder"] == encoder
        and (steps is None or row["steps"] == steps)
    ]
    history = [r["swap"] for r in candidates if (r["width"], r["height"]) == (w, h)][
        :10
    ]
    free = shutil.disk_usage(ROOT).free / G
    # Avoid claiming a measurement for a configuration that has not run yet.
    estimate = max(history) if history else 2.0 * max(1, w * h / 1048576)
    return dict(
        free=round(free, 2),
        swap=round(estimate, 2),
        samples=len(history),
        warn=free < estimate + 4,
    )


lib = ctypes.CDLL("/usr/lib/libproc.dylib")


def footprint(pid):
    values = (ctypes.c_uint64 * 128)()
    if pid and lib.proc_pid_rusage(pid, 2, ctypes.byref(values)) == 0:
        return values[9] / G
    return 0


async def measure(jobs):
    pid = None
    while True:
        live = next(
            (j for j in jobs.values() if j["status"] in ("running", "in_progress")),
            None,
        )
        if live:
            if not pid or not psutil.pid_exists(pid):
                p = await asyncio.create_subprocess_exec(
                    "/usr/sbin/lsof",
                    "-tiTCP:8188",
                    "-sTCP:LISTEN",
                    stdout=asyncio.subprocess.PIPE,
                )
                raw = (await p.communicate())[0].strip()
                pid = int(raw) if raw.isdigit() else None
            vm = psutil.virtual_memory()
            swap = psutil.swap_memory().used / G
            m = live.setdefault(
                "metrics",
                dict(memory=0, ram=0, swap=0, baseline=live.get("baseline", swap)),
            )
            m.update(
                memory=max(m["memory"], footprint(pid)),
                ram=max(m["ram"], (vm.total - vm.available) / G),
                swap=max(m["swap"], swap - m["baseline"]),
            )
        await asyncio.sleep(1)
