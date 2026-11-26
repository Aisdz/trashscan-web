"""Статистика из log.csv (поля: uid,time,user_hash,pred,probs,final,correct). Без pandas."""
import csv
from collections import Counter
from pathlib import Path


def load_stats(path):
    rows = []
    try:
        with open(path, newline="", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
    except FileNotFoundError:
        pass
    by_class, pred_n, pred_ok, conf, daily, users = Counter(), Counter(), Counter(), Counter(), Counter(), set()
    judged = ok = 0
    for r in rows:
        final, pred = (r.get("final") or "").strip(), (r.get("pred") or "").strip()
        if final:
            by_class[final] += 1
        users.add(r.get("user_hash", ""))
        daily[(r.get("time") or "")[:10]] += 1
        if r.get("correct") in ("0", "1"):
            judged += 1
            pred_n[pred] += 1
            if r["correct"] == "1":
                ok += 1
                pred_ok[pred] += 1
            elif final:
                conf[f"{pred}>{final}"] += 1
    return {
        "total": len(rows),
        "users": len(users - {""}),
        "judged": judged,
        "accuracy": ok / judged if judged else None,
        "by_class": dict(by_class),
        "acc_by_pred": {c: {"n": n, "acc": pred_ok[c] / n} for c, n in pred_n.items()},
        "confusions": conf.most_common(5),
        "daily": dict(sorted(d for d in daily.items() if d[0])),
    }
