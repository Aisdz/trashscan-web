"""
Flask-сайт: загрузка фото -> класс. Использует тот же inference.py и ту же папку feedback/, что и бот.

Запуск (из папки model_v0):
    export USER_SALT="та-же-строка-что-в-боте"
    python app.py
Открыть: http://localhost:3000   (с телефона в одной Wi-Fi: http://<IP-мака>:3000)

Маршруты:
    GET  /          страница (templates/index.html)
    POST /predict   поле формы "file" -> JSON (формат как в старом garbage_app3.py + "uid")
    POST /feedback  JSON {"uid":..., "correct":true} | {"uid":..., "label":"plastic"} | {"uid":..., "skip":true}
    GET  /classes   список классов (для выпадающего списка «неверно»)
"""
import os
import time
from pathlib import Path

from flask import Flask, jsonify, render_template, request
from PIL import Image, UnidentifiedImageError

import feedback_store as fs
import stats as st
from locations import load_locations
from inference import Classifier, resolve_model_dir

BASE = Path(__file__).resolve().parent
app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 10 * 1024 * 1024  # 10 MB

MODEL_DIR = resolve_model_dir(BASE)
clf = Classifier(str(MODEL_DIR))
# где лежит log.csv (feedback_store пишет его в feedback/); можно задать LOG_CSV=/путь/log.csv
LOG = next((p for p in (Path(os.environ.get("LOG_CSV", "")), BASE / "feedback" / "log.csv", BASE / "log.csv")
            if p.is_file()), BASE / "feedback" / "log.csv")
_last_cleanup = 0.0

try:
    import pillow_heif  # noqa: F401  (inference.py уже регистрирует HEIC)
    HEIC = True
except ImportError:
    HEIC = False


def _maybe_cleanup():
    global _last_cleanup
    if time.time() - _last_cleanup > 300:
        _last_cleanup = time.time()
        fs.cleanup()


@app.route("/")
def home():
    return render_template("index.html")


@app.route("/live")
def live_page():
    return render_template("live.html")


@app.route("/stats")
def stats_page():
    return render_template("stats.html")


@app.route("/map")
def map_page():
    return render_template("map.html")


@app.route("/plan")
def plan_page():
    return render_template("plan.html")


@app.route("/guide")
def guide_page():
    return render_template("guide.html")


@app.route("/api/locations")
def api_locations():
    try:
        return jsonify(load_locations())
    except (OSError, KeyError, ValueError):
        app.logger.exception("Could not read the location directory")
        return jsonify({"error": "Location directory unavailable."}), 503


@app.route("/api/stats")
def api_stats():
    return jsonify(st.load_stats(LOG))


@app.route("/classes")
def classes():
    return jsonify(clf.classes)


@app.route("/predict", methods=["POST"])
def predict():
    live = request.args.get("live")
    if not live:
        _maybe_cleanup()
    file = request.files.get("file")
    if file is None or file.filename == "":
        return jsonify({"error": "No file uploaded."}), 400
    data = file.read()
    try:
        res = clf.predict(data)
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
        msg = "File is not a valid image."
        if not HEIC:
            msg += " (HEIC/iPhone photos need pillow-heif on the server.)"
        return jsonify({"error": msg}), 400
    except Exception:
        app.logger.exception("Prediction failed")
        return jsonify({"error": "Prediction failed."}), 500

    if live:  # живая камера: кадры не сохраняем и в pending не кладём
        return jsonify({"label": res["label"], "confidence": res["confidence"],
                        "probs": res["probs"], "thr": clf.thr, "uncertain": res["unsure"]})

    uid = fs.add_pending(data, Path(file.filename).suffix, res,
                         fs.user_hash(f"web:{request.remote_addr}"))
    c0, c1 = res["candidates"]
    return jsonify({
        "uid": uid,
        "label": res["label"],
        "confidence": res["confidence"],
        "top3": res["top"],
        "uncertain": res["unsure"],
        "reasons": res["reasons"],
        "margin": res["margin"],
        "candidates": res["candidates"],
        "message": (f"Not sure. It could be {c0} or {c1}. Try another angle or better lighting."
                    if res["unsure"] else ""),
    })


@app.route("/feedback", methods=["POST"])
def feedback():
    body = request.get_json(silent=True) or {}
    uid = body.get("uid", "")
    meta = fs.pending_meta(uid)
    if meta is None:
        return jsonify({"error": "Photo not found or expired. Upload it again."}), 404
    if body.get("skip"):
        fs.drop_pending(uid)
        return jsonify({"ok": True, "saved": False})
    label = meta["pred"] if body.get("correct") else body.get("label")
    if not fs.save_feedback(uid, label, clf.classes):
        return jsonify({"error": "Unknown class."}), 400
    return jsonify({"ok": True, "saved": True, "label": label})


@app.errorhandler(413)
def too_large(_):
    return jsonify({"error": "Image is larger than 10 MB."}), 413


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 3000)))
