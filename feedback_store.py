"""
Общее хранилище обратной связи для Telegram-бота и Flask-сайта.

Поток: add_pending() -> (пользователь нажал кнопку) -> save_feedback() или drop_pending().
Фото попадает в feedback/images/<класс>/ ТОЛЬКО после нажатия кнопки.

Структура:
    feedback/pending/<uid>.jpg + <uid>.json   - ждут ответа (чистятся через час)
    feedback/images/<класс>/<uid>.jpg         - размеченные фото
    feedback/log.csv                          - журнал
"""
import csv
import hashlib
import json
import os
import re
import time
import uuid
from datetime import datetime
from pathlib import Path

BASE = Path(__file__).parent
FB = BASE / "feedback"
PENDING, IMAGES, LOG = FB / "pending", FB / "images", FB / "log.csv"
PENDING_TTL = 3600  # секунд
SALT = os.environ.get("USER_SALT", "change-me")
UID_RE = re.compile(r"^[0-9a-f]{16}$")
OK_SUFFIX = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".heic", ".heif"}

for _p in (PENDING, IMAGES):
    _p.mkdir(parents=True, exist_ok=True)


def user_hash(ident) -> str:
    """Хеш вместо настоящего ID. Для бота ident = Telegram ID, для сайта 'web:<ip>'."""
    return hashlib.sha256(f"{SALT}:{ident}".encode()).hexdigest()[:12]


def add_pending(data: bytes, suffix: str, res: dict, uhash: str) -> str:
    suffix = suffix.lower() if suffix.lower() in OK_SUFFIX else ".jpg"
    uid = uuid.uuid4().hex[:16]
    (PENDING / f"{uid}{suffix}").write_bytes(data)
    (PENDING / f"{uid}.json").write_text(json.dumps({
        "file": f"{uid}{suffix}", "pred": res["label"], "probs": res["probs"],
        "user_hash": uhash, "ts": time.time()}))
    return uid


def pending_meta(uid: str):
    """Данные о фото, которое ждёт ответа, или None."""
    if not UID_RE.match(uid or ""):
        return None
    f = PENDING / f"{uid}.json"
    return json.loads(f.read_text()) if f.exists() else None


def save_feedback(uid: str, final_cls: str, classes) -> bool:
    """Перенести фото в папку класса и записать строку в лог. False, если фото нет или класс неизвестен."""
    meta = pending_meta(uid)
    if meta is None or final_cls not in classes:
        return False
    src = PENDING / meta["file"]
    dst = IMAGES / final_cls / f"{uid}{Path(meta['file']).suffix}"
    dst.parent.mkdir(parents=True, exist_ok=True)
    src.rename(dst)
    (PENDING / f"{uid}.json").unlink()
    new = not LOG.exists()
    with open(LOG, "a", newline="") as f:
        w = csv.writer(f)
        if new:
            w.writerow(["uid", "time", "user_hash", "pred", "probs", "final", "correct"])
        w.writerow([uid, datetime.now().isoformat(timespec="seconds"), meta["user_hash"], meta["pred"],
                    json.dumps(meta["probs"]), final_cls, int(final_cls == meta["pred"])])
    return True


def count_user(uhash: str) -> int:
    """Сколько размеченных фото уже прислал этот пользователь (по хешу)."""
    if not LOG.exists():
        return 0
    with open(LOG, newline="") as f:
        r = csv.reader(f)
        next(r, None)
        return sum(1 for row in r if len(row) > 2 and row[2] == uhash)


def drop_pending(uid: str) -> bool:
    meta = pending_meta(uid)
    if meta is None:
        return False
    (PENDING / meta["file"]).unlink(missing_ok=True)
    (PENDING / f"{uid}.json").unlink(missing_ok=True)
    return True


def cleanup():
    """Удалить фото, на которые не ответили дольше PENDING_TTL."""
    now = time.time()
    for mf in PENDING.glob("*.json"):
        try:
            if now - json.loads(mf.read_text())["ts"] > PENDING_TTL:
                drop_pending(mf.stem)
        except Exception:
            pass
