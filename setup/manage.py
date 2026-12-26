"""Offline, user-initiated maintenance. Invoked by the native app after drain."""

from pathlib import Path
import hashlib
import os
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
BACKUP = ROOT / "backup"


def idle():
    for port in (8188, 8189):
        with socket.socket() as s:
            if s.connect_ex(("127.0.0.1", port)) == 0:
                raise ValueError("Hãy đóng dịch vụ đang dùng cổng " + str(port))


def backup():
    return Path(
        subprocess.check_output(
            [sys.executable, ROOT / "setup/backup.py"], text=True
        ).strip()
    )


def restore(folder):
    src = folder / "studio.sqlite3"
    if (
        folder.parent.resolve() != BACKUP.resolve()
        or not src.is_file()
        or folder.is_symlink()
        or src.is_symlink()
    ):
        raise ValueError("Chọn thư mục sao lưu trong backup của Image Studio.")
    with sqlite3.connect(src.as_uri() + "?mode=ro", uri=True) as source:
        if source.execute("PRAGMA integrity_check").fetchone() != ("ok",):
            raise ValueError("Bản sao bị lỗi.")
        source.execute("SELECT id,data FROM jobs LIMIT 1")
        source.execute("SELECT name,data FROM prefs LIMIT 1")
        saved = backup()
        with sqlite3.connect(ROOT / "studio.sqlite3") as dest:
            source.backup(dest)
    return (
        "Đã phục hồi lịch sử và cài đặt. Bản trước lưu tại "
        + saved.name
        + ". Danh mục model và file ảnh hiện có được giữ nguyên."
    )


def digest(p):
    with p.open("rb") as f:
        return hashlib.file_digest(f, "sha256").digest()


def move_output(destination):
    """Copy and verify before switching. Never merge two libraries or purge originals."""
    output = ROOT / "ComfyUI/output"
    source = output.resolve(strict=True)
    if not source.is_dir():
        raise ValueError("Kết nối ổ chứa ảnh hiện tại.")
    local = destination == "mac"
    if local:
        if not output.is_symlink():
            raise ValueError("Ảnh đã ở trên máy.")
        parent = output.parent
    else:
        parent = Path(destination).resolve(strict=True)
        if (
            not parent.is_relative_to("/Volumes")
            or len(parent.parts) < 3
            or parent.is_relative_to(source)
        ):
            raise ValueError("Chọn thư mục trên ổ ngoài.")
        if not Path(*parent.parts[:3]).is_mount():
            raise ValueError("Ổ ngoài đã ngắt.")
    target = parent / "Image Studio Output"
    if not local and target.exists():
        raise ValueError("Thư mục Image Studio Output đã tồn tại. Chọn vị trí khác.")
    entries = list(source.rglob("*"))
    if any(p.is_symlink() or not (p.is_file() or p.is_dir()) for p in entries):
        raise ValueError(
            "Thư mục output có liên kết hoặc tệp đặc biệt. Kiểm tra trước khi chuyển."
        )
    if (
        shutil.disk_usage(parent).free
        < sum(f.stat().st_size for f in entries if f.is_file()) + 2 * 2**30
    ):
        raise ValueError("Không đủ chỗ, cần dự phòng 2 GiB.")
    previous = output.with_name("output.previous-" + str(time.time_ns()))
    staged = Path(tempfile.mkdtemp(prefix=".studio-import-", dir=parent))
    try:
        for p in entries:
            new = staged / p.relative_to(source)
            if p.is_dir():
                new.mkdir(exist_ok=True, parents=True)
            else:
                new.parent.mkdir(exist_ok=True, parents=True)
                shutil.copyfile(p, new)
                if digest(p) != digest(new):
                    raise ValueError("Không xác minh được " + p.name)
        if not local:
            staged.rename(target)
        output.rename(previous)
        try:
            if local:
                staged.rename(output)
            else:
                output.symlink_to(target, target_is_directory=True)
        except Exception:
            previous.rename(output)
            raise
        old = source if previous.is_symlink() else previous
        if previous.is_symlink():
            previous.unlink()
        return (
            "Đã kiểm tra và chuyển thư viện. Bản gốc vẫn ở "
            + str(old)
            + ". Chỉ xóa bản gốc sau khi kiểm tra."
        )
    finally:
        if staged.is_dir():
            shutil.rmtree(staged)


def git(*args):
    return subprocess.check_output(
        ["git", *args],
        cwd=ROOT,
        text=True,
        timeout=120,
        env={
            **os.environ,
            "GIT_TERMINAL_PROMPT": "0",
            "GIT_SSH_COMMAND": "ssh -o BatchMode=yes",
        },
    ).strip()


def update(action):
    marker = BACKUP / "previous-revision"
    if git("status", "--porcelain"):
        raise ValueError(
            "Có sửa đổi chưa lưu trong dự án. Giữ nguyên phiên bản hiện tại."
        )
    if git("remote", "get-url", "origin") not in {
        "git@github.com:zintaen/image-studio.git",
        "https://github.com/zintaen/image-studio.git",
        "https://github.com/zintaen/image-studio",
    }:
        raise ValueError("Kho cập nhật không khớp zintaen/image-studio.")
    before = git("rev-parse", "HEAD")
    if action == "rollback":
        target = marker.read_text().strip()
        if not re.fullmatch("[0-9a-f]{40}", target):
            raise ValueError("Không tìm thấy bản trước.")
    else:
        git("fetch", "origin", "main")
        target = git("rev-parse", "FETCH_HEAD")
        if target == before:
            return "Đang dùng phiên bản mới nhất."
        git("merge-base", "--is-ancestor", before, target)
    backup()
    try:
        if action == "rollback":
            git("switch", "--detach", target)
        else:
            git("switch", "main")
            git("merge", "--ff-only", target)
        subprocess.run(["/bin/zsh", "setup/runtime.sh"], cwd=ROOT, check=True)
        subprocess.run(["/bin/zsh", "macos/build.sh"], cwd=ROOT, check=True)
    except Exception:
        git("switch", "--detach", before)
        subprocess.run(["/bin/zsh", "setup/runtime.sh"], cwd=ROOT)
        subprocess.run(["/bin/zsh", "macos/build.sh"], cwd=ROOT)
        raise
    marker.write_text(before)
    return "Đã cài phiên bản " + target[:8] + ". Mở lại Image Studio."


if __name__ == "__main__":
    try:
        os.environ["PATH"] = (
            f"{Path.home()}/.local/bin:/opt/homebrew/bin:/usr/local/bin:"
            + os.environ["PATH"]
        )
        idle()
        action = sys.argv[1]
        if action == "restore":
            result = restore(Path(sys.argv[2]))
        elif action == "move":
            result = move_output(sys.argv[2])
        elif action in ("update", "rollback"):
            result = update(action)
        else:
            raise ValueError("Thao tác không hợp lệ.")
        print(result)
    except Exception as e:
        print("Chưa hoàn tất. " + str(e)[:400])
        sys.exit(1)
