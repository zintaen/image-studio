"""Reversible image library, ZIP export and pixel-identical duplicate detection."""

import asyncio
from collections import Counter
from datetime import datetime
import hashlib
import io
import json
from pathlib import Path
import tempfile
import shutil
import time
import zipfile

from aiohttp import web
from PIL import Image

import records

PAGE_SIZE = 24
BATCH_LIMIT = 100


def check(ok, message):
    if not ok:
        raise web.HTTPBadRequest(text=message)


def validate_ids(keys):
    check(
        isinstance(keys, list)
        and 0 < len(keys) <= BATCH_LIMIT
        and all(isinstance(k, str) and 0 < len(k) < 150 for k in keys),
        f"Chọn từ 1 đến {BATCH_LIMIT} ảnh.",
    )
    return list(dict.fromkeys(keys))


def path_for(j):
    name = j.get("file")
    check(
        isinstance(name, str)
        and name
        and Path(name).name == name
        and Path(name).suffix.lower() == ".png",
        "Tên file ảnh không hợp lệ.",
    )
    path = records.OUTPUT / name
    check(not path.is_symlink(), "Không thao tác trên liên kết ảnh.")
    return path


def file_id(path):
    try:
        s = path.stat()
    except OSError:
        return None
    return f"{s.st_dev}-{s.st_ino}-{s.st_size}-{s.st_mtime_ns}"


def picture_hash(path):
    # Metadata (particularly the generated prompt) can differ for identical pixels.
    with Image.open(path) as im:
        check(im.width * im.height <= 64_000_000, "Ảnh quá lớn để dò ảnh trùng.")
        h = hashlib.sha256(f"{im.size}".encode())
        for y in range(0, im.height, 128):
            h.update(
                im.crop((0, y, im.width, min(y + 128, im.height)))
                .convert("RGBA")
                .tobytes()
            )
        return h.hexdigest()


def favorites():
    row = records.db.execute("SELECT data FROM prefs WHERE name='stars'").fetchone()
    return set(json.loads(row[0])) if row else set()


def set_favorites(stars):
    records.db.execute(
        "INSERT OR REPLACE INTO prefs VALUES ('stars', ?)", (json.dumps(sorted(stars)),)
    )


def archived():
    return {
        k: json.loads(data)
        for k, data in records.db.execute(
            "SELECT id,data FROM library_trash ORDER BY rowid DESC"
        )
    }


def require(jobs, keys):
    results = []
    for key in keys:
        j = jobs.get(key)
        if not j or j.get("status") != "completed" or not j.get("file"):
            raise web.HTTPNotFound(
                text="Ảnh không có trong danh sách. Vui lòng làm mới."
            )
        results.append(j)
    return results


def file_hash(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def archive_matches(j, path):
    # File signatures change on volume migration. Accept only byte-identical copies.
    try:
        return bool(
            j.get("archive_file")
            and (
                j["archive_file"] == file_id(path)
                or (j.get("archive_hash") and j["archive_hash"] == file_hash(path))
            )
        )
    except OSError:
        return False


def validate_archive(j, path):
    if not archive_matches(j, path):
        raise web.HTTPConflict(
            text="File gốc đã đổi hoặc không còn ở vị trí đã lưu. Studio giữ nguyên bản ghi."
        )


def archive_hashes(rows):
    result = {}
    for j in rows:
        path = path_for(j)
        sig = file_id(path)
        if not sig or not path.is_file():
            raise web.HTTPConflict(text="Không tìm thấy ảnh gốc. Kiểm tra thư mục ảnh.")
        result[j["id"]] = (sig, file_hash(path))
    return result


def album_name(value):
    check(
        isinstance(value, str) and len(value) <= 120,
        "Tên album hoặc thư mục dài tối đa 120 ký tự.",
    )
    return "/".join(part.strip() for part in value.split("/") if part.strip())


def display_name(value):
    check(
        isinstance(value, str) and len(value) <= 160,
        "Tên ảnh tối đa 160 ký tự.",
    )
    return " ".join(value.split())


def tags_for(value):
    check(
        isinstance(value, list)
        and len(value) <= 24
        and all(isinstance(v, str) and len(v) <= 48 for v in value),
        "Tối đa 24 thẻ, mỗi thẻ dài không quá 48 ký tự.",
    )
    return list(dict.fromkeys(v.strip() for v in value if v.strip()))


def summarize(j, path, stamps):
    row = records.public(j)
    try:
        st = path.stat()
        stamp = st.st_mtime * 1000
        row["bytes"] = st.st_size
        row["missing"] = bool(j.get("archived_at") and not archive_matches(j, path))
    except OSError:
        stamp = 0
        row.update(bytes=0, missing=True)
    row["stamp"] = j.get("start") or stamp
    row["day"] = (
        datetime.fromtimestamp(row["stamp"] / 1000).date().isoformat()
        if row["stamp"]
        else ""
    )
    row["model_label"] = " · ".join(
        filter(None, [j.get("model_name", "Omni v0.2"), j.get("quant", "BF16")])
    )
    row["album"] = j.get("album", "")
    row["folder"] = j.get("folder", "")
    row["tags"] = j.get("tags", [])
    row["name"] = j.get("name", "")
    if j.get("model") == "local-edit":
        row["kind"] = "Công cụ"
    elif j.get("edit") == "paint":
        row["kind"] = "Tô vùng"
    elif j.get("edit") == "extend":
        row["kind"] = "Mở rộng"
    elif j.get("ref"):
        row["kind"] = "Theo ảnh"
    else:
        row["kind"] = "Từ mô tả"
    row["duration"] = (j.get("metrics") or {}).get("duration", j.get("seconds", 0)) or 0
    row["pixel_hash"] = stamps.get(j["id"], "") if not row["missing"] else ""
    return row


def browse_rows(source, query, stamps, stars):
    q = query.get("q", "").strip().casefold()
    tag_q = album_q = ""
    rest = []
    for token in q.split():
        if token.startswith("tag:") and len(token) > 4:
            tag_q = token[4:]
        elif token.startswith("album:") and len(token) > 6:
            album_q = token[6:]
        else:
            rest.append(token)
    q = " ".join(rest)
    facets = {
        name: set()
        for name in ("album", "folder", "model_label", "kind", "ratio", "tags")
    }
    result = []
    for j in source:
        if not j.get("file") or j.get("status") != "completed":
            continue
        row = summarize(j, path_for(j), stamps)
        for name in facets:
            if name == "tags":
                facets[name].update(row["tags"])
            elif row.get(name):
                facets[name].add(row[name])
        if query.get("favorite") == "1" and j["id"] not in stars:
            continue
        if query.get("tag") and query["tag"] not in row["tags"]:
            continue
        if tag_q and tag_q not in [t.casefold() for t in row["tags"]]:
            continue
        if album_q and album_q not in row["album"].casefold():
            continue
        if any(
            query.get(k) and query[k] != row.get(k)
            for k in ("album", "model_label", "kind", "ratio")
        ):
            continue
        folder = query.get("folder")
        if folder and not (
            row["folder"] == folder or row["folder"].startswith(folder + "/")
        ):
            continue
        if query.get("since") and row["day"] < query["since"]:
            continue
        if query.get("until") and row["day"] > query["until"]:
            continue
        if (
            q
            not in " ".join(
                [
                    row.get("name", ""),
                    row.get("text", ""),
                    row["file"],
                    row["album"],
                    row["folder"],
                    row["model_label"],
                    str(row.get("seed", "")),
                    *row["tags"],
                ]
            ).casefold()
        ):
            continue
        result.append(row)
    sort = query.get("sort", "new")
    key = {
        "large": "bytes",
        "small": "bytes",
        "slow": "duration",
        "fast": "duration",
        "deleted": "archived_at",
    }.get(sort, "stamp")
    result.sort(
        key=lambda x: x.get(key, 0), reverse=sort not in {"old", "fast", "small"}
    )
    if query.get("duplicates") == "1":
        counts = Counter(r["pixel_hash"] for r in result)
        result = [r for r in result if r["pixel_hash"] and counts[r["pixel_hash"]] > 1]
        result.sort(key=lambda r: r["pixel_hash"])
    total = len(result)
    page = min(max(0, (total - 1) // PAGE_SIZE), max(0, int(query.get("page", "0"))))
    for folder in list(facets["folder"]):
        segments = folder.split("/")
        facets["folder"].update("/".join(segments[:i]) for i in range(1, len(segments)))
    return dict(
        items=result[page * PAGE_SIZE : (page + 1) * PAGE_SIZE],
        total=total,
        page=page,
        facets={k: sorted(v, key=str.casefold) for k, v in facets.items()},
    )


class Collection:
    def __init__(self, jobs):
        self.jobs = jobs
        self.lock = asyncio.Lock()
        self.scan_lock = asyncio.Lock()
        records.db.executescript("""
            CREATE TABLE IF NOT EXISTS library_trash(id TEXT PRIMARY KEY,data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS performance_archive(id TEXT PRIMARY KEY,data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS pixel_hashes(id TEXT PRIMARY KEY,signature TEXT NOT NULL,digest TEXT NOT NULL);
        """)

    async def browse(self, req):
        query = dict(req.query)
        check(
            query.get("page", "0").isdecimal() and len(query.get("page", "0")) <= 9,
            "Số trang không hợp lệ.",
        )
        for key in ("since", "until"):
            value = query.get(key, "")
            if value:
                try:
                    datetime.strptime(value, "%Y-%m-%d")
                except ValueError:
                    raise web.HTTPBadRequest(text="Ngày không hợp lệ.")
        trash = query.get("bin") == "1"
        source = (
            list(archived().values()) if trash else list(reversed(self.jobs.values()))
        )
        stamps = {}
        if query.get("duplicates") == "1":
            for k, sig, digest in records.db.execute(
                "SELECT id,signature,digest FROM pixel_hashes"
            ):
                if k in self.jobs and file_id(path_for(self.jobs[k])) == sig:
                    stamps[k] = digest
        data = await asyncio.to_thread(browse_rows, source, query, stamps, favorites())
        data["bin_count"] = records.db.execute(
            "SELECT count(*) FROM library_trash"
        ).fetchone()[0]
        return web.json_response(data)

    async def duplicates(self, req):
        if self.scan_lock.locked():
            raise web.HTTPConflict(text="Studio đang kiểm tra ảnh trùng.")
        skipped = 0
        async with self.scan_lock:
            for key, j in list(self.jobs.items()):
                if not j.get("file") or j.get("status") != "completed":
                    continue
                path = path_for(j)
                sig = file_id(path)
                if not sig:
                    skipped += 1
                    continue
                if records.db.execute(
                    "SELECT 1 FROM pixel_hashes WHERE id=? AND signature=?", (key, sig)
                ).fetchone():
                    continue
                try:
                    digest = await asyncio.to_thread(picture_hash, path)
                except (OSError, web.HTTPBadRequest, Image.DecompressionBombError):
                    skipped += 1
                    continue
                if file_id(path) == sig and key in self.jobs:
                    with records.db as db:
                        db.execute(
                            "INSERT OR REPLACE INTO pixel_hashes VALUES (?,?,?)",
                            (key, sig, digest),
                        )
        return web.json_response(dict(skipped=skipped))

    def trash(self, rows, signatures):
        # Preserve the originals in situ until the user explicitly empties Studio trash.
        # ComfyUI filenames remain reserved, and archive/restore needs no pixel copies.
        stars = favorites()
        with records.db as db:
            for j in rows:
                key = j["id"]
                path = path_for(j)
                if file_id(path) != signatures[key][0]:
                    raise web.HTTPConflict(
                        text="Không tìm thấy ảnh gốc. Kiểm tra thư mục ảnh."
                    )
                data = dict(
                    j,
                    archived_at=int(time.time() * 1000),
                    archive_file=signatures[key][0],
                    archive_hash=signatures[key][1],
                    archive_star=key in stars,
                )
                db.execute(
                    "INSERT INTO library_trash VALUES (?,?)", (key, json.dumps(data))
                )
                if report := records.performance_entry(j):
                    db.execute(
                        "INSERT OR REPLACE INTO performance_archive VALUES (?,?)",
                        (key, json.dumps(report)),
                    )
                db.execute("DELETE FROM jobs WHERE id=?", (key,))
                stars.discard(key)
            set_favorites(stars)
            db.execute("PRAGMA user_version=1")
        for j in rows:
            del self.jobs[j["id"]]

    def restore(self, rows):
        stars = favorites()
        restored = {}
        occupied = {j.get("file") for j in self.jobs.values()}
        with records.db as db:
            for j in rows:
                key = j["id"]
                validate_archive(j, path_for(j))
                if key in self.jobs or j["file"] in occupied:
                    raise web.HTTPConflict(
                        text="Tên ảnh đã được dùng. Studio không ghi đè file."
                    )
                occupied.add(j["file"])
                if j.pop("archive_star", False):
                    stars.add(key)
                del j["archived_at"], j["archive_file"]
                j.pop("archive_hash", None)
                db.execute("INSERT INTO jobs VALUES (?,?)", (key, json.dumps(j)))
                db.execute("DELETE FROM library_trash WHERE id=?", (key,))
                db.execute("DELETE FROM performance_archive WHERE id=?", (key,))
                restored[key] = j
            set_favorites(stars)
        self.jobs.update(restored)

    async def purge(self, rows, bin_rows):
        names = Counter(
            j.get("file") for j in [*bin_rows.values(), *self.jobs.values()]
        )
        for j in rows:
            validate_archive(j, path_for(j))
            if names[j["file"]] != 1:
                raise web.HTTPConflict(
                    text="File đang dùng chung. Không thể chuyển vào Thùng rác macOS."
                )
        for j in rows:
            path = path_for(j)
            validate_archive(j, path)
            proc = await asyncio.create_subprocess_exec("/usr/bin/trash", str(path))
            if await proc.wait() != 0 or path.exists():
                raise web.HTTPConflict(
                    text="Chưa chuyển hết ảnh sang Thùng rác macOS. Kiểm tra quyền truy cập."
                )
            with records.db as db:
                db.execute("DELETE FROM library_trash WHERE id=?", (j["id"],))
                db.execute("DELETE FROM pixel_hashes WHERE id=?", (j["id"],))
            records.revision += 1
            try:
                (records.THUMBS / (path.stem + ".webp")).unlink(missing_ok=True)
            except OSError:
                pass

    async def actions(self, req):
        if "id" in req.match_info:
            body = {"ids": [req.match_info["id"]], "action": "trash"}
        else:
            body = await req.json()
        check(isinstance(body, dict), "Yêu cầu không hợp lệ.")
        keys = validate_ids(body.get("ids"))
        action = body.get("action")
        async with self.lock:
            if action in ("restore", "purge"):
                bin_rows = archived()
                rows = require(bin_rows, keys)
                if action == "restore":
                    self.restore(rows)
                else:
                    await self.purge(rows, bin_rows)
            else:
                rows = require(self.jobs, keys)
                if action == "trash":
                    self.trash(rows, await asyncio.to_thread(archive_hashes, rows))
                elif action == "label":
                    updates = {}
                    for name in ("album", "folder"):
                        if name in body:
                            updates[name] = album_name(body[name])
                    if "name" in body:
                        updates["name"] = display_name(body["name"])
                    if "names" in body:
                        check(
                            isinstance(body["names"], dict)
                            and len(body["names"]) <= 500,
                            "Yêu cầu không hợp lệ.",
                        )
                    if "tags" in body:
                        updates["tags"] = tags_for(body["tags"])
                    changed = {}
                    names = body.get("names") or {}
                    with records.db as db:
                        for j in rows:
                            item = dict(j, **updates)
                            if j["id"] in names:
                                item["name"] = display_name(names[j["id"]])
                            if body.get("append_tags") and "tags" in updates:
                                item["tags"] = tags_for(
                                    j.get("tags", []) + updates["tags"]
                                )
                            changed[j["id"]] = item
                            db.execute(
                                "UPDATE jobs SET data=? WHERE id=?",
                                (json.dumps(item), j["id"]),
                            )
                    self.jobs.update(changed)
                elif action == "reveal":
                    check(len(rows) == 1, "Chọn một ảnh để mở Finder.")
                    path = path_for(rows[0])
                    check(path.is_file(), "Không tìm thấy ảnh gốc.")
                    proc = await asyncio.create_subprocess_exec(
                        "/usr/bin/open", "-R", str(path)
                    )
                    if await proc.wait() != 0:
                        raise web.HTTPConflict(text="Không mở được Finder.")
                    return web.json_response({})
                else:
                    raise web.HTTPBadRequest(text="Thao tác không hợp lệ.")
            records.revision += 1
            return web.json_response({"stars": sorted(favorites()), "count": len(keys)})

    async def preview(self, req):
        j = require(archived(), [req.match_info["id"]])[0]
        path = path_for(j)
        await asyncio.to_thread(validate_archive, j, path)
        if req.query.get("thumb") == "1":
            path = await asyncio.to_thread(records.thumbnail, j["file"])
        return web.FileResponse(path)

    async def export(self, req):
        keys = validate_ids(req.query.getall("id", []))
        fmt = req.query.get("format", "png")
        check(fmt in ("png", "jpeg", "webp"), "Định dạng không hợp lệ.")
        meta = req.query.get("meta") == "1"
        rows = require(self.jobs, keys)
        paths = [path_for(row) for row in rows]
        check(all(p.is_file() for p in paths), "Không tìm thấy một số ảnh gốc.")
        with tempfile.TemporaryFile() as stream:
            try:
                await asyncio.to_thread(write_zip, stream, paths, fmt, meta)
            except (OSError, Image.DecompressionBombError) as exc:
                raise web.HTTPConflict(
                    text="Không thể xuất ảnh. Kiểm tra dung lượng trống và file gốc."
                ) from exc
            response = web.StreamResponse(
                headers={
                    "Content-Type": "application/zip",
                    "Content-Disposition": 'attachment; filename="Image-Studio-'
                    + fmt
                    + '.zip"',
                    "Cache-Control": "no-store",
                    "Content-Length": str(stream.tell()),
                }
            )
            stream.seek(0)
            await response.prepare(req)
            while chunk := await asyncio.to_thread(stream.read, 256 * 1024):
                await response.write(chunk)
            await response.write_eof()
            return response


def write_zip(stream, paths, fmt, meta=False):
    from PIL import PngImagePlugin

    with zipfile.ZipFile(stream, "w", compression=zipfile.ZIP_STORED) as output:
        for i, path in enumerate(paths, 1):
            if shutil.disk_usage(tempfile.gettempdir()).free < 2 * records.G:
                raise OSError("Low disk space")
            with Image.open(path) as im:
                if im.width * im.height > 64_000_000:
                    raise OSError("Image too large")
                rgba = im.convert("RGBA")
                if not meta:
                    rgba.info.clear()
                kwargs = {}
                if fmt == "jpeg":
                    image = Image.new("RGB", rgba.size, "white")
                    image.paste(rgba, mask=rgba.getchannel("A"))
                    if meta and isinstance(im.info.get("exif"), bytes):
                        kwargs["exif"] = im.info["exif"]
                else:
                    image = rgba
                    if meta and fmt == "png":
                        try:
                            pnginfo = PngImagePlugin.PngInfo()
                            for k, v in im.info.items():
                                if isinstance(v, str):
                                    try:
                                        v.encode("latin-1")
                                        pnginfo.add_text(k, v)
                                    except UnicodeEncodeError:
                                        pass
                            kwargs["pnginfo"] = pnginfo
                        except (ValueError, UnicodeEncodeError):
                            pass
                buf = io.BytesIO()
                image.save(buf, format=fmt.upper(), quality=95, **kwargs)
                output.writestr(f"{i:03d}-{path.stem}.{fmt}", buf.getbuffer())


def install(app, jobs):
    collection = Collection(jobs)
    app.add_routes(
        [
            web.get("/library/browse", collection.browse),
            web.post("/library/actions", collection.actions),
            web.post("/library/duplicates", collection.duplicates),
            web.get("/library/bin/{id}", collection.preview),
            web.get("/library/export", collection.export),
            web.post("/library/{id}/trash", collection.actions),
        ]
    )
