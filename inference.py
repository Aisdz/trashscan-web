
import argparse
import io
import json
import os
import threading
from pathlib import Path

import joblib
import numpy as np
from PIL import Image, ImageOps

try:
    import pillow_heif
    pillow_heif.register_heif_opener()  # HEIC с iPhone
except ImportError:
    pass

IMG = 224

DEFAULT_THRESHOLDS = {"conf": 0.50, "margin": 0.15}


def resolve_model_dir(base_dir):
    """Resolve the shared UI model setting, allowing an explicit environment override."""
    base = Path(base_dir).resolve()
    configured = os.environ.get("MODEL_DIR")
    if not configured:
        config = base / "active_model.json"
        configured = json.loads(config.read_text())["model_dir"] if config.exists() else str(base)
    path = Path(configured).expanduser()
    return path if path.is_absolute() else base / path


def load_thresholds(model_dir):
    t = dict(DEFAULT_THRESHOLDS)
    f = Path(model_dir) / "thresholds.json"
    if f.exists():
        t.update(json.load(open(f)))
    return t

# та же таблица, что target() в ноутбуке (PAPER_MERGE=True)
FOLDER_TO_CLASS = {
    "battery": "battery",
    "biological": "organic", "food organics": "organic", "organic": "organic",
    "glass": "glass", "metal": "metal", "plastic": "plastic",
    "clothes": "textile", "shoes": "textile", "textile trash": "textile", "textile": "textile",
    "cardboard": "paper_cardboard", "paper": "paper_cardboard", "paper_cardboard": "paper_cardboard",
}


def load_image(src) -> np.ndarray:
    """Точная копия load_one() из ноутбука: EXIF-поворот -> RGB -> растяжение до 224x224 (BILINEAR)."""
    if isinstance(src, Image.Image):
        im = src
    else:
        if isinstance(src, (bytes, bytearray)):
            src = io.BytesIO(src)
        im = Image.open(src)
        im.draft("RGB", (512, 512))  # как в ноутбуке (влияет на JPEG, поэтому оставляем)
    im = ImageOps.exif_transpose(im).convert("RGB")
    return np.asarray(im.resize((IMG, IMG), Image.BILINEAR))


class Classifier:
    def __init__(self, model_dir="model_v0"):
        """
        «Не уверен» (res["unsure"]=True), если макс. вероятность ниже conf
        ИЛИ отрыв первого класса от второго меньше margin (см. thresholds.json).
        """
        import tensorflow as tf  # импорт здесь, чтобы --help работал быстро

        d = Path(model_dir)
        self.meta = json.load(open(d / "meta.json"))
        self.model_kind = self.meta.get("model_kind", "frozen_features")
        if self.model_kind == "keras_classifier":
            self.classes = self.meta["classes"]
            self.backbone = tf.keras.models.load_model(d / "model.keras", compile=False)
        elif self.model_kind == "frozen_features":
            head = joblib.load(d / "head.joblib")
            self.scaler, self.head, self.classes = head["scaler"], head["clf"], head["classes"]
            self.backbone = tf.keras.models.load_model(d / "backbone.keras", compile=False)
        else:
            raise ValueError(f"Unknown model_kind: {self.model_kind}")
        self._forward = tf.function(
            lambda frames: self.backbone(frames, training=False),
            input_signature=[tf.TensorSpec((None, IMG, IMG, 3), tf.float32)],
        )
        self.thr = load_thresholds(d)
        self._lock = threading.Lock()  # Flask с потоками и бот могут вызывать одновременно
        self.predict(Image.new("RGB", (IMG, IMG)))  # прогрев

    def _features(self, arrs: np.ndarray) -> np.ndarray:
        # Both export formats include ConvNeXt normalization and accept raw 0-255 float32.
        # The fine-tuned export returns probabilities; the frozen export returns features.
        return self._forward(arrs.astype(np.float32)).numpy()

    def predict_batch(self, srcs, k=3):
        arrs = np.stack([load_image(s) for s in srcs])
        with self._lock:
            feats = self._features(arrs)
        if self.model_kind == "keras_classifier":
            probs = feats
        else:
            probs = self.head.predict_proba(self.scaler.transform(feats))
        out = []
        for p in probs:
            order = np.argsort(-p)
            top = [(self.classes[i], float(p[i])) for i in order[:max(k, 2)]]
            conf, margin = top[0][1], top[0][1] - top[1][1]
            reasons = []
            if conf < self.thr["conf"]:
                reasons.append("low_confidence")
            if margin < self.thr["margin"]:
                reasons.append("close_call")
            out.append({
                "label": top[0][0],
                "confidence": conf,
                "margin": margin,
                "top": top[:k],
                "candidates": [top[0][0], top[1][0]],
                "unsure": bool(reasons),
                "reasons": reasons,
                "probs": {c: float(v) for c, v in zip(self.classes, p)},
            })
        return out

    def predict(self, src, k=3):
        return self.predict_batch([src], k=k)[0]


# ---------------- CLI ----------------
def _check(clf: Classifier, root: Path):
    from collections import Counter, defaultdict
    files = []
    for d in sorted(p for p in root.iterdir() if p.is_dir() and not p.name.startswith(".")):
        cls = FOLDER_TO_CLASS.get(d.name.lower().strip())
        if cls is None:
            print(f"пропускаю папку {d.name}")
            continue
        files += [(f, cls) for f in sorted(d.rglob("*"))
                  if f.is_file() and not f.name.startswith(".")
                  and f.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".heic", ".heif"}]
    ok, per, conf = 0, defaultdict(lambda: [0, 0]), Counter()
    rows = []  # (верно?, уверенность, отрыв)
    for f, cls in files:
        r = clf.predict(str(f))
        pred = r["label"]
        rows.append((pred == cls, r["confidence"], r["margin"]))
        per[cls][1] += 1
        if pred == cls:
            ok += 1; per[cls][0] += 1
        else:
            conf[(cls, pred)] += 1
    print(f"\nВсего {len(files)} фото, accuracy {ok / len(files) * 100:.1f}%  (v0 на исходных 75 фото: 84.0%)")
    for c, (a, n) in sorted(per.items()):
        print(f"  {c:<18} {a}/{n}")
    print("Частые путаницы:", "; ".join(f"{a}→{b} ×{n}" for (a, b), n in conf.most_common(5)))

    # Таблица порогов: сколько ответов станет «не уверен» и какая точность у остальных
    print(f"\nПороги «не уверен» (сейчас в thresholds.json: conf={clf.thr['conf']}, margin={clf.thr['margin']})")
    print(f"  {'conf':>5} {'margin':>7} | {'не уверен':>9} | точность на остальных")
    combos = [(0, 0), (0.4, 0.10), (0.5, 0.15), (0.6, 0.15), (0.5, 0.25), (0.6, 0.30)]
    combos.insert(0, (clf.thr["conf"], clf.thr["margin"]))
    for c_t, m_t in dict.fromkeys(combos):
        kept = [ok_ for ok_, c_, m_ in rows if c_ >= c_t and m_ >= m_t]
        flagged = 100 * (1 - len(kept) / len(rows))
        acc = f"{100 * sum(kept) / len(kept):.1f}% ({len(kept)} фото)" if kept else "-"
        print(f"  {c_t:>5} {m_t:>7} | {flagged:>8.0f}% | {acc}")
    print(f"  (всего {len(rows)} фото: цифры ориентировочные)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("image", nargs="?", help="путь к одному фото")
    ap.add_argument("--check", help="папка с подпапками-классами для самопроверки")
    ap.add_argument("--model", default="model_v0")
    a = ap.parse_args()
    c = Classifier(a.model)
    if a.check:
        _check(c, Path(a.check).expanduser())
    elif a.image:
        r = c.predict(a.image)
        for name, p in r["top"]:
            print(f"{name:<18}{p * 100:5.1f}%")
    else:
        ap.print_help()
