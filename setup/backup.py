"""Snapshot metadata without copying large model weights."""

import datetime
import sqlite3
import shutil
from pathlib import Path

root = Path(__file__).resolve().parent.parent
target = root / "backup" / datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
target.mkdir(parents=True)
with (
    sqlite3.connect(root / "studio.sqlite3") as src,
    sqlite3.connect(target / "studio.sqlite3") as dst,
):
    src.backup(dst)
    assert dst.execute("pragma integrity_check").fetchone() == ("ok",)
for name in ("models.json", "model_assets.json", "graph.json", "qwen21-shapes.json"):
    if (root / name).is_file():
        shutil.copy2(root / name, target / name)
print(target)
